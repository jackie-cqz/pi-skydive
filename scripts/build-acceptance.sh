#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
mkdir -p dist/acceptance
for pair in 'open open-lab' 'monitor monitor'; do
  set -- $pair
  swiftc -warnings-as-errors -module-cache-path "$PWD/native/.build/cache" "bench/v2/acceptance/$1.swift" -o "dist/acceptance/$2"
  codesign --force -s - "dist/acceptance/$2"
  codesign --verify --strict "dist/acceptance/$2"
done
app="dist/acceptance/SkydiveCanvas.app"
mkdir -p "$app/Contents/MacOS"
cat > "$app/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleName</key><string>SkydiveCanvas</string>
<key>CFBundleIdentifier</key><string>local.pi.skydive.canvas</string>
<key>CFBundleExecutable</key><string>Canvas</string>
<key>CFBundlePackageType</key><string>APPL</string>
</dict></plist>
PLIST
swiftc -warnings-as-errors -module-cache-path "$PWD/native/.build/cache" bench/v2/acceptance/Canvas.swift -o "$app/Contents/MacOS/Canvas"
codesign --force -s - "$app"
codesign --verify --strict "$app"
# The test variant can press only its own button. Never ship this executable.
swiftc -D SKY_PANEL_TEST -warnings-as-errors -module-cache-path "$PWD/native/.build/cache" native/Control/main.swift -o dist/acceptance/panel-qa
codesign --force -s - dist/acceptance/panel-qa
codesign --verify --strict dist/acceptance/panel-qa
