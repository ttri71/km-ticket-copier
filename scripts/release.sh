#!/usr/bin/env bash
# Publish a GitHub release that contains BOTH the latest Chrome extension and the latest KM Tools Apps Script.
#
#   scripts/release.sh "What changed"
#   DRY_RUN=1 scripts/release.sh "What changed"   ← builds and lists the zip, publishes nothing (REF=HEAD to test local commits)
#
# Before running: bump "version" in extension/manifest.json (and VERSION in apps-script/km_tools.gs if
# KM Tools changed), merge to main, and pull. The release is built from origin/main, never from local edits.
#
# The release has one asset, km-ticket-copier.zip, which extracts to:
#   km-ticket-copier/extension/              ← Chrome extension (Load unpacked this folder)
#   km-ticket-copier/apps-script/km_tools.gs ← KM Tools Apps Script
#   km-ticket-copier/scripts/                ← optional one-command KM Tools update (setup-km-deploy.sh, deploy-km-tools.sh)
#   km-ticket-copier/README.md               ← install / update guide for both (release/README.md)
set -euo pipefail

NOTES="${1:-}"
[ -n "$NOTES" ] || { echo "Usage: scripts/release.sh \"What changed\"" >&2; exit 1; }

cd "$(git rev-parse --show-toplevel)"
GH="$(command -v gh || echo "$HOME/.local/bin/gh")"
[ -x "$GH" ] || { echo "GitHub CLI (gh) not found." >&2; exit 1; }

git fetch -q origin main --tags
REF="${REF:-origin/main}"   # override only for dry runs, e.g. REF=HEAD DRY_RUN=1 …
SHA="$(git rev-parse "$REF")"
file() { git show "$SHA:$1"; }

EXT_VER="$(file extension/manifest.json | python3 -I -c 'import json,sys; print(json.load(sys.stdin)["version"])')"
GS_VER="$(file apps-script/km_tools.gs | sed -n "s/^const VERSION = '\([^']*\)'.*/\1/p" | head -1)"
TAG="v$EXT_VER"

# The popup's "Copy KM Tools script" button uses extension/km_tools.gs: it must match apps-script/km_tools.gs.
if ! diff -q <(file apps-script/km_tools.gs) <(file extension/km_tools.gs) >/dev/null; then
  echo "apps-script/km_tools.gs and extension/km_tools.gs differ on main. Make them the same first." >&2; exit 1
fi
[ -n "$GS_VER" ] || { echo "Couldn't read VERSION from apps-script/km_tools.gs." >&2; exit 1; }
if git rev-parse -q --verify "refs/tags/$TAG" >/dev/null || "$GH" release view "$TAG" >/dev/null 2>&1; then
  echo "$TAG is already released. Bump \"version\" in extension/manifest.json on main first." >&2; exit 1
fi

TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
OUT="$TMP/km-ticket-copier"; mkdir -p "$OUT/extension" "$OUT/apps-script"
git archive "$SHA:extension" | tar -x -C "$OUT/extension"
git archive "$SHA:apps-script" | tar -x -C "$OUT/apps-script"
file release/README.md > "$OUT/README.md"
# Optional one-command KM Tools update for users (Mac). km-deploy.env is personal and never shipped.
mkdir -p "$OUT/scripts"
for f in setup-km-deploy.sh deploy-km-tools.sh km-deploy.env.example; do
  file "scripts/$f" > "$OUT/scripts/$f"
done
chmod +x "$OUT/scripts/"*.sh
ZIP="$TMP/km-ticket-copier.zip"
(cd "$TMP" && zip -qrX "$ZIP" km-ticket-copier -x '*/.DS_Store')

echo "Releasing $TAG from $(git log -1 --format='%h %s' "$SHA")"
echo "  Extension v$EXT_VER · KM Tools v$GS_VER · $(unzip -l "$ZIP" | tail -1 | awk '{print $2}') files"
if [ -n "${DRY_RUN:-}" ]; then   # DRY_RUN=1 scripts/release.sh "…" → build and list the zip, publish nothing
  unzip -l "$ZIP" | awk 'NR>3 {print $4}' | grep -v '^$' | grep -v -E '/icons/.+png$'
  echo "(dry run: nothing was published)"; exit 0
fi

"$GH" release create "$TAG" "$ZIP" --target "$SHA" --title "$TAG" --latest --notes "$NOTES

**Contains:** Chrome extension **v$EXT_VER** and KM Tools Apps Script **v$GS_VER** (\`apps-script/km_tools.gs\`).

Download **km-ticket-copier.zip** below. It extracts to \`km-ticket-copier/\` with \`extension/\`, \`apps-script/\` and a \`README.md\` explaining how to install / update both.

- **Extension:** extract over your \`km-ticket-copier\` folder, then click ↻ on KM Ticket Copier in chrome://extensions.
- **KM Tools** (only if its version changed): paste \`apps-script/km_tools.gs\` into the sheet's Apps Script, then Deploy → Manage deployments → ✏️ → New version.
- **Coming from v1.4.4 or older (one time):** remove the old extension, Load unpacked the new \`extension\` folder, and add your target sheets again. See README.md."
