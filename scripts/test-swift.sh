#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
mkdir -p native/.build
swiftc -warnings-as-errors -module-cache-path "$PWD/native/.build/cache" \
  native/DiveHelper/Executor.swift native/DiveHelper/Host.swift native/Runtime/Arithmetic.swift \
  native/Runtime/Engine.swift native/Runtime/WindowWatch.swift native/Runtime/StopProbe.swift \
  tests/swift/main.swift -o native/.build/engine-test
native/.build/engine-test
node tests/socket.mjs
node tests/socket-stop.mjs >/dev/null
node bench/p4/stop-form.mjs --memory >/dev/null
