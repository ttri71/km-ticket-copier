# KM Ticket Copier

Copies a Jira ticket's info, plus every Google Sheets range linked in its description, into your own data sheet. Each ticket gets a new first tab with grouped sections, and every link is checked against the ticket's flag and ID.

| Part | Folder | What it does |
|---|---|---|
| Chrome extension (v1.4.4) | `extension/` | Popup with 3 steps (① Target sheet → ② Tickets → ③ Run & results). Reads tickets from Jira (read-only), sends them to KM Tools, shows progress, questions and results. Keeps running in the background |
| KM Tools Apps Script (v2.8) | `apps-script/km_tools.gs` | Lives in the target sheet, deployed as a web app. Checks links (flag/ID rules), reads source sheets (read-only) and builds the ticket tab |

Setup and usage: see [`extension/README.md`](extension/README.md).

## Safety

- **Jira is read-only.** The extension's network lock only allows `GET /rest/api/3/issue/<KEY>`. Everything else is blocked.
- **Source sheets are read-only.** Every write in KM Tools goes through `guard_()`, which refuses anything outside the target sheet.
- **No tokens or keys.** The web app is deployed as *Execute as: Me*, *Access: Only myself*, and uses your own Google and Jira logins in Chrome.

## Install / update

`extension/km_tools.gs` is a copy of `apps-script/km_tools.gs`; the popup's "Copy KM Tools script" button uses it. Keep the two the same.

1. **KM Tools:** paste `apps-script/km_tools.gs` into the sheet's Apps Script and save, then go to **Deploy → Manage deployments → ✏️ → New version**.
2. **Extension:** load the `extension` folder with **Load unpacked** in `chrome://extensions` (Developer mode on). After updating its files, click ↻ on it.
3. In the popup, click **Check again** in ①. The header shows both versions.

## Publishing a new extension version

When the latest GitHub release is newer than a user's installed `manifest.json` version, their popup switches to an **Update required** screen and refuses new tickets until they install it. Publish a release only once it's ready for everyone.

Every release contains **both** the extension and the KM Tools Apps Script in one zip:

```
km-ticket-copier/                          ← the folder loaded in chrome://extensions
km-ticket-copier/manifest.json, popup.js … ← extension
km-ticket-copier/apps-script/km_tools.gs   ← KM Tools, to paste into the sheet's Apps Script
```

The extension files stay at the top level on purpose. Users unzip over their existing folder, and Chrome keeps the extension's saved sheets and tickets only while that folder stays the same.

1. Bump `"version"` in `extension/manifest.json` (e.g. `1.4.5`). If KM Tools changed, also bump `VERSION` in `apps-script/km_tools.gs` and copy that file to `extension/km_tools.gs`.
2. Merge to `main`.
3. Run:
   ```bash
   scripts/release.sh "What changed"
   ```
   It builds from `origin/main` and refuses to run if the two `km_tools.gs` copies differ or the version was already released. The release notes list both versions.

Drafts and pre-releases don't trigger it. Only the release marked **Latest** does.
