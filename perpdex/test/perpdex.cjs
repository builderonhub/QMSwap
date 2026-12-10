const assert = require("node:assert/strict");
const { ethers, network } = require("hardhat");
const { mkdtempSync, rmSync } = require("node:fs");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const u = n => ethers.parseUnits(String(n), 6);

describe("QMS PerpDEX", function () {
  let admin, alice, bob, carol, matcher, token, oracle, c, domain, TYPES, Engine, crosses, nextSalt;
  const latest = () => ethers.provider.getBlock("latest");
  async function publish(market = 0, mark = 60000, index = mark, fx = 1) {
    await oracle.publish(market,u(mark),u(index),u(fx),(await latest()).timestamp);
  }
  async function signed(who, buy, overrides = {}, signingDomain = domain) {
    const order = { trader:who.address,market:0,isBuy:buy,price:String(u(60000)),size:String(u("0.01")),leverage:100,
      expiry:String((await latest()).timestamp+3600),salt:String(++nextSalt), ...overrides };
    return {order,signature:await who.signTypedData(signingDomain, TYPES, order)};
  }
  const match = (a,b,qty=u("0.01"),ab=0n,bb=0n) =>
    c.connect(matcher).matchOrders(a.order,a.signature,b.order,b.signature,qty,ab,bb);
  before(async function () {
    ({ TYPES } = await import("../shared/protocol.js"));
    ({ Engine, crosses } = await import("../backend/engine.js"));
  });
  beforeEach(async function () {
    [admin,alice,bob,carol] = await ethers.getSigners();
    matcher = ethers.Wallet.createRandom().connect(ethers.provider);
    await admin.sendTransaction({to:matcher.address,value:ethers.parseEther("2")});
    token = await ethers.deployContract("LocalUSDC");
    oracle = await ethers.deployContract("PerpOracle",[admin.address]);
    c = await ethers.deployContract("PerpClearing",[token.target,oracle.target,matcher.address]);
    for (const t of [alice,bob,carol]) {
      await token.mint(t.address,u(2000));
      await token.connect(t).approve(c.target,u(2000));
      await c.connect(t).deposit(u(2000));
    }
    await publish(); await publish(1,3000);
    domain = {name:"QMS PerpDEX",version:"1",chainId:31337,verifyingContract:c.target};
    nextSalt = 0;
  });

  it("locks exactly 1% at 100x, converts USDT with the feed, and conserves USDC on close", async () => {
    await publish(0,60000,60000,1.02);
    await match(await signed(alice,true),await signed(bob,false,{leverage:10}));
    const pos = await c.positions(1);
    assert.equal(pos.buyMargin,u("6.12")); assert.equal(pos.sellMargin,u("61.2"));
    await assert.rejects(c.connect(carol).settle(1),/healthy/);
    await assert.rejects(c.connect(alice).withdraw(u(2000)),/available/);
    await publish(0,60100,60100,1.01);
    const q = await c.preview(1);
    assert.equal(q.buy,u("7.13")); assert.equal(q.sell,u("60.19"));
    await c.connect(bob).settle(1);
    await assert.rejects(c.connect(alice).settle(1),/position/);
    assert.equal(await c.available(alice.address),u("2001.01"));
    assert.equal(await c.available(bob.address),u("1998.99"));
    await c.connect(alice).withdraw(u("2001.01"));
    assert.equal(await token.balanceOf(c.target),await c.available(bob.address)+await c.available(carol.address));
  });

  it("checks signed terms, chain, verifying contract, leverage, sides, expiry and matcher", async () => {
    const a = await signed(alice,true), b = await signed(bob,false);
    assert.equal(await c.digest(a.order),ethers.TypedDataEncoder.hash(domain,TYPES,a.order));
    await assert.rejects(match(await signed(alice,true,{leverage:101}),b),/order/);
    await assert.rejects(match(await signed(alice,true,{}, {...domain,chainId:19480}),b),/signature/);
    await assert.rejects(match(await signed(alice,true,{}, {...domain,verifyingContract:oracle.target}),b),/signature/);
    await assert.rejects(match({...a,order:{...a.order,leverage:1}},b),/signature/);
    await assert.rejects(match(await signed(alice,true,{expiry:"1"}),b),/terms/);
    await assert.rejects(match(a,await signed(alice,false)),/self/);
    await assert.rejects(match(a,await signed(bob,false,{market:1})),/sides/);
    await assert.rejects(match(a,await signed(bob,false,{price:String(u(60001))})),/not crossed/);
    await assert.rejects(c.connect(carol).matchOrders(a.order,a.signature,b.order,b.signature,1,0,0),/matcher/);
  });

  it("supports partial ETH fills, rejects replay and honours an on-chain cancel", async () => {
    const options = {market:1,price:String(u(3000)),size:String(u(1))};
    const a = await signed(alice,true,options), b = await signed(bob,false,options);
    await match(a,b,u("0.3"));
    const hash = await c.digest(a.order);
    assert.equal(await c.filled(hash),u("0.3"));
    await assert.rejects(match(a,b,u("0.3")),/fill changed/);
    await assert.rejects(match(a,b,u("0.8"),u("0.3"),u("0.3")),/size/);
    await c.connect(alice).cancel(hash);
    await assert.rejects(match(a,b,u("0.7"),u("0.3"),u("0.3")),/cancelled/);
    assert.equal(await c.accountPositionCount(alice.address),1n);
  });

  it("checks maintenance on entry and liquidates at maintenance before equity reaches zero", async () => {
    const options = {price:String(u(59700))};
    await assert.rejects(match(await signed(alice,true,options),await signed(bob,false,options)),/entry maintenance/);
    await match(await signed(alice,true),await signed(bob,false));
    await publish(0,59710);
    assert.equal((await c.preview(1)).unsafe,false);
    await publish(0,59690);
    const q = await c.preview(1); assert.equal(q.unsafe,true); assert.equal(q.buy,u("2.9"));
    await c.connect(carol).settle(1);
    assert.equal(await c.available(alice.address),u("1996.9"));
  });

  it("caps gap losses to locked USDC even when mark moves through bankruptcy", async () => {
    await match(await signed(alice,true),await signed(bob,false));
    await publish(0,40000);
    const q = await c.preview(1);
    assert.equal(q.buy,0n); assert.equal(q.sell,u(12));
    await c.connect(carol).settle(1);
    assert.equal(await c.available(alice.address)+await c.available(bob.address),u(4000));
  });

  it("rejects stale prices and accrues capped funding only over valid observation time", async () => {
    await publish(0,60000,59000);
    await match(await signed(alice,true),await signed(bob,false));
    const p = await c.positions(1);
    await network.provider.send("evm_increaseTime",[60]); await network.provider.send("evm_mine");
    const q = await c.preview(1); assert.ok(q.buy < p.buyMargin); assert.equal(q.buy+q.sell,u(12));
    await network.provider.send("evm_increaseTime",[300]); await network.provider.send("evm_mine");
    await assert.rejects(c.preview(1),/stale oracle/);
    await assert.rejects(match(await signed(carol,true),await signed(bob,false)),/stale oracle/);
    await assert.rejects(oracle.connect(bob).publish(0,1,1,u(1),(await latest()).timestamp),/feed/);
    await publish(0);
    assert.ok((await oracle.snapshot(0)).funding <= u(59)*120n/28800n);
    await c.connect(alice).settle(1);
  });

  it("matches best older price and FIFO ties, skipping the trader's own orders", () => {
    const rows = [ [alice,false,60001],[bob,false,60000],[carol,false,60000],[alice,true,60002] ].map(([t,isBuy,price],seq)=>
      ({seq,order:{market:0,trader:t.address,isBuy,price:String(price)}}));
    assert.deepEqual([...crosses(rows)].map(([maker])=>maker.seq),[1,2]);
  });

  it("recovers a signed pending fill from SQLite, deduplicates a retry, then runs the liquidation keeper", async () => {
    const dir = mkdtempSync(join(tmpdir(),"qmsp-test-"));
    const open = () => new Engine({dbFile:join(dir,"state.sqlite"),chainId:31337,clearing:c,oracle,provider:ethers.provider,relayer:matcher});
    let e = open();
    try {
      const a = await signed(alice,false), b = await signed(bob,true);
      const hash = await e.add(a); assert.equal(await e.add(a),hash);
      await e.add(b);
      const real = e.provider;
      e.provider = {getBlock:(...args)=>real.getBlock(...args),broadcastTransaction: async () => { throw Error("offline"); }};
      await assert.rejects(e.refresh(),/offline/); e.db.close(); e = open();
      await e.refresh(); await e.refresh(); await e.refresh();
      assert.equal(await c.positionCount(),1n);
      assert.equal(e.book.orders.length,0);
      await publish(0,58000); await e.refresh();
      assert.equal((await c.positions(1)).closed,true);
    } finally { e.db.close(); rmSync(dir,{recursive:true,force:true}); }
  });
  it("executes full Market FOK without resting orders", async () => {
    const e = new Engine({
      dbFile:":memory:",
      chainId:31337,
      clearing:c,
      oracle,
      provider:ethers.provider,
      relayer:matcher
    });

    const marketOrder = async who => signed(who,true,{
      salt:String((1n<<255n)+BigInt(++nextSalt)),
      expiry:String((await latest()).timestamp+60)
    });

    try {
      const empty = await marketOrder(alice);

      await assert.rejects(
        e.add(empty),/Market/
      );

      await assert.rejects(
        e.executeMarketFok(empty),/liquidity/
      );

      assert.equal(
        e.db.prepare("SELECT count(*) AS n FROM orders").get().n,0
      );

      await e.add(await signed(bob,false));

      const order = await marketOrder(alice);
      const result = await e.executeMarketFok(order);

      assert.equal(result.status,"submitted");

      await e.refresh();

      assert.equal(await c.positionCount(),1n);

      await assert.rejects(
        e.executeMarketFok(order),/processed|pending|used/
      );

      assert.equal(
        e.db.prepare("SELECT count(*) AS n FROM orders").get().n,1
      );
    } finally {
      e.db.close();
    }
  });

});
