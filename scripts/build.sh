#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
root="$PWD/native/.build/runtime"
app="$root/Pi Skydive.app"
mkdir -p "$app/Contents/MacOS"
cat > "$app/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>local.pi-skydive.runtime</string>
<key>CFBundleName</key><string>Pi Skydive</string>
<key>CFBundleExecutable</key><string>Skydive</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>1</string>
<key>CFBundleShortVersionString</key><string>0.1.0</string>
<key>LSUIElement</key><true/>
</dict></plist>
PLIST
swiftc -warnings-as-errors -module-cache-path "$PWD/native/.build/cache" \
  native/DiveHelper/Executor.swift native/DiveHelper/AXTarget.swift native/DiveHelper/Host.swift \
  fixtures/p1/Form.swift native/Runtime/*.swift -o "$app/Contents/MacOS/Skydive"
codesign --force --sign "${DIVE_SIGN_IDENTITY:--}" "$app"
codesign --verify --strict "$app"
(cd "$root" && shasum -a 256 "Pi Skydive.app/Contents/MacOS/Skydive" > SHA256SUMS)
echo "$app"
