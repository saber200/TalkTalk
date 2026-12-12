#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
IN="$ROOT/docs/TalkTalk-Voice.unsigned.shortcut"
OUT="$ROOT/web/public/TalkTalk-Voice.shortcut"
shortcuts sign --mode anyone --input "$IN" --output "$OUT"
cp "$OUT" "$ROOT/relay/public/TalkTalk-Voice.shortcut"
echo "Signed OK -> $OUT ($(wc -c < "$OUT") bytes)"
