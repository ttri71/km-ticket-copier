# KM Ticket Copier – install / update

This zip has two folders:

| Folder | What it is | Where it goes |
|---|---|---|
| `extension/` | The **KM Ticket Copier** Chrome extension | Chrome → `chrome://extensions` |
| `apps-script/` | **KM Tools** (`km_tools.gs`) | Your target Google Sheet → Extensions → Apps Script |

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

The popup header shows the installed KM Tools version (e.g. "KM Tools v2.8"). Only update it when the release notes show a newer KM Tools version.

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
