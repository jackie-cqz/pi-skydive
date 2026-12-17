#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
mkdir -p native/.build
swiftc -warnings-as-errors -module-cache-path "$PWD/native/.build/cache" \
  native/DiveHelper/Executor.swift native/DiveHelper/Host.swift native/Runtime/Engine.swift \
  native/Desktop/Policy.swift native/Desktop/Mapper.swift tests/desktop/main.swift -o native/.build/desktop-test
node tests/desktop/demo.mjs >&2
if [ "${1:-}" != "--demo" ]; then node tests/desktop/replay.mjs; fi
