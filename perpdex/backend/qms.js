import { Contract, JsonRpcProvider, Wallet, getAddress } from "ethers";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { serve } from "./server.js";
import { CLEARING_ABI, ORACLE_ABI, TOKEN_ABI } from "../shared/protocol.js";

const env = name => { if (!process.env[name]) throw Error("Missing " + name); return process.env[name]; };
const rpc = env("QMS_RPC_URL");
const publicRpc = env("PERP_PUBLIC_RPC_URL");
const provider = new JsonRpcProvider(rpc);
if ((await provider.getNetwork()).chainId !== 19480n) throw Error("Expected QMS testnet chain 19480");
const clearing = new Contract(getAddress(env("PERP_CLEARING_ADDRESS")), CLEARING_ABI, provider);
const relayer = new Wallet(env("PERP_MATCHER_KEY"), provider);
const token = getAddress(env("PERP_USDC_ADDRESS"));
if (await clearing.matcher() !== relayer.address || await clearing.collateral() !== token ||
    await new Contract(token, TOKEN_ABI, provider).decimals() !== 6n) throw Error("Deployment configuration mismatch");
const oracle = new Contract(await clearing.oracle(), ORACLE_ABI, provider);
if (await oracle.MAX_AGE() !== 120n) throw Error("Unsupported price feed");
const state = new URL("../var/", import.meta.url);
mkdirSync(state, {recursive:true});
await serve({chainId:19480, provider, clearing, oracle, token, relayer, confirmations:2, publicRpc,
  instance:clearing.target, dbFile:fileURLToPath(new URL(clearing.target + ".sqlite", state))});
