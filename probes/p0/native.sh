#!/bin/sh
set -eu
here=$(cd "$(dirname "$0")" && pwd)
case ${1:-} in
  build)
    root=$(mktemp -d /tmp/pi-skydive-ax.XXXXXX)
    app="$root/Pi Skydive P0.app"
    mkdir -p "$app/Contents/MacOS"
    cat > "$app/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>local.pi-skydive.p0</string>
<key>CFBundleName</key><string>Pi Skydive P0</string>
<key>CFBundleExecutable</key><string>Probe</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>1</string>
<key>LSUIElement</key><true/>
</dict></plist>
PLIST
    swiftc -warnings-as-errors -module-cache-path "$root/cache" "$here/Probe.swift" -o "$app/Contents/MacOS/Probe"
    codesign --force --sign - "$app" >&2
    echo "$app"
    ;;
  status|request|calculator|fixture)
    app=$2
    codesign --verify --strict "$app"
    log=$(mktemp /tmp/pi-skydive-log.XXXXXX)
    open -gnW --stdout "$log" "$app" --args "$1"
    cat "$log"
    grep -q '^PASS' "$log"
    ;;
  *) echo 'Usage: native.sh build | status|request|calculator|fixture APP' >&2; exit 2 ;;
esac
