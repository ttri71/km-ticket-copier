const $ = id => document.getElementById(id);
const send = msg => chrome.runtime.sendMessage(msg);
const ACTIVE = ['queued', 'reading', 'checking', 'building', 'decided', 'cancelling'];
const LABEL = { queued: 'Waiting', reading: 'Reading Jira…', checking: 'Checking links…', building: 'Copying…',
  decided: 'Copying…', needs_decision: 'Needs your decision', done: 'Done', error: 'Error', cancelling: 'Stopping…', cancelled: 'Cancelled' };
const CHIP = { queued: 'run', reading: 'run', checking: 'run', building: 'run', decided: 'run',
  needs_decision: 'warn', done: 'done', error: 'err', cancelling: 'run', cancelled: 'off' };
let editingId = '';
// Draft = what you typed but haven't saved/run yet. Kept in storage so it survives the popup closing.
let draft = { ticketText: '', form: null };
const saveDraft = () => chrome.storage.local.set({ draft });

const state = () => chrome.storage.local.get({ targets: [], active: '', tickets: [], view: '', draft: { ticketText: '', form: null } });

// Same rule as the background worker: links/keys separated by commas, spaces, semicolons or new lines.
function parseTickets(text) {
  const parts = String(text || '').split(/[\s,;]+|(?=https?:\/\/)/i).filter(Boolean);
  const keys = [], bad = [];
  parts.forEach(p => {
    const m = p.toUpperCase().match(/(?:^|\/BROWSE\/|SELECTEDISSUE=)([A-Z][A-Z0-9]+-\d+)(?:$|[/?#&])/);
    if (m) { if (!keys.includes(m[1])) keys.push(m[1]); } else bad.push(p);
  });
  return { keys, bad };
}

// ───────── Steps ─────────
function show(v) {
  const b = document.body.classList;
  if (b.contains('gated') && b.contains('busy')) v = 'results';   // update required: only running tickets stay visible
  ['target', 'tickets', 'results'].forEach(n => { $('v-' + n).hidden = n !== v; });
  document.querySelectorAll('#steps button').forEach(b => b.classList.toggle('on', b.dataset.v === v));
  chrome.storage.local.set({ view: v });
  if (v === 'tickets') { renderTargetLine(); $('input').focus(); }
}
document.querySelectorAll('#steps button').forEach(b => { b.onclick = () => show(b.dataset.v); });
// ───────── Theme switch (header): White (sun) → Blue (half circle) → Dark (moon) ─────────
// theme.js applies the saved choice before the popup is drawn; this button cycles and saves it.
// The button shows the current theme's icon; its tooltip names the next one.
const THEMES = ['white', 'blue', 'dark'];
const THEME_NAME = { white: 'White', blue: 'Blue', dark: 'Dark' };
const curTheme = () => document.documentElement.dataset.theme || 'blue';
function syncThemeBtn() {
  const cur = curTheme(), next = THEMES[(THEMES.indexOf(cur) + 1) % THEMES.length];
  const label = 'Theme: ' + THEME_NAME[cur] + ' (click for ' + THEME_NAME[next] + ')';
  $('themeT').title = label; $('themeT').setAttribute('aria-label', label);
}
$('themeT').onclick = () => {
  const next = THEMES[(THEMES.indexOf(curTheme()) + 1) % THEMES.length];
  if (next === 'blue') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = next;
  try { localStorage.setItem('kmTheme', next); } catch (_) {}
  syncThemeBtn();
};
syncThemeBtn();

$('toTickets').onclick = () => show('tickets');
$('more').onclick = () => show('tickets');

async function init() {
  try {   // version label is informational only; never let it stop the popup
    const { targets: ts, active: ac } = await state();
    const a = ts.find(t => t.id === ac);
    $('ver').textContent = 'v' + chrome.runtime.getManifest().version +
      (a && a.check && a.check.version ? ' · KM Tools v' + a.check.version : '');
  } catch (_) {}
  send({ type: 'seen' });
  checkUpdate(true);   // asks GitHub fresh every time the popup opens; runs on its own, never holds up the popup
  const st = await state();
  draft = st.draft || { ticketText: '', form: null };
  $('input').value = draft.ticketText || '';
  await renderTargets(draft.form ? draft.form.id : undefined);
  render();
  const ready = st.targets.some(t => t.id === st.active && t.check && t.check.ok);
  const busy = st.tickets.some(t => ACTIVE.includes(t.status) || t.status === 'needs_decision');
  // Reopen on the step you left, so you can carry on where you were.
  show(st.view || (!ready ? 'target' : busy ? 'results' : 'tickets'));
}

// ───────── Forced update ─────────
// The background worker reads the latest GitHub release every time the popup opens (and on "Check now").
// When it is newer than this extension, the steps are replaced by the "Update required" screen and
// the background refuses new tickets. If GitHub can't be checked, the footer says why and nothing is blocked.
const UPD_MSG = {
  'no-access': "Can't check for updates. Sign in to github.com with access to the repo.",
  'no-release': 'No releases on GitHub yet.',
  'offline': "Can't reach GitHub to check for updates."
};
async function checkUpdate(force) {
  const st = $('updStatus');
  st.className = 'wait'; st.textContent = 'Checking for updates…'; st.title = '';
  let u;
  try { u = await send({ type: 'checkUpdate', force: !!force }); } catch (_) {}
  if (!u || u.ok === false) { st.className = 'warn'; st.textContent = "Couldn't check for updates."; return; }
  const gated = !!u.required;
  document.body.classList.toggle('gated', gated);
  $('updateGate').hidden = !gated;
  if (gated) {
    $('updateText').textContent = `Version ${u.latest} is out. You have v${u.current}. Please update before running new tickets.`;
    $('updateLink').href = u.url;
    const { tickets } = await state();
    const busy = tickets.some(t => ACTIVE.includes(t.status) || t.status === 'needs_decision');
    document.body.classList.toggle('busy', busy);
    $('gateBusy').hidden = !busy;
    if (busy) show('results');
  }
  $('skipT').onclick = async () => {
    if (!confirm(`Skip ${u.latest}?\n\nYou can keep using v${u.current}. The update screen comes back only when a newer version than ${u.latest} is released. You can still update from the footer at any time.`)) return;
    await chrome.storage.local.set({ updateSkipped: u.latest });
    document.body.classList.remove('busy');
    checkUpdate(false);
  };
  $('updGet').hidden = !u.skipped;
  $('updGet').href = u.url || '#';
  st.className = gated || u.skipped ? 'warn' : u.latest ? 'ok' : 'warn';
  st.textContent = gated ? `Update to ${u.latest} required`
    : u.skipped ? `${u.latest} skipped · on v${u.current}`
    : u.latest ? `Up to date · v${u.current}`
    : UPD_MSG[u.reason] || `Can't check for updates (GitHub ${String(u.reason || '').replace('http-', 'error ')}).`;
  st.title = u.latest ? `Installed v${u.current} · latest release on GitHub ${u.latest}` : st.textContent;   // details on hover
}
$('updNow').onclick = e => { e.preventDefault(); checkUpdate(true); };
// Retry / Run again: the background refuses it while an update is required.
async function retry(key) {
  const r = await send({ type: 'retry', key });
  if (r && r.update) { alert(r.error); checkUpdate(false); }
}

// ───────── ① Target sheet ─────────
async function renderTargets(selectId) {
  const { targets, active } = await state();
  const sel = $('targetSel');
  sel.textContent = '';
  targets.forEach(t => {
    const o = document.createElement('option');
    o.value = t.id; o.textContent = t.name + (t.check ? (t.check.ok ? '  ·  Ready' : '  ·  Needs setup') : '');
    sel.appendChild(o);
  });
  const nw = document.createElement('option'); nw.value = ''; nw.textContent = 'New target sheet…'; sel.appendChild(nw);
  editingId = selectId !== undefined ? selectId : (editingId && targets.some(t => t.id === editingId) ? editingId : active);
  sel.value = editingId || '';
  fillForm(targets.find(t => t.id === editingId));
  const a = targets.find(t => t.id === active);
  $('s1').className = a && a.check && a.check.ok ? 'done' : '';
  renderTargetLine();
}

async function renderTargetLine() {
  const { targets, active } = await state();
  const a = targets.find(t => t.id === active);
  $('tgtName').textContent = a ? a.name : 'no sheet yet (choose one in step 1)';
  const ready = a && a.check && a.check.ok;
  $('tgtState').className = a ? 'pill ' + (ready ? 'ok' : 'warn') : '';
  $('tgtState').textContent = a ? (ready ? 'Ready' : 'Not ready') : '';
  $('tgtState').title = a ? (ready ? 'Ready' : 'Not ready: check it in the Sheet tab') : '';
  updatePreview();
}

// A ready sheet shows as a compact card; New, Edit, a sheet that isn't ready, or unsaved typing show the form.
let editing = false;
function fillForm(t) {
  const d = draft.form && draft.form.id === (t ? t.id : '') ? draft.form : null;   // unsaved typing wins
  $('tName').value = d ? d.name : t ? t.name : '';
  $('tSheet').value = d ? d.sheetUrl : t ? t.sheetUrl : '';
  $('tApp').value = d ? d.appUrl : t ? t.appUrl : '';
  const ready = !!(t && t.check && t.check.ok);
  const form = !ready || editing || !!d;
  $('tForm').hidden = !form;
  $('tCard').hidden = form;
  $('tNext').hidden = form;
  $('cancelT').hidden = !(ready && form);   // back to the card without saving
  $('delT').hidden = !t;
  if (ready) {
    $('tcName').textContent = t.name;
    $('tcSheet').href = t.sheetUrl || '#';
    $('tcMsg').textContent = t.check.msg;
    $('tcVer').textContent = t.check.version ? 'v' + t.check.version : '–';
  }
  showCheck(t && t.check);
}

function showCheck(c, waiting) {
  const box = $('checkBox');
  if (waiting) { box.hidden = false; box.className = 'check wait'; box.textContent = 'Checking whether KM Tools is set up in this sheet…'; return; }
  if (!c || c.ok) { box.hidden = true; return; }   // ready is shown by the card, so only problems get a box
  box.hidden = false;
  box.className = 'check ' + (c.ok ? 'ok' : 'bad');
  box.textContent = c.msg;
}
const showGuide = on => { $('guide').hidden = !on; $('tMain').hidden = on; };
$('guideT').onclick = () => showGuide(true);
$('guideBack').onclick = () => showGuide(false);
$('editT').onclick = async () => { editing = true; const { targets } = await state(); fillForm(targets.find(t => t.id === editingId)); $('tName').focus(); };
$('cancelT').onclick = async () => { editing = false; draft.form = null; saveDraft(); const { targets } = await state(); fillForm(targets.find(t => t.id === editingId)); };

async function runCheck() {
  showCheck(null, true);
  const c = await send({ type: 'checkTarget', id: editingId });
  await renderTargets(editingId);
  showCheck(c);
}

$('targetSel').onchange = async e => {
  editingId = e.target.value; editing = false;
  const { targets } = await state();
  const t = targets.find(x => x.id === editingId);
  fillForm(t);
  if (t) await send({ type: 'saveTarget', makeActive: true, target: t }).then(() => renderTargets(editingId));
};
$('newTarget').onclick = () => { editingId = ''; editing = false; showGuide(false); $('targetSel').value = ''; fillForm(null); $('tName').focus(); };
$('saveT').onclick = async () => {
  const r = await send({ type: 'saveTarget', makeActive: true,
    target: { id: editingId, name: $('tName').value, sheetUrl: $('tSheet').value, appUrl: $('tApp').value } });
  if (!r.ok) { showCheck({ ok: false, msg: r.error }); return; }
  draft.form = null; saveDraft();
  editing = false;
  editingId = r.target.id;
  await renderTargets(editingId);
  await runCheck();
};
['tName', 'tSheet', 'tApp'].forEach(id => {
  $(id).oninput = () => {
    draft.form = { id: editingId, name: $('tName').value, sheetUrl: $('tSheet').value, appUrl: $('tApp').value };
    saveDraft();
  };
});
$('testT').onclick = () => {
  const u = $('tApp').value.trim();
  if (u) window.open(u, '_blank');
};
$('checkT').onclick = () => (editingId ? runCheck() : $('saveT').onclick());
$('delT').onclick = async () => {
  if (!editingId || !confirm('Remove this target from the extension? (The sheet itself is not touched.)')) return;
  const r = await send({ type: 'deleteTarget', id: editingId });
  if (!r.ok) return showCheck({ ok: false, msg: r.error });
  editingId = '';
  renderTargets();
};
$('copyGs').onclick = async () => {
  const code = await (await fetch(chrome.runtime.getURL('km_tools.gs'))).text();
  await navigator.clipboard.writeText(code);
  $('copyMsg').textContent = 'KM Tools script copied. Paste it into Apps Script.';
};

// ───────── ② Tickets ─────────
function updatePreview() {
  const { keys, bad } = parseTickets($('input').value);
  const p = $('preview');
  p.textContent = '';
  // Found tickets as key chips; anything that isn't a ticket is listed as skipped.
  if (keys.length) {
    p.appendChild(el('span', 'count', `${keys.length} ticket${keys.length > 1 ? 's' : ''}`));
    keys.slice(0, 12).forEach(k => p.appendChild(el('span', 'key-chip', k)));
    if (keys.length > 12) p.appendChild(el('span', 'muted', `+${keys.length - 12} more`));
  }
  if (bad.length) p.appendChild(el('div', 'skip', `Skipped, not a ticket: ${bad.map(b => b.length > 40 ? b.slice(0, 40) + '…' : b).join(' · ')}`));
  if (!keys.length && !bad.length) p.appendChild(el('span', 'muted', 'Tickets you paste will appear here.'));
  $('run').disabled = !keys.length;
  $('run').textContent = keys.length ? `Run ${keys.length} ticket${keys.length > 1 ? 's' : ''}` : 'Run';
}
$('input').oninput = () => { draft.ticketText = $('input').value; saveDraft(); updatePreview(); };
$('run').onclick = async () => {
  $('addmsg').textContent = '';
  const r = await send({ type: 'add', text: $('input').value });
  if (!r.ok) { $('addmsg').textContent = r.error; return; }
  $('input').value = '';
  draft.ticketText = ''; saveDraft();
  updatePreview();
  show('results');
};

// ───────── ③ Run & results ─────────
$('clear').onclick = () => send({ type: 'clear' });
chrome.storage.onChanged.addListener(ch => { if (ch.tickets) render(); if (ch.targets || ch.active) renderTargets(); });

async function render() {
  const { tickets } = await state();
  const n = s => tickets.filter(t => s.includes(t.status)).length;
  const run = n(ACTIVE), done = n(['done']), ask = n(['needs_decision']), err = n(['error']);
  $('s3').textContent = run ? String(run) : ask || err ? '!' : '';
  $('s3').className = run ? 'badge' : ask || err ? 'badge alert' : done ? 'done' : '';
  // Status counts with colored dots; an empty state when there is nothing yet.
  const sum = $('summary');
  sum.textContent = '';
  sum.className = 'summary' + (tickets.length ? '' : ' empty');
  if (!tickets.length) {
    sum.append(el('b', '', 'No tickets yet'), el('span', '', 'Paste Jira links in the Tickets tab to start.'));
  } else {
    const cancelled = n(['cancelled']);
    [['run', run, 'running'], ['warn', ask, ask > 1 ? 'need a decision' : 'needs a decision'], ['err', err, 'failed'], ['done', done, 'done'], ['off', cancelled, 'cancelled']]
      .filter(([, k]) => k).forEach(([cls, k, word]) => { const s = el('span', 'stat s-' + cls); s.append(el('b', '', String(k)), ' ' + word); sum.appendChild(s); });
    if (run) sum.appendChild(el('span', 'hint-text', 'Safe to close the popup. Work continues in the background.'));
  }
  if (run || ask) {
    const all = el('button', 'cancel-all', 'Cancel all');
    all.title = 'Stop every waiting or running ticket';
    all.onclick = () => { if (confirm('Cancel all waiting and running tickets?')) send({ type: 'cancelAll' }); };
    sum.appendChild(all);
  }
  const list = $('list');
  list.textContent = '';
  tickets.slice().reverse().forEach(t => list.appendChild(card(t)));
}

function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

function card(t) {
  const c = el('div', 'card c-' + CHIP[t.status]);
  const top = el('div', 'top');
  top.appendChild(el('span', 'key', t.key));
  const chip = el('span', 'chip ' + CHIP[t.status], LABEL[t.status] || t.status);
  if (CHIP[t.status] === 'run') chip.prepend(el('span', 'spin'));
  top.appendChild(chip);
  if (['queued', 'reading', 'checking', 'building', 'decided', 'needs_decision'].includes(t.status)) {
    const cx = el('button', 'cancel', 'Cancel'); cx.title = 'Stop this ticket';
    cx.onclick = () => { cx.disabled = true; cx.textContent = 'Stopping…'; send({ type: 'cancel', key: t.key }); };
    top.appendChild(cx);
  } else if (t.status !== 'cancelling') {
    const x = el('button', 'x', '×'); x.title = 'Remove from list'; x.onclick = () => send({ type: 'remove', key: t.key });
    top.appendChild(x);
  }
  c.appendChild(top);
  if (t.summary) c.appendChild(el('div', 'sum', t.summary));
  if (t.targetName) c.appendChild(el('div', 'tgt', t.targetName));

  if (CHIP[t.status] === 'run' && t.status !== 'cancelling' && t.progress && t.progress.text) {
    const p = t.progress, box = el('div', 'prog');
    const line = el('div', 'prog-line');
    line.appendChild(el('span', 'prog-text', p.text));
    if (p.n) line.appendChild(el('span', 'prog-count', `${Math.min(p.i, p.n)} of ${p.n}`));
    box.appendChild(line);
    if (p.n) {
      const bar = el('div', 'prog-bar'), fill = el('div', 'prog-fill');
      fill.style.width = Math.round(100 * Math.min(p.i, p.n) / p.n) + '%';
      bar.appendChild(fill); box.appendChild(bar);
    }
    c.appendChild(box);
  }
  if (t.status === 'cancelling') c.appendChild(el('div', 'note-line', 'Asking KM Tools to stop and remove the unfinished tab…'));
  if (t.note) c.appendChild(el('div', 'note-line', t.note));
  if (t.status === 'cancelled') {
    const b = el('button', 'ghost small', 'Run again'); b.onclick = () => retry(t.key);
    c.appendChild(b);
  }
  if (t.status === 'error') {
    c.appendChild(el('div', 'err', t.error));
    const b = el('button', 'ghost small', 'Retry'); b.onclick = () => retry(t.key);
    c.appendChild(b);
  }

  if (t.status === 'needs_decision' && t.questions) {
    const form = el('div');
    t.questions.forEach(q => {
      const box = el('div', 'q', q.text);
      const opts = el('div', 'opts');
      q.options.forEach((o, i) => {
        const lab = el('label');
        lab.style.fontWeight = '400';
        const r = document.createElement('input');
        r.type = 'radio'; r.name = t.key + q.id; r.value = o.value; r.style.width = 'auto'; if (i === 0) r.checked = true;
        lab.appendChild(r); lab.append(' ' + o.label);
        opts.appendChild(lab);
      });
      box.appendChild(opts);
      form.appendChild(box);
    });
    const go = el('button', '', 'Continue');
    go.style.marginTop = '6px';
    go.onclick = () => {
      const decisions = {};
      t.questions.forEach(q => { const s = form.querySelector(`input[name="${CSS.escape(t.key + q.id)}"]:checked`); decisions[q.id] = s ? s.value : 'skip'; });
      send({ type: 'decide', key: t.key, decisions });
    };
    form.appendChild(go);
    c.appendChild(form);
  }

  if (t.status === 'done' && t.report) {
    const a = el('a', '', `Open ${t.report.tab}`); a.href = t.report.url; a.target = '_blank';
    c.appendChild(a);
    const rows = (t.report.sections || []);
    if (rows.length) {
      const box = el('div', 'secs');
      rows.forEach(s => {
        const r = el('div', 'sec');
        const head = el('div', 'sec-head');
        const kind = s.color === 'yellow' ? 'yellow' : s.result === 'skipped' ? 'skip' : 'ok';
        const dot = el('span', 'dot ' + kind);
        dot.title = { ok: 'Matched the ticket – copied as linked', yellow: 'Fixed / special case – check the note', skip: 'Skipped' }[kind];
        head.appendChild(dot);
        head.appendChild(el('span', 'sec-label', s.label));
        head.appendChild(el('span', 'sec-rows', s.rows ? 'rows ' + s.rows.replace(/^(\d+)–\1$/, '$1') : (s.result || '')));
        r.appendChild(head);
        if (s.note) r.appendChild(el('div', 'sec-note', s.note));
        box.appendChild(r);
      });
      c.appendChild(box);
    }
  }
  return c;
}

init();
