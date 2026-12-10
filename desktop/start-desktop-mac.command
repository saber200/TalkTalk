#!/bin/bash
set -e
if [ -d "$HOME/Applications/TalkTalk.app" ]; then
  open -a "$HOME/Applications/TalkTalk.app"
  exit 0
fi
cd "$(dirname "$0")/.."
exec npx electron .
