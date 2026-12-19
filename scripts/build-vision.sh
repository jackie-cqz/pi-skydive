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

# Vision can spend tens of seconds loading recognition models for a new
# signature. Keep this cold start out of the first live frame and its TTL.
# The synthetic 480 x 96 grayscale PNG is blank. No screen access is needed.
node --input-type=module - "$root/VisualProbe" <<'JS'
import {spawnSync} from 'node:child_process'
const blank=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAeAAAABgCAAAAADgeP4lAAAAQ0lEQVR4nO3BAQEAAACCIP+vbkhAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADArwG0YAAB+7q1pwAAAABJRU5ErkJggg==','base64')
const result=spawnSync(process.argv[2],['ocr','detail'],{input:blank,encoding:'utf8',timeout:45000})
if(result.status===0&&result.stdout.trim()==='[]')console.log('Vision OCR ready')
else console.warn('Vision OCR warm-up unavailable. The first visual observation may time out.')
JS
