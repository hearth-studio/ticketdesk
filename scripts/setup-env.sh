#!/bin/bash
# Writes .env with ticketdesk's bot token (macOS). Uses the token on the clipboard if there is one,
# otherwise asks for it in a pop-up with a hidden field. The token is never printed.
set -euo pipefail
cd "$(dirname "$0")/.."

is_token() { [[ "$1" =~ ^[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{20,}$ ]]; }

token="$(pbpaste | tr -d '[:space:]')"
if ! is_token "$token"; then
  token="$(osascript -e 'text returned of (display dialog "Paste ticketdesk'"'"'s bot token (Developer Portal → Bot → Reset Token → Copy):" default answer "" with hidden answer with title "ticketdesk setup")' 2>/dev/null | tr -d '[:space:]')" || true
fi
if ! is_token "$token"; then
  echo "That doesn't look like a bot token. Nothing was changed."
  echo "Developer Portal → ticketdesk → Bot → Reset Token → Copy, then run this again."
  exit 1
fi

umask 077
cat > .env <<EOF
DISCORD_TOKEN=$token
CLIENT_ID=1581144349197213738
GUILD_ID=
DATA_DIR=
EOF
printf '' | pbcopy
echo "Saved .env (token hidden). Clipboard cleared."
