#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
case ${1:-} in
  install)
    test "$(pi --version)" = "1.4.0" || { echo 'Requires Pi 1.4.0' >&2; exit 1; }
    if [ ! -d 'native/.build/runtime/Pi Skydive.app' ]; then sh scripts/build.sh; fi
    (cd native/.build/runtime && shasum -a 256 -c SHA256SUMS && codesign --verify --strict "Pi Skydive.app")
    sh scripts/build-system.sh
    sh scripts/build-vision.sh
    sh scripts/build-state.sh
    pi install "$PWD"
    ;;
  remove) pi remove "$PWD" ;;
  *) echo 'Usage: sh scripts/install.sh install|remove' >&2; exit 2 ;;
esac
