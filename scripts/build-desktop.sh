#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
root="$PWD/native/.build/desktop"
app="$root/Pi Skydive Desktop.app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
cat > "$app/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>local.pi-skydive.desktop</string>
<key>CFBundleName</key><string>Pi Skydive Desktop</string>
<key>CFBundleExecutable</key><string>Desktop</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>1</string>
<key>LSUIElement</key><true/>
</dict></plist>
PLIST
cp core/desktop-profiles.json "$app/Contents/Resources/profiles.json"
swiftc -warnings-as-errors -module-cache-path "$PWD/native/.build/cache" \
  native/DiveHelper/Executor.swift native/DiveHelper/Host.swift native/Runtime/WindowWatch.swift \
  native/Runtime/Engine.swift native/Desktop/*.swift -o "$app/Contents/MacOS/Desktop"
codesign --force --sign - "$app"
codesign --verify --strict "$app"
(cd "$root" && shasum -a 256 'Pi Skydive Desktop.app/Contents/MacOS/Desktop' > SHA256SUMS)
echo "$app"
