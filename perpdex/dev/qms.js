import { readFile } from "node:fs/promises";
import { Contract, ContractFactory, JsonRpcProvider, Wallet, ZeroAddress, getAddress, parseUnits } from "ethers";
import { MARKETS, TOKEN_ABI } from "../shared/protocol.js";

const env = key => { if (!process.env[key]) throw Error("Missing " + key); return process.env[key]; };
const address = key => {
  const value = getAddress(env(key));
  if (value === ZeroAddress) throw Error("Zero address: " + key);
  return value;
};
const artifact = async name => JSON.parse(await readFile(new URL("../artifacts/contracts/" + name + ".sol/" + name + ".json", import.meta.url),"utf8"));
async function deploy(name, signer, args) {
  const {abi,bytecode} = await artifact(name);
  const contract = await new ContractFactory(abi,bytecode,signer).deploy(...args);
  console.log(name, contract.deploymentTransaction().hash, contract.target);
  await contract.deploymentTransaction().wait(2);
  return contract.target;
}
async function main() {
  const provider = new JsonRpcProvider(env("QMS_RPC_URL"));
  if ((await provider.getNetwork()).chainId !== 19480n) throw Error("Expected chain 19480");
  const mode = process.argv[2];
  if (mode === "deploy") {
    const usdc = address("PERP_USDC_ADDRESS"), publisher = address("PERP_PUBLISHER_ADDRESS"), matcher = address("PERP_MATCHER_ADDRESS");
    if (await new Contract(usdc,TOKEN_ABI,provider).decimals() !== 6n) throw Error("Expected six-decimal USDC");
    const signer = new Wallet(env("PERP_DEPLOYER_KEY"), provider);
    const oracle = process.env.PERP_ORACLE_ADDRESS ? address("PERP_ORACLE_ADDRESS") : await deploy("PerpOracle",signer,[publisher]);
    if (await new Contract(oracle,["function publisher() view returns(address)"],provider).publisher() !== publisher) throw Error("Oracle publisher mismatch");
    await deploy("PerpClearing",signer,[usdc,oracle,matcher]);
    return;
  }
  if (mode !== "publish" || !process.argv[3]) throw Error("publish requires a JSON observation file");
  const rows = JSON.parse(await readFile(process.argv[3],"utf8"));
  if (!Array.isArray(rows) || rows.length !== 2 || MARKETS.some(s=>rows.filter(r=>r.symbol===s).length!==1)) throw Error("Expected both market symbols");
  const signer = new Wallet(env("PERP_PUBLISHER_KEY"),provider);
  const oracle = new Contract(address("PERP_ORACLE_ADDRESS"),(await artifact("PerpOracle")).abi,signer);
  if (await oracle.publisher() !== signer.address) throw Error("Wrong oracle publisher");
  const input = rows.map(r => {
    if (!Number.isSafeInteger(r.observed)) throw Error("Expected observation time in Unix seconds");
    return [MARKETS.indexOf(r.symbol),parseUnits(r.mark,6),parseUnits(r.index,6),parseUnits(r.usdcPerUsdt,6),r.observed];
  });
  for (const args of input) await oracle.publish.staticCall(...args);
  for (const args of input) {
    const tx = await oracle.publish(...args);
    console.log(MARKETS[args[0]],tx.hash);
    await tx.wait();
  }
}
main().catch(e => { console.error(e.reason || e.shortMessage || e.message); process.exitCode = 1; });
