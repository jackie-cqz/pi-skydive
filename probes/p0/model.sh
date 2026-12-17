#!/bin/sh
set -eu
if [ "${1:-}" != "--live-10" ] || { [ "${2:-}" != "plain" ] && [ "${2:-}" != "stop" ]; }; then
  echo 'Pass --live-10 plain|stop to authorize 10 billable DeepSeek requests with synthetic data.' >&2
  exit 2
fi
here=$(cd "$(dirname "$0")" && pwd)
cd "$(mktemp -d /tmp/pi-skydive-model.XXXXXX)"
echo "Report: $PWD/model.json" >&2
printf '%s\n' '{"type":"get_state"}' | P0_LIVE=10 P0_VARIANT="$2" PI_OFFLINE=1 pi --no-session --no-mcp \
  --no-tools --no-extensions --no-skills --no-context-files --no-prompt-templates --no-themes \
  --no-approve --mode rpc --thinking off --model deepseek/deepseek-v4-flash -e "$here/model.ts" >/dev/null
cat model.json
