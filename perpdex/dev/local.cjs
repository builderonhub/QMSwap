const hre = require("hardhat");
const { randomUUID } = require("node:crypto");

async function main() {
  const { ethers } = hre;
  const provider = ethers.provider;
  if ((await provider.getNetwork()).chainId !== 31337n) throw Error("Local demo chain required");
  const [admin, maker] = await ethers.getSigners();
  const relayer = ethers.Wallet.createRandom().connect(provider);
  await (await admin.sendTransaction({to:relayer.address,value:ethers.parseEther("5")})).wait();
  async function deploy(name, ...args) {
    const c = await ethers.deployContract(name, args);
    return c.waitForDeployment();
  }
  const token = await deploy("LocalUSDC");
  const oracle = await deploy("PerpOracle", admin.address);
  const clearing = await deploy("PerpClearing", token.target, oracle.target, relayer.address);
  const prices = [60000, 3000];
  async function publish() {
    for (const [market, p] of prices.entries()) {
      const {timestamp} = await provider.getBlock("latest");
      await (await oracle.publish(market, p * 1e6, p * 1e6, 1e6, timestamp)).wait();
    }
  }
  await publish();
  const amount = ethers.parseUnits("100000",6);
  await (await token.mint(maker.address,amount)).wait();
  await (await token.connect(maker).approve(clearing.target,amount)).wait();
  await (await clearing.connect(maker).deposit(amount)).wait();
  const { serve } = await import("../backend/server.js");
  const { TYPES } = await import("../shared/protocol.js");
  const { newSalt } = await import("../backend/engine.js");
  const given = new Set();
  async function faucet(input) {
    const address = ethers.getAddress(input);
    if (given.has(address)) throw Error("Ví đã nhận USDC demo.");
    given.add(address);
    try {
      await hre.network.provider.request({method:"hardhat_setBalance",params:[address, ethers.toQuantity(ethers.parseEther("10"))]});
      await (await token.mint(address, 10000n * 1000000n)).wait();
    } catch (e) { given.delete(address); throw e; }
  }
  const {engine,tick} = await serve({ chainId:31337, clearing, oracle, token:token.target, relayer, provider,
    dbFile:":memory:", local:{rpc:hre.network.provider,faucet}, instance:randomUUID(), publicRpc:"/perpdex/rpc" });
  for (const [market, p] of prices.entries()) {
    for (const isBuy of [true, false]) {
      const {timestamp} = await provider.getBlock("latest");
      const order = { trader:maker.address,market,isBuy,price:String(p * (isBuy ? 999000 : 1001000)),
        size:market === 0 ? "1000000" : "5000000",leverage:5,expiry:String(timestamp + 86400),salt:newSalt() };
      await engine.add({order,signature:await maker.signTypedData(engine.domain,TYPES,order)});
    }
  }
  await tick();
  // Hardhat blocks are mined on demand. Periodic samples keep the demo clock moving.
  setInterval(() => publish().catch(e => console.error(e.shortMessage || e.message)), 20000);
}
main().catch(e => { console.error(e.shortMessage || e.message); process.exitCode = 1; });
