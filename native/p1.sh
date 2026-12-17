#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
root="$PWD/native/.build"
app="$root/Pi Dive Helper.app"
mkdir -p "$root"
case ${1:-} in
  build)
    mkdir -p "$app/Contents/MacOS"
    cat > "$app/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>local.pi-skydive.helper</string>
<key>CFBundleName</key><string>Pi Dive Helper</string>
<key>CFBundleExecutable</key><string>DiveHelper</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>1</string>
<key>LSUIElement</key><true/>
</dict></plist>
PLIST
    swiftc -warnings-as-errors -module-cache-path "$root/cache" native/DiveHelper/*.swift fixtures/p1/Form.swift -o "$app/Contents/MacOS/DiveHelper"
    codesign --force --sign "${DIVE_SIGN_IDENTITY:--}" "$app"
    codesign --verify --strict "$app"
    echo "$app"
    ;;
  status|request)
    codesign --verify --strict "$app"
    log=$(mktemp /tmp/pi-dive-status.XXXXXX)
    open -gnW --stdout "$log" "$app" --args "$1"
    cat "$log"
    grep -Eq '^(trusted|requested)$' "$log"
    ;;
  demo|verify|disconnect|silence)
    codesign --verify --strict "$app"
    node drivers/p1.mjs "$1" "$app"
    ;;
  test)
    swiftc -warnings-as-errors -module-cache-path "$root/cache" native/DiveHelper/Executor.swift bench/p1/main.swift -o "$root/tests"
    "$root/tests"
    ;;
  *) echo 'Usage: sh native/p1.sh build|status|request|test|demo|verify|disconnect|silence' >&2; exit 2 ;;
esac
