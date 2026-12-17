#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
repo=$PWD
tmp=$(mktemp -d /tmp/sky-pkg.XXXXXX)
mkdir -p "$tmp/staged"
npm pack --offline --ignore-scripts --cache "$tmp/cache" --pack-destination "$tmp" --silent
tar -xzf "$tmp/pi-skydive-0.1.0.tgz" -C "$tmp/staged"
cd "$tmp/staged/package"
export PI_OFFLINE=1 PI_CODING_AGENT_DIR="$tmp/pi"
test ! -d native/.build
test ! -e .git
node scripts/check-pi.mjs
python3 scripts/check-tui.py
sh scripts/build-desktop.sh
sh scripts/test-desktop.sh > "$tmp/p5.json"
echo "PASS P5 compile, signature and offline desktop scenarios"
sh scripts/install.sh install
cd "$tmp"
printf '%s\n' '{"type":"get_commands"}' | pi --mode rpc --no-session --no-mcp --no-approve | node --input-type=module -e '
import {readFileSync} from "node:fs"
import assert from "node:assert/strict"
const names = readFileSync(0,"utf8").trim().split("\n").flatMap(s=>JSON.parse(s).data?.commands??[]).map(c=>c.name)
for(const name of ["dive","dive-desktop","dive-bench","dive-stop","dive-export","dive-doctor","skill:dive"]) assert.ok(names.includes(name),name)
console.log("PASS clean Pi install")
'
cd staged/package
sh scripts/install.sh remove
test "$(pi list)" = "No packages installed."
echo "PASS clean Pi removal"
mkdir -p "$repo/dist"
cp "$tmp/pi-skydive-0.1.0.tgz" "$repo/dist/"
cd "$repo/dist"
shasum -a 256 pi-skydive-0.1.0.tgz > SHA256SUMS
# All paths below the private staging directory were created by this command.
node -e 'require("node:fs").rmSync(process.argv[1],{recursive:true,force:true})' "$tmp"
