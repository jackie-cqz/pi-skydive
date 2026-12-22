#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
repo=$PWD
tmp=$(mktemp -d /tmp/sky-pkg.XXXXXX)
mkdir -p "$tmp/staged"
archive="pi-skydive-$(node -p 'require("./package.json").version').tgz"
npm pack --offline --ignore-scripts --cache "$tmp/cache" --pack-destination "$tmp" --silent
tar -xzf "$tmp/$archive" -C "$tmp/staged"
# Include the audited JavaScript/Swift sources and upstream license only.
# Never package or replace the user's TCC-authorized binary.
if test -d dist/p6/node_modules/@injaneity/pi-computer-use; then
  node scripts/bundle-daily.mjs "$tmp/staged/package"
  COPYFILE_DISABLE=1 tar -czf "$tmp/$archive" -C "$tmp/staged" package
else
  echo "No pinned backend available. Refusing to publish a partial daily package." >&2
  exit 1
fi
cd "$tmp/staged/package"
export PI_OFFLINE=1 PI_CODING_AGENT_DIR="$tmp/pi"
test ! -d native/.build
test ! -e .git
test -f README_cn.md
test -f core/semantic-run.mjs
test -f core/navigation.mjs
test -f core/visual-run.mjs
test -f core/action.mjs
test -f core/playback.mjs
test -f extensions/computer-use.ts
for component in computer-use native-view task-scope task-port task-view task-router general-run general-plan action-evidence execute-task task-media; do
  test -f "core/$component.mjs"
done
sh scripts/build-bench.sh --general
node bench/v3/general.mjs > "$tmp/general.json"
node scripts/check-pi.mjs
python3 scripts/check-tui.py
sh scripts/build-system.sh
sh scripts/build-voice.sh
sh scripts/build-vision.sh
sh scripts/build-state.sh
python3 scripts/check-v2.py
node --test tests/*.test.mjs > "$tmp/v2-tests.log"
node bench/v2/offline.mjs > "$tmp/v2-offline.json"
node bench/v3/replay.mjs --groups A,B,C,D,E,F --seed 812 > "$tmp/replay.json"
node bench/v3/matrix.mjs > "$tmp/matrix.json"
node bench/v3/faults.mjs --stop 100 --fault 80 > "$tmp/faults.json"
python3 scripts/check-reload.py > "$tmp/reload.log"
echo "PASS V2/V3 offline controls, system build, nested tools, replay, fault injection and reload"
sh scripts/build-desktop.sh
sh scripts/test-desktop.sh > "$tmp/p5.json"
echo "PASS P5 compile, signature and offline desktop scenarios"
sh scripts/install.sh install
cd "$tmp"
printf '%s\n' '{"type":"get_commands"}' | pi --mode rpc --no-session --no-mcp --no-approve | node --input-type=module -e '
import {readFileSync} from "node:fs"
import assert from "node:assert/strict"
const names = readFileSync(0,"utf8").trim().split("\n").flatMap(s=>JSON.parse(s).data?.commands??[]).map(c=>c.name)
for(const name of ["dive","dive-desktop","dive-history","dive-voice","dive-bench","dive-stop","dive-fallback","dive-export","dive-doctor","skill:dive"]) assert.ok(names.includes(name),name)
console.log("PASS clean Pi install")
'
cd staged/package
sh scripts/install.sh remove
test "$(pi list)" = "No packages installed."
echo "PASS clean Pi removal"
if test -f "$repo/dist/v2/pi-skydive-0.8.1.tgz"; then
  digest=$(node -p 'require("./bench/v3/baseline.json").releaseArchive')
  (cd "$repo/dist/v2" && printf '%s  pi-skydive-0.8.1.tgz\n' "$digest" | shasum -a 256 -c -)
  mkdir "$tmp/baseline"
  tar -xzf "$repo/dist/v2/pi-skydive-0.8.1.tgz" -C "$tmp/baseline"
  cd "$tmp"
  for path in baseline staged baseline; do
    pi install "$tmp/$path/package"
    printf '%s\n' '{"type":"get_commands"}' | pi --mode rpc --no-session --no-mcp --no-approve | node --input-type=module -e '
import {readFileSync} from "node:fs"
import assert from "node:assert/strict"
const names=readFileSync(0,"utf8").trim().split("\n").flatMap(s=>JSON.parse(s).data?.commands??[]).map(c=>c.name)
for(const name of ["dive","dive-history","dive-stop","dive-doctor","skill:dive"]) assert.equal(names.filter(n=>n===name).length,1,name)
assert.equal(names.includes("dive-fallback"),process.argv[1]==="staged")
' "$path"
    pi remove "$tmp/$path/package"
    test "$(pi list)" = "No packages installed."
  done
  echo "PASS isolated Pi registry 0.8.1 -> preview -> 0.8.1"
fi
if test -f "$repo/dist/pi-skydive-0.1.0.tgz"; then
  # Exercise the package registry only. Never replace an installed helper.
  (cd "$repo/dist" && printf '%s\n' '2e9e6d6c2cc1a54e648655b32344f33559aa1e7707a57b2ae9c8b3a63be5790f  pi-skydive-0.1.0.tgz' | shasum -a 256 -c -)
  mkdir "$tmp/legacy"
  tar -xzf "$repo/dist/pi-skydive-0.1.0.tgz" -C "$tmp/legacy"
  cd "$tmp"
  check_version_commands() {
    printf '%s\n' '{"type":"get_commands"}' | pi --mode rpc --no-session --no-mcp --no-approve | node --input-type=module -e '
import {readFileSync} from "node:fs"
import assert from "node:assert/strict"
const names=readFileSync(0,"utf8").trim().split("\n").flatMap(s=>JSON.parse(s).data?.commands??[]).map(c=>c.name)
for(const name of ["dive","dive-desktop","skill:dive"]) assert.equal(names.filter(n=>n===name).length,1,name)
for(const name of ["dive-history","dive-voice"]) assert.equal(names.includes(name),process.argv[1]==="preview",name)
' "$1"
  }
  for path in legacy staged legacy; do
    pi install "$tmp/$path/package"
    if test "$path" = staged; then check_version_commands preview; else check_version_commands legacy; fi
    pi remove "$tmp/$path/package"
    test "$(pi list)" = "No packages installed."
  done
  echo "PASS isolated Pi registry 0.1.0 -> preview -> 0.1.0"
fi
mkdir -p "$repo/dist/v3"
cp "$tmp/$archive" "$repo/dist/v3/"
cd "$repo/dist/v3"
shasum -a 256 "$archive" > SHA256SUMS
shasum -a 256 -c SHA256SUMS
# All paths below the private staging directory were created by this command.
node -e 'require("node:fs").rmSync(process.argv[1],{recursive:true,force:true})' "$tmp"
