const hre = require("hardhat");
const fs = require("fs"); const path = require("path");
async function main() {
  const [deployer] = await hre.ethers.getSigners();
  const network = await hre.ethers.provider.getNetwork();
  console.log("Network:", hre.network.name, "chainId:", network.chainId.toString());
  console.log("Deployer:", deployer.address);
  const balance = await hre.ethers.provider.getBalance(deployer.address);
  console.log("Deployer balance:", hre.ethers.formatEther(balance), "ETH");
  if (balance === 0n) throw new Error("Deployer has 0 balance - fund the dedicated testnet wallet first.");
  const C = await hre.ethers.getContractFactory("IdentityVerification");
  const c = await C.deploy(); await c.waitForDeployment();
  const address = await c.getAddress();
  const tx = c.deploymentTransaction();
  const record = { contract: "IdentityVerification", address, transactionHash: tx.hash, chainId: Number(network.chainId), network: hre.network.name, deployer: deployer.address, deployedAt: new Date().toISOString() };
  const dir = path.join(__dirname, "..", "deployments"); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${hre.network.name}.json`), JSON.stringify(record, null, 2));
  console.log("IdentityVerification deployed to:", address);
  console.log("Deployment tx:", tx.hash);
  console.log("Record saved to deployments/" + hre.network.name + ".json");
  console.log("Set frontend VITE_CONTRACT_ADDRESS=" + address + " and VITE_CHAIN_ID=" + network.chainId.toString());
}
main().catch(e => { console.error(e.message || e); process.exitCode = 1; });
