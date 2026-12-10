import { DatabaseSync } from "node:sqlite";
import { getAddress, isHexString, keccak256, randomBytes, hexlify, TypedDataEncoder, verifyTypedData } from "ethers";
import { domain, MARKETS, TYPES } from "../shared/protocol.js";

const SCALE = 1_000_000n;
const integer = value => typeof value === "string" && /^(0|[1-9][0-9]{0,77})$/.test(value);
const min = (a, b) => a < b ? a : b;
const opposite = (a, b) => a.order.market === b.order.market && a.order.trader !== b.order.trader && a.order.isBuy !== b.order.isBuy;
export const newSalt = () => BigInt(hexlify(randomBytes(16))).toString();

export function validatePayload(input, signingDomain, now) {
  const o = input?.order;
  if (!o || !isHexString(input.signature, 65) || ![0, 1].includes(o.market) || typeof o.isBuy !== "boolean" ||
      !Number.isInteger(o.leverage) || o.leverage < 1 || o.leverage > 100 ||
      ![o.size, o.price, o.expiry, o.salt].every(integer)) throw Error("Invalid order or signature.");
  const order = Object.fromEntries(TYPES.Order.map(f => [f.name, o[f.name]]));
  order.trader = getAddress(order.trader);
  const size = BigInt(order.size), price = BigInt(order.price), expiry = BigInt(order.expiry);
  if (size === 0n || size > 10n**13n || price === 0n || price > 10n**14n ||
      expiry <= BigInt(now) || expiry > BigInt(now + 86400)) throw Error("Invalid price, size or expiry.");
  if (verifyTypedData(signingDomain, TYPES, order, input.signature) !== order.trader) throw Error("Signature wallet or network mismatch.");
  return { order, signature: input.signature, hash: TypedDataEncoder.hash(signingDomain, TYPES, order) };
}

// Orders arrive in SQLite sequence order. The older side sets execution price.
export function* crosses(rows) {
  for (let i = 1; i < rows.length; i++) {
    const taker = rows[i];
    const candidates = rows.slice(0, i).filter(m => opposite(m, taker) &&
      (taker.order.isBuy ? BigInt(m.order.price) <= BigInt(taker.order.price) : BigInt(m.order.price) >= BigInt(taker.order.price)));
    candidates.sort((a, b) => {
      const delta = BigInt(a.order.price) - BigInt(b.order.price);
      return delta === 0n ? a.seq - b.seq : (delta > 0n ? 1 : -1) * (taker.order.isBuy ? 1 : -1);
    });
    for (const maker of candidates) yield [maker, taker];
  }
}

export class Engine {
  constructor({ dbFile, chainId, clearing, oracle, provider, relayer, confirmations = 1 }) {
    Object.assign(this, { clearing, oracle, provider, relayer, confirmations });
    this.domain = domain(chainId, clearing.target);
    this.db = new DatabaseSync(dbFile);
    this.db.exec(`PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS identity (id INTEGER PRIMARY KEY CHECK(id=1), domain TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS orders (seq INTEGER PRIMARY KEY, hash TEXT UNIQUE, trader TEXT, expiry INTEGER, payload TEXT);
      CREATE TABLE IF NOT EXISTS outbox (id INTEGER PRIMARY KEY CHECK(id=1), hash TEXT, raw TEXT);
      CREATE INDEX IF NOT EXISTS orders_expiry ON orders(expiry);`);
    const identity = JSON.stringify(this.domain);
    this.db.prepare("INSERT OR IGNORE INTO identity VALUES (1, ?)").run(identity);
    if (this.db.prepare("SELECT domain FROM identity").get().domain !== identity) throw Error("Database belongs to another deployment");
    this.dirty = true;
    this.scanId = 1n;
    this.book = { block: null, markets: [], orders: [], pending: null };
  }

  async executeMarketFok(input) {
    const block = await this.provider.getBlock("latest");
    const row = validatePayload(
      input, this.domain, block.timestamp
    );

    const order = row.order;
    const flag = 1n << 255n;

    if ((BigInt(order.salt) & flag) === 0n) {
      throw Error("Expected signed Market order.");
    }

    if (BigInt(order.expiry) > BigInt(block.timestamp+90)) {
      throw Error("Market order expiry too long.");
    }

    if (this.db.prepare("SELECT 1 FROM outbox").get()) {
      throw Error("Settlement pending. Try again later.");
    }

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS market_requests (
        hash TEXT PRIMARY KEY,
        expiry INTEGER NOT NULL
      )
    `);

    this.db.prepare(
      "DELETE FROM market_requests WHERE expiry<=?"
    ).run(block.timestamp);

    const inserted = this.db.prepare(
      "INSERT OR IGNORE INTO market_requests VALUES(?,?)"
    ).run(row.hash, Number(order.expiry));

    if (!inserted.changes) {
      throw Error("Market request already processed.");
    }

    const [mark] = await this.oracle.snapshot(order.market);

    const [,remaining] = await this.clearing.checkOrder(
      order,row.signature
    );

    const size = BigInt(order.size);
    const limit = BigInt(order.price);

    if (remaining !== size) {
      throw Error("Market order already used.");
    }

    const candidates = this.db.prepare(
      "SELECT seq,payload FROM orders WHERE expiry>? ORDER BY seq"
    ).all(block.timestamp)
      .map(item=>({
        ...JSON.parse(item.payload),
        seq:item.seq
      }))
      .filter(m=>{
        const o = m.order;
        const price = BigInt(o.price);

        if (
          o.market !== order.market ||
          o.trader.toLowerCase() === order.trader.toLowerCase() ||
          o.isBuy === order.isBuy ||
          (BigInt(o.salt) & flag) !== 0n
        ) return false;

        if (order.isBuy ? price>limit : price<limit) {
          return false;
        }

        const diff = mark>price
          ? mark-price : price-mark;

        return diff*10000n <= mark*50n;
      });

    candidates.sort((a,b)=>{
      const x = BigInt(a.order.price);
      const y = BigInt(b.order.price);

      if(x===y) return a.seq-b.seq;

      return (x<y ? -1:1)*(order.isBuy?1:-1);
    });

    for (const maker of candidates) {
      const [,makerRemaining] = await this.clearing
        .checkOrder(maker.order,maker.signature)
        .catch(error=>{
          if(error.code==="CALL_EXCEPTION") return [null,0n];
          throw error;
        });

      if(makerRemaining<size) continue;

      const makerFilled =
        BigInt(maker.order.size)-makerRemaining;

      const method = this.clearing
        .connect(this.relayer).matchOrders;

      const args = [
        maker.order,maker.signature,
        order,row.signature,
        size,makerFilled,0n
      ];

      try {
        await method.staticCall(...args);
      } catch(error) {
        if(error.code==="CALL_EXCEPTION") continue;
        throw error;
      }

      this.dirty = true;

      try {
        await this.submit(method,args);
      } catch(error) {
        // A persisted outbox may already contain the transaction.
        // Do not issue another market fill automatically.
        if(!this.db.prepare("SELECT 1 FROM outbox").get()) {
          throw error;
        }

        return {
          hash:row.hash,
          txHash:this.book.pending,
          status:"pending-verification"
        };
      }

      return {
        hash:row.hash,
        txHash:this.book.pending,
        status:"submitted"
      };
    }

    throw Error(
      "Insufficient opposing liquidity for full Market fill."
    );
  }
  async add(input) {
    if (
      typeof input?.order?.salt === "string" &&
      /^\d+$/.test(input.order.salt) &&
      (BigInt(input.order.salt) & (1n << 255n)) !== 0n
    ) {
      throw Error("Market orders require the Market endpoint.");
    }
    const block = await this.provider.getBlock("latest");
    const row = validatePayload(input, this.domain, block.timestamp);
    if (this.db.prepare("SELECT 1 FROM orders WHERE hash=?").get(row.hash)) return row.hash;
    const [,remaining] = await this.clearing.checkOrder(row.order, row.signature);
    const [,fx] = await this.oracle.snapshot(row.order.market);
    const balance = await this.clearing.available(row.order.trader);
    const value = remaining * BigInt(row.order.price) * fx / (SCALE * SCALE);
    if (value < SCALE || balance * BigInt(row.order.leverage) < value) throw Error("Insufficient available margin or order value.");
    const active = this.db.prepare("SELECT count(*) AS n, count(CASE WHEN trader=? THEN 1 END) AS own FROM orders WHERE expiry>?").get(row.order.trader, block.timestamp);
    if (active.n >= 200 || active.own >= 32) throw Error("Order limit reached for the 24-hour period.");
    this.db.prepare("INSERT OR IGNORE INTO orders(hash,trader,expiry,payload) VALUES(?,?,?,?)")
      .run(row.hash, row.order.trader, Number(row.order.expiry), JSON.stringify(row));
    this.dirty = true;
    return row.hash;
  }

  async relayPending(block) {
    const pending = this.db.prepare("SELECT * FROM outbox").get();
    if (!pending) return false;
    this.book.pending = pending.hash;
    const receipt = await this.provider.getTransactionReceipt(pending.hash);
    if (receipt && block.number - receipt.blockNumber + 1 >= this.confirmations) {
      this.db.exec("DELETE FROM outbox");
      this.book.pending = null;
      this.dirty = true;
      return false;
    }
    if (!receipt && !(await this.provider.getTransaction(pending.hash))) {
      await this.provider.broadcastTransaction(pending.raw);
    }
    return true;
  }

  async submit(method, args) {
    const tx = await this.relayer.populateTransaction(await method.populateTransaction(...args));
    const raw = await this.relayer.signTransaction(tx);
    const hash = keccak256(raw);
    this.db.prepare("INSERT INTO outbox VALUES(1,?,?)").run(hash, raw);
    this.book.pending = hash;
    await this.provider.broadcastTransaction(raw);
  }

  async liquidate(markets, opts) {
    const count = await this.clearing.positionCount(opts);
    for (let i = 0n; i < min(count, 8n); i++) {
      if (this.scanId > count) this.scanId = 1n;
      const id = this.scanId++;
      const position = await this.clearing.positions(id, opts);
      if (position.closed || !markets[Number(position.market)].fresh) continue;
      if ((await this.clearing.preview(id, opts)).unsafe) {
        const method = this.clearing.connect(this.relayer).settle;
        // A later block may have made the position healthy or already closed it.
        try { await method.staticCall(id); }
        catch (e) { if (e.code === "CALL_EXCEPTION") continue; throw e; }
        await this.submit(method,[id]);
        return true;
      }
    }
    return false;
  }

  async refresh() {
    const block = await this.provider.getBlock("latest");
    const pending = await this.relayPending(block);
    if (!this.dirty && this.book.blockHash === block.hash) return;
    this.dirty = false;
    try {
      const opts = { blockTag: block.number };
      const markets = await Promise.all(MARKETS.map(async (symbol, market) => {
        const f = await this.oracle.feeds(market, opts);
        return { market, symbol, mark: String(f.mark), index: String(f.index), fx: String(f.fx),
          observed: Number(f.observed), fresh: f.observed > 0n && block.timestamp - Number(f.observed) <= 120 };
      }));
      const active = this.db.prepare("SELECT seq,payload FROM orders WHERE expiry>? ORDER BY seq").all(block.timestamp);
      const rows = [];
      const balances = new Map();
      for (const item of active) {
        const row = JSON.parse(item.payload);
        if (await this.clearing.cancelled(row.order.trader, row.hash, opts)) continue;
        const filled = await this.clearing.filled(row.hash, opts);
        const remaining = BigInt(row.order.size) - filled;
        if (!remaining) continue;
        if (!balances.has(row.order.trader)) balances.set(row.order.trader, await this.clearing.available(row.order.trader, opts));
        rows.push({ ...row, seq: item.seq, filled, remaining });
      }
      this.book = { block: block.number, blockHash: block.hash, timestamp: block.timestamp, markets, pending: this.book.pending,
        orders: rows.map(({ seq, hash, order, remaining }) => ({ seq, hash, ...order, remaining: String(remaining) })) };
      if (pending || await this.liquidate(markets,opts)) return;
      for (const [maker, taker] of crosses(rows)) {
        const feed = markets[maker.order.market];
        if (!feed.fresh) continue;
        const price = BigInt(maker.order.price), fx = BigInt(feed.fx), mark = BigInt(feed.mark);
        if ((mark > price ? mark - price : price - mark) * 10000n > mark * 50n) continue;
        const capacity = r => balances.get(r.order.trader) * BigInt(r.order.leverage) * SCALE * SCALE / (price * fx);
        const qty = min(min(maker.remaining, taker.remaining), min(capacity(maker), capacity(taker)));
        if (qty * price * fx / (SCALE * SCALE) < SCALE) continue;
        const args = [maker.order, maker.signature, taker.order, taker.signature, qty, maker.filled, taker.filled];
        const method = this.clearing.connect(this.relayer).matchOrders;
        try { await method.staticCall(...args); }
        catch (e) { if (e.code === "CALL_EXCEPTION") continue; throw e; }
        await this.submit(method,args);
        break;
      }
    } catch (error) {
      this.dirty = true;
      throw error;
    }
  }
}
