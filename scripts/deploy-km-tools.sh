#!/bin/bash
# Update KM Tools in your data sheet with one command: no copy-paste, no Deploy menu.
#
#   scripts/deploy-km-tools.sh            push apps-script/km_tools.gs and redeploy the web app
#   DRY_RUN=1 scripts/deploy-km-tools.sh  show what would change, change nothing
#
# What it does:
#   1. Pulls your sheet's script project into a temp folder (so its other files and settings stay as they are).
#   2. Replaces the file that holds KM Tools with apps-script/km_tools.gs.
#   3. Pushes the project, makes a new version and points your EXISTING deployment at it.
#      The web app URL stays the same, so the extension needs no change.
#
# One-time setup: bash scripts/setup-km-deploy.sh (installs Node + clasp, signs in, saves your IDs in
# scripts/km-deploy.env). Or by hand: see README "Deploy with one command" and scripts/km-deploy.env.example.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
export PATH="$HOME/.local/node/bin:$HOME/.local/bin:$PATH"
CONF="$ROOT/scripts/km-deploy.env"
SRC="$ROOT/apps-script/km_tools.gs"

command -v clasp >/dev/null || { echo "❌ Not set up yet. Run once: bash scripts/setup-km-deploy.sh"; exit 1; }
[ -f "$CONF" ] || { echo "❌ Not set up yet (no scripts/km-deploy.env). Run once: bash scripts/setup-km-deploy.sh"; exit 1; }
# shellcheck disable=SC1090
source "$CONF"
[ -n "${SCRIPT_ID:-}" ] && [ -n "${DEPLOYMENT_ID:-}" ] || { echo "❌ SCRIPT_ID and DEPLOYMENT_ID must both be set in $CONF"; exit 1; }

VER="$(sed -n "s/^const VERSION = '\(.*\)';.*/\1/p" "$SRC")"
[ -n "$VER" ] || { echo "❌ No VERSION found in $SRC"; exit 1; }

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
cd "$WORK"
printf '{"scriptId":"%s","rootDir":"."}\n' "$SCRIPT_ID" > .clasp.json

echo "⬇️  Pulling the current project…"
clasp pull >/dev/null

# The file that holds KM Tools (it may be called Code.gs or km_tools.gs in the editor). clasp saves .gs as .js.
TARGET="$(grep -l "const VERSION = '" ./*.js ./*.gs 2>/dev/null | head -1 || true)"
if [ -z "$TARGET" ]; then
  TARGET="km_tools.js"
  echo "ℹ️  No KM Tools file found in the project: adding it as km_tools."
fi
OLD="$(sed -n "s/^const VERSION = '\(.*\)';.*/\1/p" "$TARGET" 2>/dev/null || true)"
echo "📁 Project files: $(ls | grep -v '^\.clasp.json$' | tr '\n' ' ')"
# Same code? ($(…) drops the last newline, which the editor removes anyway.)
if [ -f "$TARGET" ] && [ "$(tr -d '\r' < "$SRC")" = "$(tr -d '\r' < "$TARGET")" ]; then
  SAME=" (saved code is already identical; the deployment still gets a new version)"
else
  SAME=""
fi
echo "📄 ${TARGET#./}: KM Tools ${OLD:-none} → $VER$SAME"

if [ "${DRY_RUN:-}" = "1" ]; then
  echo "(dry run: nothing was pushed or deployed)"
  exit 0
fi

cp "$SRC" "$TARGET"
echo "⬆️  Pushing…"
clasp push --force >/dev/null
echo "🏷️  New version…"
OUT="$(clasp --json version "KM Tools $VER")"
NUM="$(printf '%s' "$OUT" | python3 -c 'import sys,json; d=json.load(sys.stdin); print(d.get("versionNumber") or d.get("version") or "")' 2>/dev/null || true)"
[ -n "$NUM" ] || NUM="$(printf '%s' "$OUT" | grep -oE '[0-9]+' | tail -1)"
[ -n "$NUM" ] || { echo "❌ Could not read the new version number from: $OUT"; exit 1; }
echo "🚀 Pointing the deployment at version $NUM…"
clasp redeploy "$DEPLOYMENT_ID" --versionNumber "$NUM" --description "KM Tools $VER" >/dev/null

echo "✅ KM Tools $VER is live on deployment ${DEPLOYMENT_ID:0:12}… (same web app URL)."
