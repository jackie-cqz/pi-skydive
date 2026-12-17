#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
root="$PWD/native/.build/system"
mkdir -p "$root"
swiftc -warnings-as-errors -module-cache-path "$PWD/native/.build/cache" native/System/main.swift -o "$root/SkydiveApps"
codesign --force --sign - "$root/SkydiveApps"
codesign --verify --strict "$root/SkydiveApps"
(cd "$root" && shasum -a 256 SkydiveApps > SHA256SUMS)
swiftc -warnings-as-errors -module-cache-path "$PWD/native/.build/cache" native/Control/main.swift -o "$root/SkydiveStop"
codesign --force --sign - "$root/SkydiveStop"
codesign --verify --strict "$root/SkydiveStop"
(cd "$root" && shasum -a 256 SkydiveStop > STOP.SHA256SUMS)
