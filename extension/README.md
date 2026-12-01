# KM Ticket Copier v1.5.0

The popup has 3 steps: **① Target sheet → ② Tickets → ③ Run & results**. It uses no tokens or keys, only your existing Jira and Google logins in Chrome plus offline rule checks (flag, ID, sheet ID).

This extension copies Jira ticket data into **any** Google Sheet that has KM Tools set up. Each person adds their own target sheet.

## Set up a target sheet (once per sheet)

1. Click the extension icon → **① Target sheet** → **+ New**.
2. Fill in **Name** and **Target sheet link** (`https://docs.google.com/spreadsheets/d/…`).
3. Open the **How to set up KM Tools in a sheet** guide in the popup and follow it:
   1. In the target sheet, go to **Extensions → Apps Script**.
   2. Click **Copy KM Tools script** in the popup, delete the old code in Apps Script, paste, and click **Save**.
   3. Reload the sheet, then click **KM Tools → Run copy jobs now** once.
   4. In Apps Script, go to **Deploy → New deployment → Web app**. Set Execute as **Me** and access **Only myself**, then click Deploy and copy the URL.
4. Paste the URL into **KM Tools web app URL**, then click **Save & check setup**.

## What "Check setup" verifies

| Result | Meaning |
|---|---|
| ✅ KM Tools v2.8 is set up in "…" | Ready to go |
| ❌ not connected yet | No web app URL yet. Do steps 3–4 above |
| ❌ refused the request | Not deployed, or not signed in to Google in this Chrome. Open the URL once in a tab |
| ❌ too old | The sheet has an older KM Tools. Paste the new script, then Deploy → Manage deployments → ✏️ → **New version** |
| ❌ belongs to another sheet | The URL was deployed from a different sheet. Deploy from the target sheet itself |

The check runs again automatically before each batch (results are cached for 10 minutes). If a target isn't ready, its tickets stop with an error and **nothing is copied**.

## Several sheets

- Add as many targets as you like.
- The one you pick in ① becomes the **active** target, marked ★. Step ② shows which sheet you're copying into.
- New tickets go to the active target. Each ticket card shows which sheet it went to.

## Install the extension

Download `km-ticket-copier.zip` from the latest [GitHub release](https://github.com/ttri71/km-ticket-copier/releases/latest). It extracts to `km-ticket-copier/` with an `extension/` folder, an `apps-script/` folder and a `README.md` covering both. In short:

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and select the **`extension`** folder inside `km-ticket-copier`. Pin it from the 🧩 menu.
3. To update, extract the new zip over the same `km-ticket-copier` folder, then click ↻ on the extension card.

Coming from v1.4.4 or older: remove the old extension once, Load unpacked the new `extension` folder, and add your target sheets again.

### Required updates

Every time you open the popup, the extension checks the repo's latest GitHub release again (**Check now** in the footer checks again without reopening). If it's newer than the installed version:

- The popup shows an **Update required** screen instead of the steps, with a **Download the new version** button and the install steps.
- New tickets can't be added or retried until you install the new version. Tickets that already started (running or waiting for your decision) can still finish.

The footer always shows the result, e.g. **✓ Up to date (v1.4.1; latest release v1.4.1)**.

- It uses your GitHub login in Chrome. The repo is private, so the check only works if you're signed in to github.com in this Chrome with an account that can see the repo. If it can't check (signed out, no access, offline), the footer says why and **nothing is blocked**.
- It only reads `github.com/ttri71/km-ticket-copier/releases/latest`. No tokens are used.

## Using it

1. In **② Tickets**, paste the links. Put **one link per line, or separate them with a comma**:
   ```
   https://globalworldwide.atlassian.net/browse/KM-63435, https://globalworldwide.atlassian.net/browse/KM-63439
   ```
   Keys alone work too (`KM-63435, KM-63439`). The popup shows "Found 2 tickets: …" and flags anything that isn't a ticket link.
2. Click **Run**. The popup jumps to **③ Run & results**.
3. You can close the popup. The work runs in Chrome's background worker. A 30-second watchdog wakes it again if Chrome pauses it, and stuck steps resume on their own (a repeat request ID stops a ticket from being copied twice).
4. The toolbar icon shows the most urgent state:

   | Icon | Meaning |
   |---|---|
   | Blue square with a spinning white ring | Tickets still running (hover for how many) |
   | Red square with ✕ | Something failed |
   | Amber square with ! | A link needs your decision (open Results) |
   | Green square with ✓ | All done |
   | KM Ticket Copier logo (violet tile, two white sheets) | Nothing in the list |

5. While a ticket runs, its card shows the field being worked on (e.g. "Checking Loot Table Link (2) · 3 of 6") with a progress bar. It updates every 2 s.
6. A notification appears when the batch finishes.

Whatever you type is saved as you type, so you can click away to copy another link and come back: the popup reopens on the same step with your text still there. It clears after you Save or Run.

Note: Chrome must stay open (the window can be minimised). If Chrome is quit mid-run, the work resumes the next time Chrome starts.

## Cancelling

Use **Cancel** on a ticket card, or **Cancel all** in the banner on ③.

| When you cancel | What happens |
|---|---|
| Waiting / needs your decision | Removed from the queue at once. Nothing written |
| Reading Jira | The read is stopped. Nothing written |
| Checking links / copying | KM Tools stops before the next section and **deletes the unfinished tab** it was building (only that tab, in your own sheet). Shows "Stopping…" until KM Tools confirms |
| Copy already finished | The card says it finished before it could be stopped, and links to the tab |

Use **Run again** on a cancelled card to restart it. Cancelling needs KM Tools v2.3 or newer.

## Safety

- **Jira:** read only. A lock blocks every Jira request except reading one ticket.
- **No tokens:** nothing to copy or store. The web app is deployed as *Only myself*, so only your own Google login can call it.
- **Network:** the extension only talks to `script.google.com/…/s/…/exec` web apps (personal `macros/s/…` or company `a/macros/yourdomain/s/…`), plus one read of `github.com/ttri71/km-ticket-copier/releases/latest` for the new version notice.
- **Every request carries the target sheet's ID.** KM Tools refuses it if the ID isn't its own sheet, so data can't land in the wrong sheet.
- **KM Tools:** reads source sheets only, and its `guard_()` lock blocks writes anywhere except its own sheet. Existing tabs are never changed.
