#!/usr/bin/env bash
# Build the contract and deploy it to Stellar testnet, then record the id in deployments/testnet.json.
#   SAFELIGHT_DEPLOYER=<stellar-cli identity name>  (required; must be funded on the target network)
#   STELLAR_CONFIG_DIR=<dir holding that identity>  (optional)
#   SAFELIGHT_NETWORK=testnet                        (optional)
#   SAFELIGHT_DEPLOY_RECORD=deployments/testnet.json (optional output file)
# Create a funded identity once with:  stellar keys generate deployer --network testnet --fund
set -euo pipefail
cd "$(dirname "$0")/.."
: "${SAFELIGHT_DEPLOYER:?set SAFELIGHT_DEPLOYER to a funded stellar-cli identity name}"
network="${SAFELIGHT_NETWORK:-testnet}"
record="${SAFELIGHT_DEPLOY_RECORD:-deployments/${network}.json}"
cfg=()
[ -n "${STELLAR_CONFIG_DIR:-}" ] && cfg=(--config-dir "$STELLAR_CONFIG_DIR")
(cd contract && stellar contract build)
wasm="$(ls contract/target/wasm32*/release/*.wasm | head -1)"
id="$(stellar "${cfg[@]}" contract deploy --wasm "$wasm" --source "$SAFELIGHT_DEPLOYER" --network "$network")"
echo "deployed: $id"
node -e '
const fs = require("fs"), [file, id] = process.argv.slice(1);
const j = JSON.parse(fs.readFileSync(file, "utf8")); j.contract = id;
fs.writeFileSync(file, JSON.stringify(j, null, 2) + "\n");' "$record" "$id"
echo "recorded in $record"
