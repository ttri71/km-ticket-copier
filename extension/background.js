// KM Ticket Copier – background worker. Keeps working after the popup closes.
const JIRA = 'https://globalworldwide.atlassian.net';
const ACTIVE = ['queued', 'reading', 'checking', 'building', 'decided', 'cancelling'];
const jiraAbort = {};   // ticket key → AbortController for its Jira read
const STUCK_MS = 8 * 60 * 1000;
const VERIFY_TTL = 10 * 60 * 1000;
const MIN_VERSION = '2.9';   // 2.9: "11-15" stays text, chase-reward tables (compared as a version: 2.10 > 2.9)
const WATCH_MIN = 0.5;   // watchdog: wakes the worker every 30 s if Chrome paused it
// New-version check: reads the repo's latest GitHub release page with the user's own GitHub login (private repo).
const REPO = 'ttri71/km-ticket-copier';
const RELEASES = `https://github.com/${REPO}/releases`;
const UPDATE_TTL = 30 * 60 * 1000;   // reuse of the last answer for add / retry; every popup open checks GitHub fresh
let spinFrame = 0, spinTimer = null;
// Personal: script.google.com/macros/s/ID/exec · Company (Workspace): script.google.com/a/macros/DOMAIN/s/ID/exec
const APP_URL_RE = /^https:\/\/script\.google\.com\/(?:a\/macros\/[\w.-]+|macros(?:\/u\/\d+)?)\/s\/[\w-]+\/exec$/;
const cleanUrl = u => String(u || '').trim().replace(/[?#].*$/, '').replace(/\/$/, '');
let running = false;

// HARD LOCK: the extension may only READ from Jira, may only send to a Google Apps Script web app,
// and may only READ this repo's "latest release" page on GitHub.
const rawFetch = self.fetch.bind(self);
self.fetch = (url, opts = {}) => {
  const u = new URL(String(url), self.location.href);
  const method = (opts.method || 'GET').toUpperCase();
  if (u.origin === self.location.origin) {
    // The extension's own packaged files (icons). Read-only, never leaves the computer.
    if (method !== 'GET') return Promise.reject(new Error('BLOCKED: own files are read-only'));
  } else if (u.hostname.endsWith('atlassian.net')) {
    if (method !== 'GET' || !/^\/rest\/api\/3\/issue\/[A-Z][A-Z0-9]+-\d+$/.test(u.pathname)) {
      return Promise.reject(new Error('BLOCKED: the extension never changes Jira (only reads tickets)'));
    }
  } else if (u.hostname === 'github.com') {
    if (method !== 'GET' || u.pathname !== `/${REPO}/releases/latest`) {
      return Promise.reject(new Error('BLOCKED: the extension only reads its own latest release on GitHub'));
    }
  } else if (!/^script\.google(usercontent)?\.com$/.test(u.hostname)) {
    return Promise.reject(new Error('BLOCKED: unexpected address ' + u.hostname));
  }
  return rawFetch(url, opts);
};

const load = async () => (await chrome.storage.local.get({ tickets: [], targets: [], active: '', unseen: false, settings: null }));
const saveTickets = tickets => chrome.storage.local.set({ tickets });
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const sheetIdOf = url => ((String(url || '').match(/docs\.google\.com\/spreadsheets\/d\/([\w-]+)/) || [])[1] || '');

chrome.runtime.onInstalled.addListener(async () => { chrome.alarms.create('watch', { periodInMinutes: WATCH_MIN }); await migrate(); updateIcon(); kick(); });
chrome.runtime.onStartup.addListener(() => { chrome.alarms.create('watch', { periodInMinutes: WATCH_MIN }); kick(); });
chrome.alarms.onAlarm.addListener(() => kick());
chrome.storage.onChanged.addListener(ch => { if (ch.tickets || ch.unseen) updateIcon(); });

// v1.0 stored one web app URL; turn it into a target.
async function migrate() {
  const { settings, targets } = await load();
  if (settings && settings.url && !targets.length) {
    const t = { id: newId(), name: 'My data sheet', sheetUrl: '', sheetId: '', appUrl: settings.url, check: null };
    await chrome.storage.local.set({ targets: [t], active: t.id, settings: null });
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, send) => {
  (async () => {
    try {
      if (msg.type === 'add') send(await addTickets(msg.text));
      else if (msg.type === 'decide') { await patch(msg.key, t => ({ ...t, status: 'decided', decisions: msg.decisions, buildId: newId() })); send({ ok: true }); }
      else if (msg.type === 'cancel') send(await cancelTicket(msg.key));
      else if (msg.type === 'cancelAll') { const { tickets } = await load(); for (const t of tickets) if (ACTIVE.includes(t.status) || t.status === 'needs_decision') await cancelTicket(t.key); send({ ok: true }); }
      else if (msg.type === 'retry') { const blocked = await updateBlock(); if (blocked) { send(blocked); return; }
        await patch(msg.key, t => ({ ...t, status: 'queued', error: '', requestId: newId() })); send({ ok: true }); }
      else if (msg.type === 'remove') { const { tickets } = await load(); await saveTickets(tickets.filter(t => t.key !== msg.key || ACTIVE.includes(t.status))); send({ ok: true }); }
      else if (msg.type === 'clear') { const { tickets } = await load(); await saveTickets(tickets.filter(t => ACTIVE.includes(t.status) || t.status === 'needs_decision')); send({ ok: true }); }
      else if (msg.type === 'seen') { await chrome.storage.local.set({ unseen: false }); send({ ok: true }); }
      else if (msg.type === 'saveTarget') send(await saveTarget(msg.target, msg.makeActive));
      else if (msg.type === 'deleteTarget') send(await deleteTarget(msg.id));
      else if (msg.type === 'checkTarget') send(await checkTarget(msg.id, true));
      else if (msg.type === 'checkUpdate') { send(await checkUpdate(msg.force)); return; }   // no ticket work to kick
      else send({ ok: false });
    } catch (e) { send({ ok: false, error: String(e.message || e) }); }
    kick();
    updateIcon();
  })();
  return true;
});

// ───────── New version on GitHub ─────────
// "1.4.0" vs "1.3.9" → 1 / 0 / -1. Ignores a leading "v" and anything after the numbers (e.g. "-beta").
function cmpVersion(a, b) {
  const p = v => String(v).replace(/^v/i, '').split(/[^\d.]/)[0].split('.').map(n => parseInt(n, 10) || 0);
  const x = p(a), y = p(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0) ? 1 : -1;
  }
  return 0;
}

// github.com/<repo>/releases/latest redirects to …/releases/tag/<tag> when the user is signed in to GitHub
// in Chrome and can see the repo. Otherwise GitHub answers 404 (or the sign-in page); the popup shows why.
async function checkUpdate(force) {
  const current = chrome.runtime.getManifest().version;
  const { update } = await chrome.storage.local.get({ update: null });
  let u = update;
  if (force || !u || Date.now() - u.at > UPDATE_TTL) {
    u = { at: Date.now(), latest: '', url: '', reason: '' };
    try {
      const r = await fetch(`${RELEASES}/latest`, { method: 'GET', credentials: 'include', redirect: 'follow', cache: 'no-store' });
      const m = r.ok && new URL(r.url).pathname.match(/\/releases\/tag\/([^/]+)$/);
      if (m) { u.latest = decodeURIComponent(m[1]); u.url = r.url; }
      else u.reason = r.status === 404 || /\/login/.test(r.url) ? 'no-access' : r.ok ? 'no-release' : 'http-' + r.status;
    } catch (e) { u.reason = 'offline'; }
    await chrome.storage.local.set({ update: u });
  }
  const available = !!u.latest && cmpVersion(u.latest, current) > 0;
  // "Skip this version" on the Update required screen: that exact release no longer blocks anything.
  // A newer release is a different version, so it is required again.
  const { updateSkipped } = await chrome.storage.local.get({ updateSkipped: '' });
  const skipped = available && updateSkipped === u.latest;
  return { ...u, current, available, skipped, required: available && !skipped };
}

// Forced update: while a newer release exists, no NEW ticket work may start (adding / retrying).
// Tickets already running or waiting for a decision are allowed to finish.
// If GitHub can't be reached or the user can't see the repo, we can't know, so nothing is blocked.
// A version the user chose to skip (e.g. the new release has a bug) does not block either.
async function updateBlock() {
  const u = await checkUpdate(false);
  return u.required ? { ok: false, update: true, error: `Update required: version ${u.latest} is out (you have v${u.current}). Download it from the popup, then try again.` } : null;
}

// ───────── Targets (sheet + its KM Tools web app) ─────────
async function saveTarget(t, makeActive) {
  const sheetId = sheetIdOf(t.sheetUrl);
  if (!sheetId) return { ok: false, error: 'Sheet link must look like https://docs.google.com/spreadsheets/d/…' };
  const appUrl = cleanUrl(t.appUrl);
  if (appUrl && /\/dev$/.test(appUrl)) return { ok: false, error: 'That is the test URL (ends with /dev). Use the Web app URL from Deploy → Manage deployments (ends with /exec).' };
  if (appUrl && !APP_URL_RE.test(appUrl)) return { ok: false, error: 'Web app URL must look like https://script.google.com/macros/s/…/exec (or …/a/macros/yourcompany.com/s/…/exec). Copy it from Deploy → Manage deployments → Web app.' };
  const { targets, active } = await load();
  const i = targets.findIndex(x => x.id === t.id);
  const prev = i >= 0 ? targets[i] : {};
  const changed = prev.sheetId !== sheetId || prev.appUrl !== appUrl;
  const item = { id: t.id || newId(), name: (t.name || '').trim() || 'Sheet ' + sheetId.slice(0, 6), sheetUrl: t.sheetUrl.trim(),
                 sheetId, appUrl, check: changed ? null : prev.check || null };
  if (i >= 0) targets[i] = item; else targets.push(item);
  await chrome.storage.local.set({ targets, active: makeActive || !active ? item.id : active });
  return { ok: true, target: item };
}

async function deleteTarget(id) {
  const { targets, active, tickets } = await load();
  if (tickets.some(t => t.targetId === id && ACTIVE.includes(t.status))) return { ok: false, error: 'Tickets are still running for this sheet.' };
  const rest = targets.filter(t => t.id !== id);
  await chrome.storage.local.set({ targets: rest, active: active === id ? (rest[0] ? rest[0].id : '') : active });
  return { ok: true };
}

// Is KM Tools set up in that sheet? Asks the web app which sheet + version it is.
async function checkTarget(id, force) {
  const { targets } = await load();
  const t = targets.find(x => x.id === id);
  if (!t) return { ok: false, msg: 'Target not found' };
  if (!force && t.check && t.check.ok && Date.now() - t.check.at < VERIFY_TTL && cmpVersion(t.check.version || '0', MIN_VERSION) >= 0) return t.check;
  let res;
  if (!t.sheetId) res = { ok: false, step: 'sheet', msg: 'Add the sheet link first.' };
  else if (!t.appUrl) res = { ok: false, step: 'deploy', msg: 'KM Tools is not connected yet: install the script in this sheet, deploy it as a web app, and paste the URL.' };
  else {
    try {
      const r = await post(t, { action: 'ping' });
      if (r && r.status === 'error') res = { ok: false, step: /Wrong sheet/.test(r.error) ? 'wrong' : 'deploy', msg: r.error };
      else if (!r || (r.app !== 'KM Tools' && !r.version)) res = { ok: false, step: 'deploy', msg: 'That URL is not a KM Tools web app.' };
      else if (r.sheetId && r.sheetId !== t.sheetId) res = { ok: false, step: 'wrong', msg: `This web app belongs to another sheet ("${r.sheet}"). Deploy KM Tools from the target sheet itself.` };
      else if (!r.sheetId || cmpVersion(r.version || '0', MIN_VERSION) < 0) res = { ok: false, step: 'update', msg: `KM Tools v${r.version || '?'} in "${r.sheet}" is too old: paste the new km_tools.gs, then Deploy → Manage deployments → New version.` };
      else res = { ok: true, step: 'ok', msg: `KM Tools v${r.version} is set up in "${r.sheet}"`, sheet: r.sheet, version: r.version };
    } catch (e) { res = { ok: false, step: 'deploy', msg: String(e.message || e) }; }
  }
  res.at = Date.now();
  const fresh = (await load()).targets;
  const i = fresh.findIndex(x => x.id === id);
  if (i >= 0) { fresh[i].check = res; if (res.sheet && /^Sheet /.test(fresh[i].name)) fresh[i].name = res.sheet; await chrome.storage.local.set({ targets: fresh }); }
  return res;
}

// ───────── Tickets ─────────
// Accepts links or keys separated by commas, spaces, semicolons or new lines.
function parseTickets(text) {
  const parts = String(text || '').split(/[\s,;]+|(?=https?:\/\/)/i).filter(Boolean);
  const keys = [], bad = [];
  parts.forEach(p => {
    const m = p.toUpperCase().match(/(?:^|\/BROWSE\/|SELECTEDISSUE=)([A-Z][A-Z0-9]+-\d+)(?:$|[/?#&])/);
    if (m) { if (!keys.includes(m[1])) keys.push(m[1]); } else bad.push(p);
  });
  return { keys, bad };
}
async function addTickets(text) {
  const blocked = await updateBlock();
  if (blocked) return blocked;
  const { tickets, targets, active } = await load();
  const target = targets.find(t => t.id === active);
  if (!target) return { ok: false, error: 'Choose a target sheet in step ① first.' };
  const { keys, bad } = parseTickets(text);
  if (!keys.length) return { ok: false, error: 'No ticket links found. Example: https://globalworldwide.atlassian.net/browse/KM-63435' };
  const added = [];
  keys.forEach(key => {
    if (tickets.some(t => t.key === key && (ACTIVE.includes(t.status) || t.status === 'needs_decision'))) return;
    const i = tickets.findIndex(t => t.key === key);
    if (i >= 0) tickets.splice(i, 1);
    tickets.push({ key, status: 'queued', summary: '', targetId: target.id, targetName: target.name,
                   requestId: newId(), added: Date.now(), updated: Date.now() });
    added.push(key);
  });
  await saveTickets(tickets);
  return { ok: true, added, bad, target: target.name };
}

async function patch(key, fn) {
  const { tickets } = await load();
  const i = tickets.findIndex(t => t.key === key);
  if (i < 0) return null;
  tickets[i] = { ...fn(tickets[i]), updated: Date.now() };
  if (!['reading', 'checking', 'building', 'cancelling'].includes(tickets[i].status)) delete tickets[i].progress;
  await saveTickets(tickets);
  return tickets[i];
}

async function kick() {
  if (running) return;
  running = true;
  const keepAlive = setInterval(() => chrome.runtime.getPlatformInfo(() => {}), 20000);
  startSpin();
  try {
    const { tickets } = await load();
    let changed = false;
    tickets.forEach(t => {
      if (['reading', 'checking', 'building', 'cancelling'].includes(t.status) && Date.now() - t.updated > STUCK_MS) {
        t.status = t.status === 'cancelling' ? 'cancelled' : t.status === 'building' ? 'decided' : 'queued'; changed = true;
      }
    });
    if (changed) await saveTickets(tickets);
    let worked = false;
    for (;;) {
      const { tickets: list } = await load();
      const next = list.find(t => t.status === 'queued' || t.status === 'decided');
      if (!next) break;
      worked = true;
      if (next.status === 'decided') await buildDecided(next); else await processTicket(next);
    }
    if (worked) await finishNotice();
  } finally {
    clearInterval(keepAlive);
    stopSpin();
    running = false;
    updateIcon();
  }
}

async function targetFor(t) {
  const { targets } = await load();
  const target = targets.find(x => x.id === t.targetId);
  if (!target) throw new Error('The target sheet for this ticket was deleted.');
  const chk = await checkTarget(target.id, false);
  if (!chk.ok) throw new Error('Target "' + target.name + '" is not ready: ' + chk.msg);
  return target;
}

// ───────── Cancel ─────────
// Waiting / needs decision → cancelled at once. Reading Jira → read aborted.
// Checking / copying → KM Tools is told to stop; it deletes the half-built tab. We wait for its answer.
async function cancelTicket(key) {
  const { tickets, targets } = await load();
  const t = tickets.find(x => x.key === key);
  if (!t) return { ok: false };
  if (['queued', 'decided', 'needs_decision'].includes(t.status)) {
    await patch(key, x => ({ ...x, status: 'cancelled', note: 'Cancelled before it started – nothing was added to the sheet.', plan: null, questions: null }));
  } else if (t.status === 'reading') {
    await patch(key, x => ({ ...x, status: 'cancelled', note: 'Cancelled while reading Jira – nothing was added to the sheet.' }));
    if (jiraAbort[key]) jiraAbort[key].abort();
  } else if (t.status === 'checking' || t.status === 'building') {
    await patch(key, x => ({ ...x, status: 'cancelling' }));
    const target = targets.find(x => x.id === t.targetId);
    const cancelId = t.status === 'building' ? t.buildId : t.requestId;
    if (target) post(target, { action: 'cancel', cancelId }).catch(() => {});
  }
  return { ok: true };
}

const current = async key => (await load()).tickets.find(x => x.key === key) || {};
const stopped = async key => ['cancelled', 'cancelling'].includes((await current(key)).status);

// Final answer from KM Tools, taking a cancel request into account.
async function finish(key, res) {
  const cur = await current(key);
  if (cur.status === 'cancelled') return;
  if (cur.status === 'cancelling') {
    if (res.status === 'done') {
      await patch(key, x => ({ ...x, status: 'done', report: res, plan: null, questions: null, note: 'The copy finished before it could be stopped – the tab was created.' }));
      await chrome.storage.local.set({ unseen: true });
    } else {
      await patch(key, x => ({ ...x, status: 'cancelled', plan: null, questions: null,
        note: res.status === 'cancelled' ? 'Stopped – KM Tools removed the unfinished tab, nothing was kept.' : 'Stopped – nothing was added to the sheet.' }));
    }
    return;
  }
  if (res.status === 'needs_decision') await patch(key, x => ({ ...x, status: 'needs_decision', plan: res.plan, questions: res.questions }));
  else if (res.status === 'done') { await patch(key, x => ({ ...x, status: 'done', report: res, plan: null, questions: null, note: '' })); await chrome.storage.local.set({ unseen: true }); }
  else if (res.status === 'cancelled') await patch(key, x => ({ ...x, status: 'cancelled', note: 'Stopped – nothing was kept.' }));
  else throw new Error(res.error || 'Unknown response from KM Tools');
}

async function fail(key, e) {
  if (await stopped(key)) {
    const cur = await current(key);
    if (cur.status === 'cancelling') await patch(key, x => ({ ...x, status: 'cancelled', note: 'Stopped.' }));
    return;
  }
  await patch(key, x => ({ ...x, status: 'error', error: String(e.message || e) }));
}

// While KM Tools works, read its progress note every 2 s and show it on the ticket card.
async function postWithProgress(target, key, body) {
  let live = true;
  const poll = async () => {
    while (live) {
      await new Promise(r => setTimeout(r, 2000));
      if (!live) break;
      try {
        const p = await post(target, { action: 'progress', progressId: body.requestId });
        if (live && p && p.text) await patch(key, x => (['checking', 'building', 'cancelling'].includes(x.status) ? { ...x, progress: { text: p.text, i: p.i || 0, n: p.n || 0 } } : x));
      } catch (_) { /* progress is only cosmetic */ }
    }
  };
  poll();
  try { return await post(target, body); }
  finally { live = false; }
}

async function processTicket(t) {
  try {
    await patch(t.key, x => ({ ...x, status: 'reading', error: '', note: '', progress: { text: 'Reading the Jira ticket', i: 0, n: 0 } }));
    const target = await targetFor(t);
    if (!/^[A-Z][A-Z0-9]+-\d+$/.test(t.key)) throw new Error('Not a ticket key: ' + t.key);
    jiraAbort[t.key] = new AbortController();
    let r;
    try {
      r = await fetch(`${JIRA}/rest/api/3/issue/${t.key}?fields=summary,description`,
        { method: 'GET', credentials: 'include', headers: { Accept: 'application/json' }, signal: jiraAbort[t.key].signal });
    } finally { delete jiraAbort[t.key]; }
    if (await stopped(t.key)) return;
    if (r.status === 401 || r.status === 403) throw new Error('Jira: not logged in. Open Jira in Chrome and log in.');
    if (r.status === 404) throw new Error('Jira: ticket not found or no access.');
    if (!r.ok) throw new Error('Jira error ' + r.status);
    const issue = await r.json();
    const summary = issue.fields.summary || '';
    if (await stopped(t.key)) return;
    await patch(t.key, x => ({ ...x, status: 'checking', summary, progress: { text: 'Sending to KM Tools', i: 0, n: 0 } }));
    const res = await postWithProgress(target, t.key, { action: 'process', requestId: t.requestId,
      ticket: { key: t.key, summary, adf: issue.fields.description } });
    await finish(t.key, res);
  } catch (e) { await fail(t.key, e); }
}

async function buildDecided(t) {
  try {
    await patch(t.key, x => ({ ...x, status: 'building', note: '', progress: { text: 'Starting the copy', i: 0, n: 0 } }));
    const target = await targetFor(t);
    if (await stopped(t.key)) return;
    const res = await postWithProgress(target, t.key, { action: 'build', requestId: t.buildId, plan: t.plan, decisions: t.decisions });
    if (res.status !== 'done' && res.status !== 'cancelled' && !(await stopped(t.key))) throw new Error(res.error || 'Build failed');
    await finish(t.key, res);
  } catch (e) { await fail(t.key, e); }
}

async function post(target, body) {
  if (!APP_URL_RE.test(target.appUrl || '')) throw new Error('The web app URL is not a KM Tools /exec link – fix it in ① Target sheet.');
  body.sheetId = target.sheetId;          // KM Tools refuses the request if this is not its own sheet
  const r = await fetch(target.appUrl, {
    method: 'POST', credentials: 'include', redirect: 'follow',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body)
  });
  const text = await r.text();
  try { return JSON.parse(text); }
  catch (_) {
    if (r.status === 404) throw new Error('Web app not found (404): the deployment was deleted or the link is incomplete. Copy the URL again from Deploy → Manage deployments.');
    if (/accounts\.google\.com|ServiceLogin|Sign in/i.test(text + r.url)) throw new Error('Google asked to sign in: log in to Google in this Chrome with the account that owns the sheet, then Check again.');
    if (/unable to open the file|Sorry/i.test(text)) throw new Error('Google could not open the script. This usually happens when several Google accounts are signed in: use a Chrome profile with only the sheet owner\'s account, or make that account the first one you signed in with.');
    if (/authoriz|permission/i.test(text)) throw new Error('KM Tools needs permission: open the sheet → KM Tools → Run copy jobs now → allow access, then Check again.');
    if (/<html/i.test(text)) throw new Error('KM Tools web app refused the request (HTTP ' + r.status + '). Try the "Test link in a tab" button to see Google\'s message.');
    throw new Error('Bad reply from KM Tools: ' + text.slice(0, 120));
  }
}

async function finishNotice() {
  const { tickets } = await load();
  if (tickets.some(t => ACTIVE.includes(t.status))) return;
  const done = tickets.filter(t => t.status === 'done').length;
  const ask = tickets.filter(t => t.status === 'needs_decision').length;
  const err = tickets.filter(t => t.status === 'error').length;
  const parts = [];
  const cancelled = tickets.filter(t => t.status === 'cancelled').length;
  if (done) parts.push(`${done} done`);
  if (cancelled) parts.push(`${cancelled} cancelled`);
  if (ask) parts.push(`${ask} need your decision`);
  if (err) parts.push(`${err} failed`);
  chrome.notifications.create({ type: 'basic', iconUrl: `icons/${err ? 'err' : ask ? 'warn' : 'done'}128.png`,
    title: 'KM Ticket Copier', message: parts.join(' · ') || 'Finished', priority: 1 });
}

// Icon priority: running (blue spinner) > error (red ✕) > needs decision (amber !) > done (green ✓) > idle (logo only).
// The status badge is drawn into the icon's bottom-right corner, so no Chrome badge text is used: it would cover
// the spinner. The running count is in the icon's tooltip and on the Results tab.
function iconState(tickets, unseen) {
  const active = tickets.filter(t => ACTIVE.includes(t.status)).length;
  if (active) return { state: 'run', badge: '', color: '#1a73e8', title: active + (tickets.some(t => t.status === 'cancelling') ? ' running / stopping' : ' running') };
  if (tickets.some(t => t.status === 'error')) return { state: 'err', badge: '', color: '#d93025', title: 'error – open to see why' };
  if (tickets.some(t => t.status === 'needs_decision')) return { state: 'warn', badge: '', color: '#f29900', title: 'needs your decision' };
  if (tickets.some(t => t.status === 'done')) return { state: 'done', badge: '', color: '#188038', title: unseen ? 'all done – open to see results' : 'all done' };
  return { state: 'idle', badge: '', color: '#777', title: 'idle' };
}

// Icons are decoded once into ImageData and drawn directly (no file loading per frame).
const iconCache = {};
async function iconData(name) {
  if (iconCache[name]) return iconCache[name];
  const out = {};
  for (const size of [16, 32]) {
    const file = name.startsWith('spin') ? `icons/${name}_${size}.png` : `icons/${name}${size}.png`;
    const blob = await (await rawFetch(chrome.runtime.getURL(file))).blob();
    const bmp = await createImageBitmap(blob);
    const cv = new OffscreenCanvas(size, size), cx = cv.getContext('2d');
    cx.drawImage(bmp, 0, 0, size, size);
    out[size] = cx.getImageData(0, 0, size, size);
  }
  return (iconCache[name] = out);
}
async function setIconFile(name) {
  try { await chrome.action.setIcon({ imageData: await iconData(name) }); }
  catch (e) {
    const file = name.startsWith('spin') ? `icons/${name}_16.png` : `icons/${name}16.png`;
    try { await chrome.action.setIcon({ path: file }); } catch (e2) { console.warn('icon', name, e2); }
  }
}

// Spinning icon while anything runs (8 frames). Stops by itself when work ends.
function startSpin() {
  if (spinTimer) return;
  spinTimer = setInterval(async () => {
    const { tickets } = await load();
    if (!tickets.some(t => ACTIVE.includes(t.status))) return;
    spinFrame = (spinFrame + 1) % 8;
    setIconFile('spin' + spinFrame);
  }, 250);
}
function stopSpin() { clearInterval(spinTimer); spinTimer = null; }

async function updateIcon() {
  try { await updateIcon_(); } catch (e) { console.warn('updateIcon', e); }
}
async function updateIcon_() {
  const { tickets, unseen } = await load();
  const s = iconState(tickets, unseen);
  await setIconFile(s.state === 'run' ? 'spin' + spinFrame : s.state);
  await chrome.action.setBadgeText({ text: s.badge });
  await chrome.action.setBadgeBackgroundColor({ color: s.color });
  await chrome.action.setTitle({ title: 'KM Ticket Copier – ' + s.title });
}
