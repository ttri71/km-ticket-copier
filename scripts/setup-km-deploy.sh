#!/bin/bash
# One-time setup for scripts/deploy-km-tools.sh (Mac). Run it once from the km-ticket-copier folder:
#
#   bash scripts/setup-km-deploy.sh
#
# It installs Node and clasp (Google's Apps Script tool) into ~/.local/node — no admin password, nothing
# system-wide — signs you in to Google, and saves your sheet's Script ID and web app deployment ID in
# scripts/km-deploy.env. Safe to run again: steps already done are skipped.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
NODE_DIR="$HOME/.local/node"
CONF="$ROOT/scripts/km-deploy.env"
export PATH="$NODE_DIR/bin:$PATH"

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }

# 1. Node (official build from nodejs.org, checked against its published SHA-256).
if [ -x "$NODE_DIR/bin/node" ]; then
  say "✓ Node $("$NODE_DIR/bin/node" -v) is already installed"
else
  case "$(uname -m)" in arm64) ARCH=arm64 ;; x86_64) ARCH=x64 ;; *) echo "❌ Unsupported Mac: $(uname -m)"; exit 1 ;; esac
  BASE="https://nodejs.org/dist/latest-v22.x"
  FILE="$(curl -fsSL "$BASE/SHASUMS256.txt" | awk -v a="darwin-$ARCH.tar.gz" '$2 ~ a"$" {print $2}')"
  SUM="$(curl -fsSL "$BASE/SHASUMS256.txt" | awk -v f="$FILE" '$2 == f {print $1}')"
  [ -n "$FILE" ] && [ -n "$SUM" ] || { echo "❌ Couldn't find the Node download for darwin-$ARCH."; exit 1; }
  say "⬇️  Downloading $FILE from nodejs.org (~50 MB)…"
  TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
  curl -fSL --progress-bar -o "$TMP/$FILE" "$BASE/$FILE"
  echo "$SUM  $TMP/$FILE" | shasum -a 256 -c - >/dev/null || { echo "❌ Download checksum doesn't match. Nothing installed."; exit 1; }
  mkdir -p "$NODE_DIR"
  tar -xzf "$TMP/$FILE" -C "$NODE_DIR" --strip-components 1
  say "✓ Node $(node -v) installed in $NODE_DIR"
fi

# 2. clasp
if [ -x "$NODE_DIR/bin/clasp" ]; then
  say "✓ clasp $(clasp --version) is already installed"
else
  say "⬇️  Installing clasp (Google's Apps Script tool)…"
  npm install -g --prefix "$NODE_DIR" @google/clasp >/dev/null 2>&1
  say "✓ clasp $(clasp --version) installed"
fi

# 3. Google sign-in
if [ -f "$HOME/.clasprc.json" ]; then
  say "✓ Already signed in to clasp (run 'clasp logout' first to switch accounts)"
else
  say "🔑 Sign in with the Google account that owns your data sheet. A browser page opens; allow access."
  clasp login
fi

# 4. Apps Script API switch (only the user can turn it on)
say "⚙️  Turn ON \"Google Apps Script API\" (one switch, once per Google account):"
echo "    https://script.google.com/home/usersettings"
open "https://script.google.com/home/usersettings" 2>/dev/null || true
read -r -p "    Press Enter when it's ON… " _

# 5. Script ID + web app deployment
if [ -f "$CONF" ]; then
  # shellcheck disable=SC1090
  source "$CONF"
fi
if [ -z "${SCRIPT_ID:-}" ]; then
  say "🆔 Your data sheet → Extensions → Apps Script → Project Settings (⚙️) → IDs → Script ID"
  read -r -p "    Paste the Script ID: " SCRIPT_ID
  SCRIPT_ID="$(printf '%s' "$SCRIPT_ID" | tr -d '[:space:]')"
fi
say "🔎 Finding your KM Tools web app…"
LIST="$(clasp --json deployments "$SCRIPT_ID")" || { echo "❌ Couldn't read that script. Check the Script ID and that the Apps Script API switch is ON (it can take a minute)."; exit 1; }
# Web app deployments have a version number; the editor's own test deployment (HEAD) doesn't.
IDS="$(printf '%s' "$LIST" | python3 -I -c '
import json, sys
for d in json.load(sys.stdin):
    if d.get("versionNumber"): print(d["deploymentId"] + "\t" + str(d.get("description") or "") + "\tversion " + str(d["versionNumber"]))')"
COUNT="$(printf '%s' "$IDS" | grep -c . || true)"
if [ "$COUNT" = "0" ]; then
  echo "❌ This script has no web app deployment yet. Do the KM Tools first install (README §2) first."; exit 1
elif [ "$COUNT" = "1" ]; then
  DEPLOYMENT_ID="$(printf '%s' "$IDS" | cut -f1)"
  echo "    Using: $(printf '%s' "$IDS" | cut -f2,3 | tr '\t' ' ')"
else
  echo "    Several web app deployments found:"
  printf '%s\n' "$IDS" | awk -F'\t' '{printf "      %d) %s  %s  (%s…)\n", NR, $2, $3, substr($1,1,16)}'
  read -r -p "    Which one does the extension use? Number: " N
  DEPLOYMENT_ID="$(printf '%s\n' "$IDS" | sed -n "${N}p" | cut -f1)"
  [ -n "$DEPLOYMENT_ID" ] || { echo "❌ Not a valid choice."; exit 1; }
fi
printf 'SCRIPT_ID=%s\nDEPLOYMENT_ID=%s\n' "$SCRIPT_ID" "$DEPLOYMENT_ID" > "$CONF"

say "✅ Set up. From now on, update KM Tools with:"
echo "    bash scripts/deploy-km-tools.sh"
echo "    (add DRY_RUN=1 in front to only see what it would do)"
