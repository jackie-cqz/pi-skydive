#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
root="$PWD/native/.build/vision"
mkdir -p "$root"
swiftc -warnings-as-errors -parse-as-library -module-cache-path "$PWD/native/.build/cache" native/Vision/WindowVision.swift -o "$root/WindowVision"
codesign --force --sign - "$root/WindowVision"
codesign --verify --strict "$root/WindowVision"
(cd "$root" && shasum -a 256 WindowVision > SHA256SUMS)
