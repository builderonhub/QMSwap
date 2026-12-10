require("@nomicfoundation/hardhat-ethers");
const { subtask } = require("hardhat/config");
const { TASK_COMPILE_SOLIDITY_GET_SOLC_BUILD } = require("hardhat/builtin-tasks/task-names");

subtask(TASK_COMPILE_SOLIDITY_GET_SOLC_BUILD).setAction(async ({ solcVersion }, env, next) => {
  if (solcVersion !== "0.8.26") return next();
  return { compilerPath: require.resolve("solc/soljson.js"), isSolcJs: true,
    version: solcVersion, longVersion: require("solc").version() };
});

module.exports = {
  solidity: { version: "0.8.26", settings: {
    optimizer: { enabled: true, runs: 200 }, viaIR: true, evmVersion: "paris"
  } },
  networks: { hardhat: { chainId: 31337 } }
};
// QMS_NET_SIZE_OPT_V1
// Keep the compiler and EVM target; minimize deployed size of the clearing contract only.
{
    const original = module.exports.solidity;
    const compilers = original.compilers || [{version:original.version,settings:original.settings}];
    const file = 'contracts/QMSNetClearing.sol';
    const overrides = original.overrides || {};
    const compiler = overrides[file] || compilers.find(c => c.version === '0.8.26');
    if (!compiler || compiler.version !== '0.8.26' || compiler.settings?.viaIR !== true || compiler.settings?.evmVersion !== 'paris') {
        throw new Error('Unexpected QMS Solidity compiler configuration.');
    }
    module.exports.solidity = {compilers,overrides:{...overrides,[file]:{...compiler,settings:{...compiler.settings,optimizer:{...compiler.settings.optimizer,enabled:true,runs:1}}}}};
    if (module.exports.networks?.hardhat?.allowUnlimitedContractSize === true) {
        throw new Error('Unlimited contract size is not allowed for QMS tests.');
    }
}
