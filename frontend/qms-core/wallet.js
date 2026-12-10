import { BrowserProvider, JsonRpcSigner, getAddress } from "ethers";
const RPC_URL = "https://rpc.testnet.qms.finance";
const EXPLORER = "https://testnet.qmsscan.io";
export const CHAIN_ID=19480n, CHAIN_HEX="0x4c18";
let selected, connecting, switching;
export function getWalletProvider(){
  if(selected) return selected;
  const candidates=[window.okxwallet,...(Array.isArray(window.ethereum?.providers)?window.ethereum.providers:[]).filter(p=>p?.isOKXWallet),window.ethereum];
  selected=candidates.find(p=>typeof p?.request==="function");
  return selected||null;
}
export async function walletAccounts(prompt=false){
  const p=getWalletProvider();
  if(!p){if(prompt) throw Error("No compatible EVM wallet found."); return [];}
  const existing=await p.request({method:"eth_accounts"});
  if(existing?.length||!prompt) return existing||[];
  if(!connecting) connecting=p.request({method:"eth_requestAccounts"}).finally(()=>{connecting=null;});
  return connecting;
}
export async function switchQmsNetwork(){
  const p=getWalletProvider();
  if(!p) throw Error("Connect your wallet first.");
  if(!switching) switching=(async()=>{
    if(BigInt(await p.request({method:"eth_chainId"}))===CHAIN_ID) return;
    try{await p.request({method:"wallet_switchEthereumChain",params:[{chainId:CHAIN_HEX}]});}
    catch(e){
      if(e.code!==4902) throw e;
      await p.request({method:"wallet_addEthereumChain",params:[{chainId:CHAIN_HEX,chainName:"QMS Testnet",nativeCurrency:{name:"QMS",symbol:"QMS",decimals:18},rpcUrls:[RPC_URL],blockExplorerUrls:[EXPLORER]}]});
      if(BigInt(await p.request({method:"eth_chainId"}))!==CHAIN_ID)
        await p.request({method:"wallet_switchEthereumChain",params:[{chainId:CHAIN_HEX}]});
    }
    if(BigInt(await p.request({method:"eth_chainId"}))!==CHAIN_ID) throw Error("QMS Testnet required.");
  })().finally(()=>{switching=null;});
  return switching;
}
export async function readWallet({prompt=false}={}){
  const p=getWalletProvider();
  if(!p) return {account:null,chainId:null,signer:null};
  const accounts=await walletAccounts(prompt);
  if(prompt&&accounts.length) await switchQmsNetwork();
  const current=await walletAccounts(false);
  const chainId=BigInt(await p.request({method:"eth_chainId"}));
  const account=current.length?getAddress(current[0]):null;
  return {account,chainId,signer:account&&chainId===CHAIN_ID?new JsonRpcSigner(new BrowserProvider(p),account):null};
}
