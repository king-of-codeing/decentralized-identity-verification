const hre = require("hardhat");
async function main() {
  const C = await hre.ethers.getContractFactory("IdentityVerification");
  const c = await C.deploy(); await c.waitForDeployment();
  console.log("IdentityVerification deployed to:", await c.getAddress());
  console.log("Copy this into frontend/.env as VITE_CONTRACT_ADDRESS");
}
main().catch(e=>{console.error(e);process.exitCode=1});
