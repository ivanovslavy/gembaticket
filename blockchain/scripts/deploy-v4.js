// Deploy the audit-3 V4 contracts (08.12.2026): two templates + PlatformRegistryV4.
//   admin + clone owner = the COLD key; platformSigner (createEvent only) = this deployer (hot); mint signer = MINT_SIGNER_V4_KEY;
//   platform / operator / relayer roles = the backend's role keys. Every role is fixed at deploy (M-8) — nothing to hand over.
//   cd /gembaticket.com/blockchain && LABEL=test|live npx hardhat run scripts/deploy-v4.js --network gemba
const hre = require("hardhat"); const fs = require("fs"); const path = require("path");
async function main() {
  const { ethers } = hre;
  const label = process.env.LABEL || "test";
  const be = require("dotenv").parse(fs.readFileSync(path.join(__dirname, "../../backend/.env")));
  const cold = ethers.getAddress(be.OWNER_COLD_ADDRESS);
  // I6: the role keys are in the signing service — their public addresses come from its socket (see hardhat.config.js).
  const A = JSON.parse(require("child_process").execFileSync("curl", ["-sf", "--unix-socket", "/run/gembaticket-signer/sock", "http://signer/addresses"]));
  const platformRole = A.platformRole, operator = A.operator, relayer = A.relayer, mint = A.mintV4;
  const [deployer] = await ethers.getSigners();
  const chainId = Number((await ethers.provider.getNetwork()).chainId);
  console.log(`[${label}] chain ${chainId} deployer ${deployer.address} (${ethers.formatEther(await ethers.provider.getBalance(deployer.address))} GMB)`);
  console.log(`roles: admin/owner(cold) ${cold} · platformSigner ${deployer.address} · mint ${mint} · platform ${platformRole} · operator ${operator} · relayer ${relayer}`);
  const out = { label, network: hre.network.name, chainId, deployedAt: new Date().toISOString(), roles: { admin: cold, cloneOwner: cold, platformSigner: deployer.address, mintSigner: mint, platform: platformRole, operator, relayer }, contracts: {}, txs: {} };
  const dep = async (name, args = []) => { const c = await (await ethers.getContractFactory(name)).deploy(...args); await c.waitForDeployment(); const a = await c.getAddress(); out.contracts[name] = a; out.txs[name] = c.deploymentTransaction().hash; console.log(`${name}: ${a}`); return c; };
  const t721 = await dep("EventContract721V4");
  const t1155 = await dep("EventContract1155V4");
  const reg = await dep("PlatformRegistryV4", [cold, deployer.address, mint, cold, platformRole, operator, relayer, await t721.getAddress(), await t1155.getAddress()]);
  out.registryDeployBlock = (await ethers.provider.getTransactionReceipt(out.txs.PlatformRegistryV4)).blockNumber;
  // read back
  const checks = { admin: await reg.admin(), platformSigner: await reg.platformSigner(), mintSigner: await reg.mintSigner(), cloneOwner: await reg.cloneOwner(), platformRole: await reg.platformRole(), operatorRole: await reg.operatorRole(), relayerRole: await reg.relayerRole() };
  const want = { admin: cold, platformSigner: deployer.address, mintSigner: mint, cloneOwner: cold, platformRole, operatorRole: operator, relayerRole: relayer };
  for (const k of Object.keys(want)) if (checks[k].toLowerCase() !== want[k].toLowerCase()) throw new Error(`${k} is ${checks[k]}, expected ${want[k]}`);
  console.log("registry read-back OK");
  const f = path.join(__dirname, `../deployed/gemba-v4-${label}.json`);
  fs.writeFileSync(f, JSON.stringify(out, null, 2)); console.log("written", f);
}
main().catch((e) => { console.error(e); process.exit(1); });
