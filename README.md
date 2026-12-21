# KM Ticket Copier

Copies a Jira ticket's info, plus every Google Sheets range linked in its description, into your own data sheet. Each ticket gets a new first tab with grouped sections, and every link is checked against the ticket's flag and ID.

## How it looks

<table>
  <tr>
    <th>① Target sheet</th>
    <th>② Tickets</th>
    <th>③ Run &amp; results</th>
  </tr>
  <tr valign="top">
    <td><img src="docs/images/1-sheet.png" width="260" alt="Sheet step: target sheet connected, KM Tools v3.2"></td>
    <td><img src="docs/images/2-tickets.png" width="260" alt="Tickets step: paste Jira links or keys, invalid lines are skipped"></td>
    <td><img src="docs/images/3-results-short.png" width="260" alt="Results step: a finished ticket with its copied sections"></td>
  </tr>
  <tr valign="top">
    <td>Pick the sheet the ticket tabs go into. The card shows whether KM Tools is set up and which version it runs.</td>
    <td>Paste Jira links or keys. Anything that isn't a ticket is skipped and listed.</td>
    <td>Tickets keep running in the background. When one is done, it lists every copied section and flags any link that was moved to the ticket's rows.</td>
  </tr>
</table>

<sub>Screenshots use demo data.</sub>

| Part | Folder | What it does |
|---|---|---|
| Chrome extension (v1.5.11) | `extension/` | Popup with 3 steps (① Target sheet → ② Tickets → ③ Run & results). Reads tickets from Jira (read-only), sends them to KM Tools, shows progress, questions and results. Keeps running in the background |
| KM Tools Apps Script (v3.6) | `apps-script/km_tools.gs` | Lives in the target sheet, deployed as a web app. Checks links (flag/ID rules), reads source sheets (read-only) and builds the ticket tab |

Setup and usage: see [`extension/README.md`](extension/README.md).

## Safety

- **Jira is read-only.** The extension's network lock only allows `GET /rest/api/3/issue/<KEY>`. Everything else is blocked.
- **Source sheets are read-only.** Every write in KM Tools goes through `guard_()`, which refuses anything outside the target sheet.
- **No tokens or keys.** The web app is deployed as *Execute as: Me*, *Access: Only myself*, and uses your own Google and Jira logins in Chrome.

## Install / update

`extension/km_tools.gs` is a copy of `apps-script/km_tools.gs`; the popup's "Copy KM Tools script" button uses it. Keep the two the same.

1. **KM Tools:** paste `apps-script/km_tools.gs` into the sheet's Apps Script and save, then go to **Deploy → Manage deployments → ✏️ → New version**. Or, once set up, run `scripts/deploy-km-tools.sh` (below).
2. **Extension:** load the `extension` folder with **Load unpacked** in `chrome://extensions` (Developer mode on). After updating its files, click ↻ on it.
3. In the popup, click **Check again** in ①. The header shows both versions.

End users install from the release zip. [`release/README.md`](release/README.md) is the install guide shipped inside it.

### Deploy with one command

`scripts/deploy-km-tools.sh` updates KM Tools in your sheet without copy-paste: it pulls the sheet's script project, replaces the file holding KM Tools with `apps-script/km_tools.gs` (other files and the manifest stay), pushes it, makes a new version and points your **existing** web app deployment at it. The URL doesn't change, so the extension needs nothing. `DRY_RUN=1 scripts/deploy-km-tools.sh` shows what it would do without changing anything.

One-time setup on your Mac: run `bash scripts/setup-km-deploy.sh`. It installs Node and clasp into `~/.local/node` (no admin password), signs you in to Google, asks you to turn on **Google Apps Script API** at https://script.google.com/home/usersettings, asks for your Script ID (Apps Script → Project Settings → Script ID) and finds the web app deployment by itself. Your IDs go in `scripts/km-deploy.env`, which is git-ignored.

Both scripts ship in the release zip, so users can do the same; the zip's guide ([`release/README.md`](release/README.md)) has the steps.

## Publishing a new extension version

When the latest GitHub release is newer than a user's installed `manifest.json` version, their popup switches to an **Update required** screen and refuses new tickets until they install it. Publish a release only once it's ready for everyone.

Every release has one asset, `km-ticket-copier.zip`, which extracts to:

```
km-ticket-copier/
  extension/     ← the Chrome extension (Load unpacked this folder)
  apps-script/   ← km_tools.gs, KM Tools to paste into the sheet's Apps Script
  scripts/       ← optional one-command KM Tools update (setup-km-deploy.sh, deploy-km-tools.sh)
  README.md      ← how to install / update both (from release/README.md)
```

1. Bump `"version"` in `extension/manifest.json` (e.g. `1.4.5`). If KM Tools changed, also bump `VERSION` in `apps-script/km_tools.gs` and copy that file to `extension/km_tools.gs`.
2. Merge to `main`.
3. Run:
   ```bash
   scripts/release.sh "What changed"
   ```
   It builds from `origin/main` and refuses to run if the two `km_tools.gs` copies differ or the version was already released. The release notes list both versions.

Drafts and pre-releases don't trigger it. Only the release marked **Latest** does.
