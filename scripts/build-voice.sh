#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
root="$PWD/native/.build/voice"
app="$root/Pi Skydive Voice.app"
mkdir -p "$app/Contents/MacOS"
cat > "$app/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>local.pi-skydive.voice</string>
<key>CFBundleName</key><string>Pi Skydive Voice</string>
<key>CFBundleExecutable</key><string>Voice</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>1</string>
<key>LSUIElement</key><true/>
<key>NSMicrophoneUsageDescription</key><string>仅在按住说话期间采集本机语音草稿。</string>
<key>NSSpeechRecognitionUsageDescription</key><string>在设备上转写草稿，供你核对。</string>
</dict></plist>
PLIST
swiftc -warnings-as-errors -module-cache-path "$PWD/native/.build/cache" native/Voice/main.swift -o "$app/Contents/MacOS/Voice"
codesign --force --sign - "$app"
codesign --verify --strict "$app"
(cd "$root" && shasum -a 256 'Pi Skydive Voice.app/Contents/MacOS/Voice' > SHA256SUMS)
