#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
root="$PWD/native/.build/vision"
mkdir -p "$root"
swiftc -warnings-as-errors -parse-as-library -module-cache-path "$PWD/native/.build/cache" native/Vision/WindowVision.swift -o "$root/WindowVision"
codesign --force --sign - "$root/WindowVision"
codesign --verify --strict "$root/WindowVision"
(cd "$root" && shasum -a 256 WindowVision > SHA256SUMS)
swiftc -warnings-as-errors -module-cache-path "$PWD/native/.build/cache" native/Vision/LocalPreview.swift -o "$root/LocalPreview"
codesign --force --sign - "$root/LocalPreview"
codesign --verify --strict "$root/LocalPreview"
(cd "$root" && shasum -a 256 LocalPreview > LOCAL.SHA256SUMS)
swiftc -O -warnings-as-errors -module-cache-path "$PWD/native/.build/cache" native/Vision/VisualProbe.swift -o "$root/VisualProbe"
codesign --force --sign - "$root/VisualProbe"
codesign --verify --strict "$root/VisualProbe"
(cd "$root" && shasum -a 256 VisualProbe > PROBE.SHA256SUMS)
