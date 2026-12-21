# KM Ticket Copier – install / update

This zip has these folders:

| Folder | What it is | Where it goes |
|---|---|---|
| `extension/` | The **KM Ticket Copier** Chrome extension | Chrome → `chrome://extensions` |
| `apps-script/` | **KM Tools** (`km_tools.gs`) | Your target Google Sheet → Extensions → Apps Script |
| `scripts/` | Optional: update KM Tools with one command (Mac) | See "Update with one command" in section 2 |

Keep the extracted `km-ticket-copier` folder somewhere permanent (e.g. Documents), not in Downloads. Chrome loads the extension straight from it.

---

## 1. Chrome extension (`extension/`)

### First install
1. Open `chrome://extensions` and turn on **Developer mode** (top right).
2. Click **Load unpacked** and select the **`extension`** folder inside `km-ticket-copier`.
3. Pin it from the 🧩 menu in the toolbar.

### Update to a new version
1. Extract the new zip **over the same `km-ticket-copier` folder**, replacing the old files. The `extension` folder must stay in the same place.
2. In `chrome://extensions`, click ↻ on **KM Ticket Copier**.
3. Open the popup. The footer should say **✓ Up to date**.

### Coming from v1.4.4 or older (one time only)
Older versions were loaded from a folder without `extension/` inside. Chrome ties the extension to its folder, so switch once:
1. In `chrome://extensions`, click **Remove** on the old KM Ticket Copier.
2. **Load unpacked** the new **`extension`** folder (see First install).
3. Open the popup and add your target sheet again in **① Target sheet**: the sheet link and the KM Tools web app URL. Removing the old extension cleared these.

Update notices need you signed in to **github.com** in Chrome, with access to the `ttri71/km-ticket-copier` repo.

---

## 2. KM Tools Apps Script (`apps-script/km_tools.gs`)

The popup header shows the installed KM Tools version (e.g. "KM Tools v3.6"). Only update it when the release notes show a newer KM Tools version.

### First install (once per target sheet)
1. Open the target sheet → **Extensions → Apps Script**.
2. Delete the old code, paste the contents of `apps-script/km_tools.gs`, and click **Save**.
3. Reload the sheet, then click **KM Tools → Run copy jobs now** once and allow access.
4. In Apps Script, go to **Deploy → New deployment → Web app**. Set Execute as **Me** and Who has access **Only myself**. Click **Deploy** and copy the URL (ends with `/exec`).
5. In the extension popup → **① Target sheet**, paste the URL, then click **Save & check setup**.

### Update to a new version
1. Paste the new `apps-script/km_tools.gs` over the old code in Apps Script and click **Save**.
2. Go to **Deploy → Manage deployments → ✏️ → Version: New version → Deploy**. The URL stays the same.
3. In the popup, click **Check again** in ①. It should show the new KM Tools version.

### Update with one command (optional, Mac)

Instead of the paste-and-deploy steps above, you can update KM Tools with one command. It puts the new `km_tools.gs` into your sheet's Apps Script and moves your **existing** web app to the new version, so the URL stays the same and the extension needs nothing.

**Before you start:** do the KM Tools **First install** above once, so your sheet already has a KM Tools web app.

**One-time setup** (about 5 minutes):
1. Open **Terminal** and go to the extracted folder, for example:
   ```bash
   cd ~/Documents/km-ticket-copier
   ```
2. Run the setup:
   ```bash
   bash scripts/setup-km-deploy.sh
   ```
   It walks you through everything:
   - installs Node and clasp, Google's official Apps Script tool, into `~/.local/node` (about 50 MB download, no admin password, nothing system-wide)
   - opens a Google sign-in page: use the account that owns your data sheet and click **Allow**
   - opens script.google.com/home/usersettings: turn **Google Apps Script API** ON, then press Enter in Terminal
   - asks for your **Script ID**: your data sheet → **Extensions → Apps Script → Project Settings (⚙️) → IDs → Script ID**
   - finds your KM Tools web app by itself. If you have more than one, it asks which one.

   It saves your IDs in `scripts/km-deploy.env`. Keep that file: extracting a new zip over the folder doesn't overwrite it.

**Every update after that:**
1. Extract the new zip over the same `km-ticket-copier` folder, as for the extension.
2. In Terminal, from that folder:
   ```bash
   bash scripts/deploy-km-tools.sh
   ```
   It ends with **✅ KM Tools x.y is live**. To only see what it would change, put `DRY_RUN=1 ` in front of the command.
3. In the popup, click **Check again** in ①.

If something goes wrong, the paste-and-deploy steps above still work as before.
