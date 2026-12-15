// Audit 3, H-2 (08.12.2026): a NEW mint signer for the V4 registry — never the V3 one, never shared between chains.
// Writes MINT_SIGNER_V4_KEY once (no output of the key); prints only the address.
// I6 (08.12.2026): the keys live in the signing service's key file, not in backend/.env — run as root, then
// `systemctl restart gembaticket-signer` and restart the API / chain worker / listener (they read the addresses at start).
//   sudo node /gembaticket.com/blockchain/scripts/gen-mint-signer-v4.js
const fs = require("fs"); const path = require("path"); const { ethers } = require("ethers");
const envPath = process.env.SIGNER_KEYS_FILE || "/etc/gembaticket-signer/keys.env";
const env = require("dotenv").parse(fs.readFileSync(envPath));
if (env.MINT_SIGNER_V4_KEY) { console.log("exists:", new ethers.Wallet(env.MINT_SIGNER_V4_KEY).address); process.exit(0); }
const w = ethers.Wallet.createRandom();
fs.appendFileSync(envPath, `\n# Audit 3 H-2 (08.12.2026): mint signer of the V4 registry (claims only, no balance)\nMINT_SIGNER_V4_KEY=${w.privateKey}\n`);
console.log("created:", w.address);
