/**
 * KM Tools v3.3 (2026-12-15): works in any sheet; checks the extension's target sheet ID; no tokens
 *   2.9: text like "11-15" stays text (no more date serials); Design Doc rows also copy their
 *        Ancillary/Chase reward table, and a Design Doc link on the wrong event row is fixed by event name.
 *   3.0: title rows with no issue are pastel green (were gray); yellow still marks issues.
 *   3.1: chase-reward tables copy formulas that use cells outside the table (other tabs, $E$6…) as their values.
 *   3.2: a field with several IDs is written in one cell, one ID per line, and the row is made taller to fit.
 *   3.3: numbers in cells with a blank format (e.g. Plain-text cells holding a number) show again instead of looking empty.
 * 1) Builds ticket tabs from the hidden "_jobs" tab (used by Claude).
 * 2) Web app API for the "KM Ticket Copier" Chrome extension: checks ticket links
 *    (flag + ID, finds the right rows when a link is off) and builds the tab.
 * Source spreadsheets are only READ. Every write goes through guard_(), which blocks
 * any write outside THIS spreadsheet.
 */
const VERSION = '3.3';
const JOBS = '_jobs';
const GREEN = '#d9ead3';   // title rows with no issue (pastel green); 'gray' in jobs still means this
const YELLOW = '#fff2b3';
const HEAD = ['Ticket', 'Tab', 'Seq', 'Type', 'Title', 'Color', 'Note', 'SrcFile', 'SrcGid',
              'HeaderRow', 'StartRow', 'EndRow', 'Data', 'Status'];
let TARGET_ = null;
let CANCEL_KEY_ = '';   // requestId of the running web request; the extension can ask to stop it

// ───────────────────────── Menu ─────────────────────────
function onOpen() {
  target_();
  SpreadsheetApp.getUi().createMenu('KM Tools')
    .addItem('Run copy jobs now', 'runJobs')
    .addItem('Turn on auto-run (every minute)', 'enableAuto')
    .addItem('Turn off auto-run', 'disableAuto')
    .addToUi();
}

function enableAuto() {
  disableAuto();
  ScriptApp.newTrigger('runJobs').timeBased().everyMinutes(1).create();
  jobsSheet_(target_());
  target_().toast('Auto-run is on: new jobs run within about 1 minute.');
}
function disableAuto() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'runJobs')
    .forEach(t => ScriptApp.deleteTrigger(t));
}

// ───────────────────────── Target + write lock ─────────────────────────
function target_() {
  if (TARGET_) return TARGET_;
  const props = PropertiesService.getScriptProperties();
  let ss = null;
  try { ss = SpreadsheetApp.getActiveSpreadsheet(); } catch (e) {}
  if (ss) {
    if (props.getProperty('TARGET_ID') !== ss.getId()) props.setProperty('TARGET_ID', ss.getId());
  } else {
    const id = props.getProperty('TARGET_ID');
    if (!id) throw new Error('Open the data sheet once and click any KM Tools menu item first.');
    ss = SpreadsheetApp.openById(id);
  }
  TARGET_ = ss;
  return ss;
}
// HARD LOCK: every write goes through here.
function guard_(sheet) {
  if (sheet.getParent().getId() !== target_().getId()) {
    throw new Error('BLOCKED: tried to write outside the data sheet');
  }
  return sheet;
}

// ───────────────────────── Job runner (_jobs tab) ─────────────────────────
function runJobs() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;
  try {
    const ss = target_();
    const js = jobsSheet_(ss);
    const n = js.getLastRow() - 1;
    if (n < 1) return;
    const rows = js.getRange(2, 1, n, HEAD.length).getValues();
    const pending = {}, order = [];
    rows.forEach((r, i) => {
      if (r[13] || !r[1]) return;
      if (!pending[r[1]]) { pending[r[1]] = []; order.push(r[1]); }
      pending[r[1]].push({ r: r, i: i });
    });
    const cache = {};
    order.slice().reverse().forEach(tab => {
      const jobs = pending[tab].sort((a, b) => a.r[2] - b.r[2]);
      let status;
      try {
        const sh = buildTab_(tab, jobs.map(j => j.r), cache);
        status = 'done ' + sh.getName() + ' gid=' + sh.getSheetId() + ' ' + new Date().toISOString();
      } catch (e) { status = 'ERROR ' + e.message; }
      guard_(js);
      jobs.forEach(j => js.getRange(j.i + 2, 14).setValue(status));
      SpreadsheetApp.flush();
    });
  } finally { lock.releaseLock(); }
}

function buildTab_(base, jobRows, cache) {
  const ss = target_();
  checkCancel_();
  const sh = guard_(ss.insertSheet(freeName_(ss, base), 0));
  let row = 1;
  try {
    const real = jobRows.filter(r => r[3] !== 'blank').length;
    let k = 0;
    jobRows.forEach(r => {
      checkCancel_();
      if (r[3] !== 'blank') {
        let label = '';
        try { label = (JSON.parse(r[4] || '[]')[0]) || ''; } catch (_) {}
        progress_((r[3] === 'copy' ? 'Copying ' : 'Writing ') + (label || 'section'), ++k, real);
      }
      row = doJob_(sh, r, row, cache);
    });
  } catch (e) {
    // Stopped half-way: remove only the tab this request just created, so no partial tab is left.
    if (e.message === 'CANCELLED') { try { ss.deleteSheet(guard_(sh)); } catch (_) {} }
    throw e;
  }
  return sh;
}

// ───────────────────────── Cancel ─────────────────────────
// Progress note the extension polls while a request runs: { text, i, n }.
function progress_(text, i, n) {
  if (!CANCEL_KEY_) return;
  try { CacheService.getScriptCache().put('prog_' + CANCEL_KEY_, JSON.stringify({ text: text, i: i, n: n, at: Date.now() }), 900); } catch (_) {}
}
function checkCancel_() {
  if (CANCEL_KEY_ && CacheService.getScriptCache().get('cancel_' + CANCEL_KEY_)) throw new Error('CANCELLED');
}

function doJob_(sh, r, row, cache) {
  guard_(sh);
  const type = r[3], color = r[5], note = r[6];
  const file = r[7], gid = r[8], hRow = Number(r[9]), sRow = Number(r[10]), eRow = Number(r[11]);
  if (type === 'blank') return row + 1;
  let title = r[4] ? JSON.parse(r[4]) : [];
  // A field with several IDs (e.g. 24 Objective IDs) goes into ONE cell, one ID per line, instead of
  // spreading across 24 columns. The row is made tall enough to show every line.
  const lines = title.length > 2 ? title.length - 1 : 1;
  if (title.length > 2) title = [title[0], title.slice(1).join('\n')];
  const titleRow = row, titleLen = title.length + (note ? 1 : 0);
  if (title.length) {
    const cells = note ? title.concat([note]) : title;
    ensureCols_(sh, Math.max(27, cells.length));
    sh.getRange(row, 1, 1, cells.length).setValues([cells.map(textSafe_)]);
    const t = sh.getRange(row, 1, 1, Math.max(27, cells.length));
    if (color) t.setBackground(color === 'yellow' ? YELLOW : GREEN);
    t.setFontWeight('bold');
    if (note) sh.getRange(row, cells.length).setFontStyle('italic');
    if (lines > 1) {
      t.setVerticalAlignment('top');
      sh.getRange(row, 2).setWrapStrategy(SpreadsheetApp.WrapStrategy.OVERFLOW);   // line breaks only; IDs stay whole
      sh.setRowHeight(row, 21 + (lines - 1) * 17);
    }
    row++;
  }
  if (type === 'copy') {
    const src = srcSheet_(file, gid, cache);
    // Optional column span (r[14], r[15]: first/last column, 1-based) copies only a linked table, e.g. A86:H99.
    // Without it the whole rows are copied, as before.
    const c1 = Number(r[14]) || 1;
    const cols = Number(r[15]) ? Number(r[15]) - c1 + 1 : src.getLastColumn();
    const n = eRow - sRow + 1;
    ensureCols_(sh, cols);
    ensureRows_(sh, row + n + 1);
    const start = row;
    if (hRow > 0) {   // 0 = the tab has no title row; the copied range starts with its own header
      copyBlock_(src.getRange(hRow, c1, 1, cols), sh.getRange(row, 1, 1, cols));
      sh.getRange(row, 1, 1, cols).setFontWeight('bold');
      row++;
    }
    // r[16] = 'local': a chase-reward table. Formulas that use cells outside the table (another tab such as
    // Fund!B123, another file, or cells above/beside it such as $E$6) would show #REF! or wrong numbers in
    // the data sheet, so they are copied as the value they display. Formulas inside the table stay live.
    const conv = copyBlock_(src.getRange(sRow, c1, n, cols), sh.getRange(row, 1, n, cols), r[16] === 'local');
    if (conv && titleLen) {
      sh.getRange(titleRow, titleLen + 1).setValue('ℹ️ ' + conv + ' formula' + (conv > 1 ? 's' : '') +
        ' used cells outside this table → copied as the value shown').setFontStyle('italic');
    }
    row += n;
    sh.getRange(start, 1, row - start).shiftRowGroupDepth(1);
  } else if (type === 'table') {
    const data = JSON.parse(r[12]);
    const w = Math.max.apply(null, data.map(d => d.length));
    const arr = data.map(d => { const a = d.map(textSafe_); while (a.length < w) a.push(''); return a; });
    ensureCols_(sh, w);
    ensureRows_(sh, row + arr.length + 1);
    sh.getRange(row, 1, arr.length, w).setValues(arr);
    sh.getRange(row, 1, 1, w).setFontWeight('bold');
    sh.getRange(row, 1, arr.length).shiftRowGroupDepth(1);
    row += arr.length;
  }
  return row;
}

// Exact copy like a manual paste: values, formulas (R1C1 so relative refs shift), formatting.
// Number formats are set BEFORE the values. Setting them afterwards made Sheets re-read text such as
// a Level Range "11-15" as a date (stored as 46341, shown blank). Text that Sheets could misread as a
// date or number gets the Plain-text format, so it is stored exactly as in the source.
// localOnly (chase tables): formulas reaching outside the copied block are written as their current value.
// Returns how many formulas were turned into values.
function copyBlock_(src, dst, localOnly) {
  guard_(dst.getSheet());
  const vals = src.getValues();
  let f = src.getFormulasR1C1(), conv = 0;
  if (localOnly) {
    const fa = src.getFormulas(), r1 = src.getRow(), c1 = src.getColumn();
    const r2 = r1 + vals.length - 1, c2 = c1 + (vals[0] || []).length - 1;
    f = f.map((row, i) => row.map((x, j) => (x && reachesOutside_(fa[i][j], r1, c1, r2, c2)) ? (conv++, '') : x));
  }
  // A blank format (e.g. a Plain-text cell with no pattern holding a number) would show the copied value as empty: use Automatic.
  const fmts = src.getNumberFormats().map((row, i) => row.map((fm, j) => (!f[i][j] && misreadable_(vals[i][j])) ? '@' : (fm || 'General')));
  dst.setNumberFormats(fmts);
  dst.setValues(vals.map((row, i) => row.map((v, j) => (f[i][j] ? '' : fmts[i][j] === '@' ? v : textSafe_(v)))));
  const byFormula = {};
  const r0 = dst.getRow(), c0 = dst.getColumn();
  f.forEach((row, i) => row.forEach((x, j) => {
    if (x) (byFormula[x] = byFormula[x] || []).push(a1_(r0 + i, c0 + j));
  }));
  const sh = dst.getSheet();
  Object.keys(byFormula).forEach(x => sh.getRangeList(byFormula[x]).setFormulaR1C1(x));
  dst.setBackgrounds(src.getBackgrounds());
  dst.setFontColors(src.getFontColors());
  dst.setFontWeights(src.getFontWeights());
  dst.setFontStyles(src.getFontStyles());
  dst.setHorizontalAlignments(src.getHorizontalAlignments());
  dst.setWrapStrategies(src.getWrapStrategies());
  return conv;
}

// ───────────────────────── Web app API (Chrome extension) ─────────────────────────
function info_() { const t = target_(); return { ok: true, app: 'KM Tools', version: VERSION, sheet: t.getName(), sheetId: t.getId() }; }
function doGet() { return json_(info_()); }

function doPost(e) {
  let out;
  try {
    const req = JSON.parse(e.postData.contents);
    // Safety: refuse if the extension thinks it is talking to a different sheet.
    if (req.sheetId && req.sheetId !== target_().getId()) {
      throw new Error('Wrong sheet: this KM Tools belongs to "' + target_().getName() + '", not the target in the extension');
    }
    const cache = CacheService.getScriptCache();
    // Cancel is answered at once (no lock), so it works while a copy is running.
    if (req.action === 'progress') {
      const p = req.progressId && cache.get('prog_' + req.progressId);
      return json_(p ? JSON.parse(p) : { text: '' });
    }
    if (req.action === 'cancel') {
      if (req.cancelId) cache.put('cancel_' + req.cancelId, '1', 1800);
      return json_({ status: 'cancel_requested' });
    }
    if (req.requestId) {
      const hit = cache.get('req_' + req.requestId);
      if (hit) return json_(JSON.parse(hit));
    }
    const lock = LockService.getScriptLock();
    if (!lock.tryLock(300000)) throw new Error('Busy, try again');
    try {
      CANCEL_KEY_ = req.requestId || '';
      checkCancel_();
      if (req.action === 'process') out = process_(req.ticket);
      else if (req.action === 'build') out = build_(req.plan, req.decisions || {});
      else if (req.action === 'ping') out = info_();
      else throw new Error('Unknown action ' + req.action);
    } finally { lock.releaseLock(); }
    if (req.requestId) { const s = JSON.stringify(out); if (s.length < 95000) cache.put('req_' + req.requestId, s, 1800); }
  } catch (err) {
    out = err.message === 'CANCELLED' ? { status: 'cancelled' } : { status: 'error', error: String(err.message || err) };
  }
  return json_(out);
}
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

function process_(ticket) {
  const plan = planTicket_(ticket);
  const questions = plan.sections.filter(s => s.ask).map(s => s.ask);
  if (questions.length) return { status: 'needs_decision', key: plan.key, plan: plan, questions: questions };
  return build_(plan, {});
}

function build_(plan, decisions) {
  const jobs = [];
  let seq = 0, prevCopy = false;
  const add = (type, title, color, note, src, data) => {
    jobs.push([plan.key, plan.key, ++seq, type, title ? JSON.stringify(title) : '', color || '', note || '',
      src ? src.file : '', src ? src.gid : '', src ? src.header : '', src ? src.start : '', src ? src.end : '',
      data ? JSON.stringify(data) : '', '', src && src.c1 ? src.c1 : '', src && src.c2 ? src.c2 : '', src && src.local ? 'local' : '']);
  };
  // Chase-reward tables linked from a Design Doc row: copied right after it, only the linked range.
  const addChase = list => (list || []).forEach(c => {
    if (c.noAccess) {
      add('title', [c.label, c.url], 'yellow', '⚠️ No access to this spreadsheet → link only, not copied');
      report.push({ label: c.label, result: 'text', color: 'yellow', note: 'No access to the linked spreadsheet' });
      return;
    }
    add('blank');
    add('copy', [c.label, c.where], 'gray', c.note || '', Object.assign({ local: true }, c.src));
    report.push({ label: c.label, result: 'copied', rows: c.src.start + '–' + c.src.end, color: 'gray', note: c.note || '' });
  });
  const report = [];
  plan.sections.forEach(s => {
    let kind = s.kind, color = s.color, note = s.note, src = s.src, chase = s.chase;
    if (s.ask) {
      const d = decisions[s.id] || 'skip';
      chase = d === 'fix' ? s.chaseFix : d === 'linked' ? s.chaseLinked : null;
      // Keep the reason in every note, like the automatic warnings: "<what was wrong> → <what was done>".
      const linkedRows = src.start + '–' + src.end;
      const what = String(s.reason || 'link not confirmed').replace(/^rows hold /, '');
      const flagPart = s.reason && /flag /.test(s.reason) && s.ticketFlag ? ', ticket flag ' + s.ticketFlag : '';
      if (d === 'skip') {
        report.push({ label: s.label, result: 'skipped', color: '', rows: linkedRows,
          note: 'Skipped by you (' + linkedRows + ' = ' + what + flagPart + ')' });
        return;
      }
      color = 'yellow';
      if (d === 'fix' && s.fix) {
        src = Object.assign({}, src, { start: s.fix.start, end: s.fix.end });
        note = '⚠️ Link was off (' + linkedRows + ' = ' + what + flagPart + ') → you chose the fixed rows ' + s.fix.start + '–' + s.fix.end;
      } else {
        note = '⚠️ Link not confirmed (' + linkedRows + ' = ' + what + flagPart + ') → copied as linked, your choice';
      }
      kind = 'copy';
    }
    if (kind === 'copy') {
      if (jobs.length) add('blank');
      add('copy', s.title, color, note, src);
      prevCopy = true;
      report.push({ label: s.label, result: 'copied', rows: src.start + '–' + src.end, color: color, note: note });
      addChase(chase);
    } else if (kind === 'table') {
      if (jobs.length) add('blank');
      add('table', [s.label], 'gray', '', null, s.data);
      prevCopy = true;
    } else {
      if (prevCopy) { add('blank'); prevCopy = false; }
      add('title', s.title, color, note);
      if (note) report.push({ label: s.label, result: 'text', color: color, note: note });
    }
  });
  const sh = buildTab_(plan.key, jobs, {});
  return {
    status: 'done', key: plan.key, summary: plan.summary, tab: sh.getName(), gid: sh.getSheetId(),
    url: target_().getUrl() + '#gid=' + sh.getSheetId(), sections: report
  };
}

// ───────────────────────── Ticket parsing (Jira ADF) ─────────────────────────
function planTicket_(ticket) {
  const items = parseAdf_(ticket.adf);
  const flagItem = items.filter(i => i.kind === 'item' && /^flag$/i.test(i.label))[0];
  const flag = flagItem ? flagItem.ids[0] || flagItem.text.trim() : '';
  const allIds = [];
  items.forEach(i => (i.ids || []).forEach(x => allIds.push(x)));
  const ctx = { key: ticket.key, summary: ticket.summary || '', flag: flag, allIds: allIds,
                text: JSON.stringify(ticket.adf || {}), files: {}, seen: {} };
  const sections = [];
  let n = 0;
  const totalLinks = items.reduce((t, it) => t + (it.kind === 'table' ? 0 : it.links.map(parseLink_).filter(Boolean).length), 0);
  let linkNo = 0;
  progress_('Reading the ticket fields', 0, totalLinks);
  items.forEach(it => {
    if (it.kind === 'table') { sections.push({ id: 's' + (n++), kind: 'table', label: it.label, data: it.rows }); return; }
    const links = it.links.map(parseLink_).filter(Boolean);
    if (!links.length) {
      if (!it.text.trim() && !it.ids.length) return;
      sections.push({ id: 's' + (n++), kind: 'title', label: it.label, title: [it.label].concat(it.values), color: 'gray' });
      return;
    }
    links.forEach((ln, k) => {
      const label = links.length > 1 ? it.label + ' (' + (k + 1) + ')' : it.label;
      const sig = ln.file + '|' + ln.gid + '|' + ln.start + '|' + ln.end;
      if (ctx.seen[sig]) {
        sections.push({ id: 's' + (n++), kind: 'title', label: label, title: [label, 'Same rows as ' + ctx.seen[sig] + ' above'], color: 'gray' });
        return;
      }
      ctx.seen[sig] = label;
      checkCancel_();
      progress_('Checking ' + label, ++linkNo, totalLinks);
      sections.push(checkLink_(Object.assign({ id: 's' + (n++), label: label, values: it.values, ids: it.ids, url: ln.url }, { ln: ln }), ctx));
    });
  });
  return { key: ticket.key, summary: ticket.summary, flag: flag, sections: sections };
}

function parseAdf_(adf) {
  const items = [];
  let lastPara = '';
  ((adf && adf.content) || []).forEach(node => {
    if (node.type === 'table') { tableItems_(node, lastPara, items); lastPara = ''; }
    else if (node.type === 'paragraph' || node.type === 'heading') {
      const t = adfText_(node).replace(/\s+/g, ' ').trim();
      if (t) lastPara = t;
    }
  });
  return items;
}

function tableItems_(table, lastPara, items) {
  let block = null, pendingTitle = '', pendingLinkLabel = '';
  const SKIP = /notes|areas of concern|other information/i;
  (table.content || []).forEach(rowNode => {
    const cells = (rowNode.content || []).map(c => ({ text: adfText_(c).trim(), links: adfLinks_(c) }));
    const filled = cells.filter(c => c.text || c.links.length);
    if (!filled.length) return;
    if (cells.length === 1 || filled.length === 1 && cells.length > 2 && !filled[0].links.length && filled[0] === cells[0]) {
      const c = filled[0];
      if (c.links.length) { items.push(mkItem_(pendingLinkLabel || pendingTitle || 'Link', c)); pendingLinkLabel = ''; pendingTitle = ''; return; }
      if (SKIP.test(c.text)) { block = null; return; }
      pendingTitle = c.text; pendingLinkLabel = c.text; block = null; return;
    }
    if (cells.length === 2) {
      block = null;
      const label = cells[0].text;
      if (!label || SKIP.test(label)) return;
      items.push(mkItem_(label, cells[1]));
      return;
    }
    // 3+ columns: part of a small table (Calendar, Scoring, County Config…)
    if (!block) {
      block = { kind: 'table', label: pendingTitle || lastPara || 'Table', rows: [] };
      items.push(block);
      pendingTitle = '';
    }
    block.rows.push(cells.map(c => c.text));
  });
  // drop tables whose data cells are all empty (e.g. unused County Config)
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (it.kind === 'table' && !it.rows.some((r, ri) => r.slice(1).some(v => v) && ri > 0)) {
      if (!(it.rows.length === 1 && it.rows[0].some(v => v))) items.splice(i, 1);
    }
  }
}

function mkItem_(label, cell) {
  const textNoUrl = cell.text.replace(/https?:\/\/\S+/g, ' ');
  const ids = (textNoUrl.match(/\b[a-z][a-z0-9_\-]*(?:\.[a-z0-9_\-]+){2,}\b/gi) || [])
    .filter(x => !/^\d/.test(x) && !/\.(com|net|org)$/i.test(x));
  const plain = textNoUrl.replace(/\s+/g, ' ').trim();
  const values = ids.length ? ids : (plain ? [plain] : []);
  const isFlag = /^flag$/i.test(label);
  return { kind: 'item', label: label, text: plain, ids: isFlag ? [plain] : ids, values: values, links: cell.links };
}

function adfText_(n) {
  if (!n) return '';
  if (n.type === 'text') return n.text || '';
  if (n.type === 'hardBreak') return '\n';
  if (n.type === 'inlineCard' || n.type === 'blockCard') return (n.attrs && n.attrs.url) || '';
  if (n.type === 'mention' || n.type === 'emoji') return (n.attrs && (n.attrs.text || n.attrs.shortName)) || '';
  const kids = (n.content || []).map(adfText_);
  return n.type === 'paragraph' ? kids.join('') : kids.join('\n');
}
function adfLinks_(n, out) {
  out = out || [];
  if (!n) return out;
  if (n.type === 'text' && n.marks) n.marks.forEach(m => { if (m.type === 'link' && m.attrs && m.attrs.href) out.push(m.attrs.href); });
  if (n.type === 'text' && n.text) (n.text.match(/https?:\/\/docs\.google\.com\/spreadsheets\/\S+/g) || []).forEach(u => out.push(u));
  if ((n.type === 'inlineCard' || n.type === 'blockCard') && n.attrs && n.attrs.url) out.push(n.attrs.url);
  (n.content || []).forEach(c => adfLinks_(c, out));
  return out.filter((u, i) => out.indexOf(u) === i);
}
function parseLink_(url) {
  const m = url.match(/spreadsheets\/d\/([\w-]+)/);
  const g = url.match(/gid=(\d+)/);
  const r = url.match(/range=([A-Z]*)(\d+)(?::([A-Z]*)(\d+))?/i);
  if (!m || !g || !r) return null;
  return { url: url, file: m[1], gid: g[1], start: Number(r[2]), end: Number(r[4] || r[2]) };
}

// ───────────────────────── Link check rules ─────────────────────────
function checkLink_(s, ctx) {
  const ln = s.ln;
  s.title = [s.label].concat(s.values.length ? s.values : []);
  let src;
  try { src = srcSheet_(ln.file, ln.gid, ctx.files); }
  catch (e) {
    return { id: s.id, kind: 'title', label: s.label, title: [s.label, ln.url], color: 'yellow',
             note: '⚠️ No access to this spreadsheet → link only, not copied' };
  }
  const header = Math.max(1, src.getFrozenRows());
  const width = src.getLastColumn();
  const heads = src.getRange(header, 1, 1, width).getValues()[0].map(v => String(v).trim());
  const flagCol = heads.findIndex(h => /^flag$/i.test(h));
  const idCol = heads.findIndex(h => /^id$/i.test(h));
  const base = { id: s.id, kind: 'copy', label: s.label, title: s.title,
                 src: { file: ln.file, gid: ln.gid, header: header, start: ln.start, end: ln.end } };
  const tabName = src.getName();
  const linked = tabName + ' rows ' + ln.start + '–' + ln.end;

  if (idCol < 0) {
    // Flag column but no ID column: the ticket flag is the check.
    if (flagCol >= 0) {
      const fl = src.getRange(ln.start, flagCol + 1, ln.end - ln.start + 1, 1).getDisplayValues()
        .map(r => String(r[0]).trim()).filter(f => f && f.toLowerCase() !== 'ignore');
      return flagCheck_(s, ctx, src, base, linked, flagCol, header, fl);
    }
    // No Flag/ID column at all (design docs, "Must match" reference tables): only the event name can be checked.
    if (flagCol < 0 && !src.getFrozenRows()) base.src.header = 0;   // no title row: the range's own first row is its header
    const vals = src.getRange(ln.start, 1, ln.end - ln.start + 1, width).getDisplayValues();
    const sum = ctx.summary.toLowerCase();
    const nameOk = vals.some(r => r.some(v => v && v.length >= 6 && sum.indexOf(String(v).toLowerCase()) >= 0));
    const isDesign = /design/i.test(s.label);
    // Chase reward: the event row's Ancillary/Chase column links to a highlighted reward table; it is copied after the row.
    const chaseOf = (a, b) => chaseFor_(src, a, b, ln.file, ln.gid, ctx);
    if (nameOk) return Object.assign(base, { color: 'yellow', chase: chaseOf(ln.start, ln.end),
      note: '⚠️ No flag/ID column, checked by event name' + (dateIn_(vals, ctx.text) ? ' + date' : '') });
    // Design Doc link on the wrong event row: find the row for this event (name, then date / flag).
    const ev = isDesign ? findEventRow_(src, ctx, header) : null;
    if (ev && ev.sure) {
      return Object.assign(base, { src: Object.assign(base.src, { start: ev.row, end: ev.row }), color: 'yellow', chase: chaseOf(ev.row, ev.row),
        note: '⚠️ Link was off (' + ln.start + '–' + ln.end + ' is not this event) → copied the event row ' + ev.row + ' (' + ev.why + ')' });
    }
    const fix = ev ? { start: ev.row, end: ev.row, flagMatched: false } : null;
    return Object.assign(base, { color: '', reason: 'no Flag/ID column to check', ticketFlag: ctx.flag, fix: fix,
      chaseLinked: chaseOf(ln.start, ln.end), chaseFix: fix ? chaseOf(fix.start, fix.end) : null,
      ask: ask_(s, linked, 'no Flag/ID column to compare with the ticket flag ' + (ctx.flag || '(none)') + ', and the event name is not in these rows' +
        (ev ? ' (row ' + ev.row + ' may be this event: ' + ev.why + ')' : ''), fix) });
  }

  const tids = s.ids.length ? s.ids : ctx.allIds;
  const cross = !s.ids.length;
  const top = Math.max(header + 1, ln.start - 1), bot = ln.end + 1;
  const col = c => c < 0 ? [] : src.getRange(top, c + 1, bot - top + 1, 1).getDisplayValues().map(r => String(r[0]).trim());
  const F = col(flagCol), I = col(idCol);
  const off = ln.start - top;
  const rowsI = I.slice(off, off + (ln.end - ln.start + 1));
  const rowsF = F.slice(off, off + (ln.end - ln.start + 1));
  const ids = rowsI.filter(Boolean), flags = rowsF.filter(f => f && f.toLowerCase() !== 'ignore');
  const idOk = ids.length > 0 && ids.every(id => tids.some(t => idMatch_(id, t, cross)));
  const exact = ids.length > 0 && ids.every(id => tids.indexOf(id) >= 0);
  const flagOk = flags.every(f => f === ctx.flag);
  const flagEmpty = flags.length === 0;

  // Field has no ID of its own (e.g. Loot Table Link): the ticket's Flag is the universal check.
  if (!s.ids.length && flagCol >= 0) return flagCheck_(s, ctx, src, base, linked, flagCol, header, flags);

  if (idOk && flagOk) {
    // Did the link cut off part of the block?
    const aboveI = off > 0 ? I[0] : '', aboveF = off > 0 ? F[0] || '' : '';
    const belowI = I[I.length - 1] || '', belowF = F[F.length - 1] || '';
    const cont = (i, f) => i && tids.some(t => idMatch_(i, t, cross)) && (flagEmpty ? !f : f === ctx.flag);
    if (cont(aboveI, aboveF) || cont(belowI, belowF)) {
      const b = findBlock_(src, idCol, flagCol, tids, ctx.flag, cross, ln.start);
      if (b) return Object.assign(base, { src: Object.assign(base.src, b), color: 'yellow',
        note: '⚠️ Link cut off part of the block (' + ln.start + '–' + ln.end + ') → copied rows ' + b.start + '–' + b.end });
    }
    return Object.assign(base, { color: 'gray' });
  }
  if (idOk && exact && !flagOk && !flagEmpty) {
    return Object.assign(base, { color: 'yellow', note: '⚠️ Flag ' + uniq_(flags).join(', ') + ' ≠ ticket (reused / shared data)' });
  }
  // Link points to the wrong place: find the block with the ticket ID + flag.
  const b = findBlock_(src, idCol, flagCol, tids, ctx.flag, cross, null);
  const found = (ids[0] || 'empty rows') + (flags[0] ? ' / ' + flags[0] : '');
  if (b && b.flagMatched) {
    return Object.assign(base, { src: Object.assign(base.src, b), color: 'yellow',
      note: '⚠️ Link was off (' + ln.start + '–' + ln.end + ' = ' + found + ') → copied fixed rows ' + b.start + '–' + b.end });
  }
  return Object.assign(base, { color: '', reason: 'rows hold ' + found, ticketFlag: ctx.flag,
    ask: ask_(s, linked, 'rows hold ' + found + ' (ticket flag ' + (ctx.flag || 'none') + ')', b) , fix: b || null });
}

// Fields with no ID of their own: the ticket flag decides.
// Copy without asking ONLY when the linked rows visibly carry the ticket flag (a cut-off block is extended).
// Otherwise ask: Copy fixed rows (the rows with the ticket flag, if found) / Copy as linked / Skip.
function flagCheck_(s, ctx, src, base, linked, flagCol, header, flags) {
  const ln = s.ln, flag = ctx.flag;
  const blocks = flag ? flagBlocks_(src, flagCol, flag, header) : [];
  const span = b => b.start + '–' + b.end;
  if (flag && flags.length && flags.every(f => f === flag)) {
    const b = blocks.filter(x => x.start <= ln.end && x.end >= ln.start)[0];
    if (b && (b.start < ln.start || b.end > ln.end)) {
      return Object.assign(base, { src: Object.assign(base.src, { start: b.start, end: b.end }), color: 'yellow',
        note: '⚠️ Link cut off part of the flag ' + flag + ' rows (' + ln.start + '–' + ln.end + ') → copied rows ' + span(b) });
    }
    return Object.assign(base, { color: 'gray' });
  }
  const found = flags.length ? 'flag ' + uniq_(flags).slice(0, 2).join(', ') : 'no flag';
  const near = blocks.slice().sort((x, y) => Math.abs(x.start - ln.start) - Math.abs(y.start - ln.start))[0] || null;
  const where = !flag ? 'the ticket has no Flag'
    : !blocks.length ? 'ticket flag ' + flag + ' was not found in this tab'
    : 'ticket flag ' + flag + ' is at rows ' + blocks.slice(0, 3).map(span).join(', ') + (blocks.length > 3 ? '…' : '');
  const fix = near ? { start: near.start, end: near.end, flagMatched: true } : null;
  return Object.assign(base, { color: '', reason: 'rows hold ' + found, ticketFlag: flag, fix: fix,
    ask: ask_(s, linked, 'rows hold ' + found + ' – ' + where, fix) });
}

// All row blocks whose Flag cell equals the ticket flag (blank / "ignore" gaps of up to 2 rows are bridged).
function flagBlocks_(sh, flagCol, flag, header) {
  const last = sh.getLastRow();
  const rows = sh.getRange(1, flagCol + 1, last, 1).createTextFinder(flag).matchCase(true).matchEntireCell(true).findAll()
    .map(r => r.getRow()).filter(r => r > header).sort((a, b) => a - b);
  const blocks = [];
  rows.forEach(r => {
    const cur = blocks[blocks.length - 1];
    if (cur && r - cur.end <= 3) {
      const gap = r - cur.end - 1;
      const ok = !gap || sh.getRange(cur.end + 1, flagCol + 1, gap, 1).getDisplayValues()
        .every(v => !String(v[0]).trim() || /^ignore$/i.test(String(v[0]).trim()));
      if (ok) { cur.end = r; return; }
    }
    blocks.push({ start: r, end: r });
  });
  return blocks;
}

function ask_(s, linked, why, fix) {
  const lines = ['🔗 ' + s.label, '', 'ID: ' + (s.ids[0] || '—'), 'Linked: ' + linked, '', '❌ ' + why];
  if (fix) lines.push('Possible fix: rows ' + fix.start + '–' + fix.end + (fix.flagMatched ? '' : ' (flag not confirmed)'));
  const options = [];
  if (fix) options.push({ value: 'fix', label: 'Copy fixed rows ' + fix.start + '–' + fix.end });
  options.push({ value: 'linked', label: 'Copy as linked' });
  options.push({ value: 'skip', label: 'Skip' });
  return { id: s.id, label: s.label, text: lines.join('\n'), options: options };
}

// ID rules: exact, or same family (drop up to 2 trailing segments, keep >= 4).
// cross=true compares without the type prefix (lt./lb./list./q./sw. …).
function idMatch_(id, tid, cross) {
  if (id === tid) return true;
  const fam = (a, b) => {
    const segs = b.split('.');
    for (let k = 1; k <= 2; k++) {
      if (segs.length - k < 4) break;
      // Dropping a bare number (e.g. the ".4" in daily.4) needs a longer stem, so daily.40 ≠ daily.4
      if (segs.slice(-k).some(x => /^\d+$/.test(x)) && segs.length - k < 5) continue;
      const stem = segs.slice(0, -k).join('.');
      if (a === stem || a.indexOf(stem + '.') === 0) return true;
    }
    return a.indexOf(b + '.') === 0;
  };
  if (fam(id, tid)) return true;
  if (cross) {
    const strip = x => x.split('.').slice(1).join('.');
    const a = strip(id), b = strip(tid);
    return a && b && (a === b || fam(a, b) || a.indexOf(b + '.') === 0 || b.indexOf(a + '.') === 0);
  }
  return false;
}

// Finds the block for the ticket. Prefers a hit whose flag = ticket flag, then
// expands while the flag stays the same (or, with no flags, while the ID family matches).
function findBlock_(sh, idCol, flagCol, tids, flag, cross, nearRow) {
  const last = sh.getLastRow();
  let hits = [];
  if (nearRow) hits = [nearRow];
  else {
    tids.forEach(t => {
      sh.getRange(1, idCol + 1, last, 1).createTextFinder(t).matchEntireCell(true).findAll()
        .forEach(r => hits.push(r.getRow()));
    });
    if (!hits.length && cross) return null;
  }
  if (!hits.length) return null;
  const flagAt = r => flagCol < 0 ? '' : String(sh.getRange(r, flagCol + 1).getDisplayValue()).trim();
  hits.sort((a, b) => a - b);
  let hit = hits.filter(r => flag && flagAt(r) === flag)[0];
  const flagMatched = !!hit;
  if (!hit) hit = hits[0];
  const W = 3000, top = Math.max(1, hit - W), bot = Math.min(last, hit + W);
  const ids = sh.getRange(top, idCol + 1, bot - top + 1, 1).getDisplayValues().map(r => String(r[0]).trim());
  const fl = flagCol < 0 ? ids.map(() => '') : sh.getRange(top, flagCol + 1, bot - top + 1, 1).getDisplayValues().map(r => String(r[0]).trim());
  const useFlag = flagMatched && flag;
  const inBlock = i => useFlag ? fl[i] === flag : (ids[i] && tids.some(t => idMatch_(ids[i], t, cross)));
  let s = hit - top, e = hit - top;
  const grow = (i, step) => {
    let gap = 0, keep = i;
    for (let j = i + step; j >= 0 && j < ids.length; j += step) {
      if (inBlock(j)) { keep = j; gap = 0; }
      else if (!ids[j] && !fl[j] && gap < 2) gap++;
      else break;
    }
    return keep;
  };
  s = grow(s, -1); e = grow(e, 1);
  return { start: top + s, end: top + e, flagMatched: flagMatched };
}

// ───────────────────────── Design Doc: event row + chase reward ─────────────────────────
// The row whose event name (first line of a cell, 6+ chars) appears in the ticket summary.
// Longest name wins; ties are broken by the ticket's date and flag. sure = exactly one best row.
function findEventRow_(sh, ctx, header) {
  const last = Math.min(sh.getLastRow(), 5000), w = sh.getLastColumn();
  if (last <= header) return null;
  const vals = sh.getRange(header + 1, 1, last - header, w).getDisplayValues();
  const sum = ctx.summary.toLowerCase();
  let best = [];
  vals.forEach((r, i) => {
    let len = 0;
    r.forEach(v => {
      const name = String(v).split('\n')[0].trim();
      if (name.length >= 6 && !/^https?:/i.test(name) && !/^[\d\s\/.:-]+$/.test(name) && sum.indexOf(name.toLowerCase()) >= 0) len = Math.max(len, name.length);
    });
    if (!len) return;
    const date = dateIn_([r], ctx.text), flag = !!ctx.flag && r.some(v => String(v).indexOf(ctx.flag) >= 0);
    const score = len * 4 + (date ? 2 : 0) + (flag ? 1 : 0);
    const hit = { row: header + 1 + i, score: score, why: 'event name' + (date ? ' + date' : '') + (flag ? ' + flag' : '') };
    if (!best.length || score > best[0].score) best = [hit];
    else if (score === best[0].score) best.push(hit);
  });
  if (!best.length) return null;
  return Object.assign(best[0], { sure: best.length === 1 });
}

// Links in the event row's "Ancillary Rewards" / "Chase Reward" column → the highlighted tables to copy.
function chaseFor_(sh, r1, r2, file, gid, ctx) {
  const col = chaseCol_(sh, r1);
  if (!col) return [];
  const out = [], seen = {};
  for (let r = r1; r <= r2; r++) {
    const cell = sh.getRange(r, col.col);
    // A full URL written in the cell wins: the cell's own link can be a relative "#range=…" that Sheets
    // resolves against the design tab, which would point at the wrong table.
    let urls = String(cell.getDisplayValue()).match(/https?:\/\/\S+/g) || [];
    if (!urls.some(u => rangeLink_(u, file, gid))) {
      urls = [];
      try { const rt = cell.getRichTextValue(); if (rt) { rt.getRuns().forEach(x => urls.push(x.getLinkUrl())); urls.push(rt.getLinkUrl()); } } catch (_) {}
      const fx = String(cell.getFormula()).match(/HYPERLINK\(\s*"([^"]+)"/i);
      if (fx) urls.push(fx[1]);
    }
    urls.forEach(u => {
      const L = rangeLink_(u, file, gid);
      if (!L) return;
      const key = L.file + '|' + L.gid + '|' + L.r1 + '|' + L.r2 + '|' + L.c1 + '|' + L.c2;
      if (seen[key]) return;
      seen[key] = 1;
      out.push(L);
    });
  }
  return out.map((L, k) => {
    const label = col.title + (out.length > 1 ? ' (' + (k + 1) + ')' : '');
    let tab;
    try { tab = srcSheet_(L.file, L.gid, ctx.files); } catch (e) { return { label: label, url: L.url, noAccess: true }; }
    const cols = L.c1 ? a1_(L.r1, L.c1).replace(/\d+$/, '') + L.r1 + ':' + a1_(L.r2, L.c2 || L.c1).replace(/\d+$/, '') + L.r2 : L.r1 + ':' + L.r2;
    return { label: label, where: tab.getName() + ' ' + cols,
             src: { file: L.file, gid: L.gid, header: 0, start: L.r1, end: L.r2, c1: L.c1 || '', c2: L.c1 ? (L.c2 || L.c1) : '' } };
  });
}

// Nearest header cell above the event row that reads "Ancillary …" or "Chase …" (one short line).
function chaseCol_(sh, row) {
  const hits = sh.createTextFinder('^\\s*(ancillary|chase)').useRegularExpression(true).matchCase(false).findAll()
    .filter(c => c.getRow() < row && /^\s*(ancillary|chase)[^\n]{0,40}$/i.test(String(c.getDisplayValue())))
    .sort((a, b) => b.getRow() - a.getRow());
  return hits.length ? { col: hits[0].getColumn(), title: String(hits[0].getDisplayValue()).trim() } : null;
}

// A link to a sheet range: full URL (…/d/<file>/edit?gid=<gid>#gid=<gid>&range=A86:H99) or relative (#gid=…&range=…, #range=…).
// A relative link without gid points to the same tab. Returns rows r1–r2 and, when given, columns c1–c2 (1-based).
function rangeLink_(u, file, gid) {
  u = String(u || '').trim();
  try { u = decodeURIComponent(u); } catch (_) {}
  const f = u.match(/spreadsheets\/d\/([\w-]+)/);
  if (!f && u.charAt(0) !== '#') return null;
  const g = u.match(/[#&?]gid=(\d+)/);
  const r = u.match(/range=([A-Z]*)(\d+)(?::([A-Z]*)(\d+))?/i);
  if (!r || (f && !g)) return null;
  const c1 = colNum_(r[1]), c2 = colNum_(r[3]);
  return { url: u, file: f ? f[1] : file, gid: g ? g[1] : String(gid), r1: Number(r[2]), r2: Number(r[4] || r[2]),
           c1: c1 || 0, c2: c2 || c1 || 0 };
}
function colNum_(s) {
  s = String(s || '').toUpperCase();
  let n = 0;
  for (let i = 0; i < s.length; i++) n = n * 26 + (s.charCodeAt(i) - 64);
  return n;
}

function dateIn_(vals, text) {
  return vals.some(r => r.some(v => /\d{1,2}\/\d{1,2}\/\d{4}/.test(v) && text.indexOf(String(v).match(/\d{1,2}\/\d{1,2}\/\d{4}/)[0]) >= 0));
}
function uniq_(a) { return a.filter((x, i) => a.indexOf(x) === i); }

// ───────────────────────── Helpers ─────────────────────────
function textSafe_(v) {
  return (typeof v === 'string' && v.trim() !== '' && /^[\d\s\-\/.:,+]+$/.test(v)) ? "'" + v : v;
}
// Does an A1 formula use anything outside rows r1–r2 / columns c1–c2 of its own tab?
// Yes for: another tab or file (Fund!B123, 'My tab'!A1), IMPORTRANGE / INDIRECT / OFFSET / IMPORT…,
// named ranges, whole columns or rows (A:A, 3:3), and any cell or range outside the block ($E$6, $C$85).
function reachesOutside_(fa, r1, c1, r2, c2) {
  let s = String(fa || '').replace(/"([^"]|"")*"/g, '""');          // ignore text inside quotes
  if (/!/.test(s) || /\b(IMPORTRANGE|INDIRECT|OFFSET|IMPORTDATA|IMPORTXML|IMPORTHTML|IMPORTFEED|GETPIVOTDATA)\s*\(/i.test(s)) return true;
  if (/(^|[^A-Z0-9_$.])\$?[A-Z]{1,3}:\$?[A-Z]{1,3}(?![A-Z0-9_(])/i.test(s) || /(^|[^A-Z0-9_$.:])\$?\d+:\$?\d+(?![\d.])/.test(s)) return true;
  const inside = (col, r) => r >= r1 && r <= r2 && col >= c1 && col <= c2;
  const REF = /(^|[^A-Z0-9_.])(\$?([A-Z]{1,3})\$?(\d+))(?::\$?([A-Z]{1,3})\$?(\d+))?(?![A-Z0-9_(])/gi;
  let out = false;
  const cleaned = s.replace(REF, (all, pre, _a, ca, ra, cb, rb) => {
    if (!inside(colNum_(ca), Number(ra)) || (cb && !inside(colNum_(cb), Number(rb)))) out = true;
    return pre + ' ';
  });
  if (out) return true;
  // Any whole word left that isn't a function call (followed by "(") or TRUE/FALSE is a named range: outside.
  const W = /[A-Z_][A-Z0-9_.]*/gi;
  let w;
  while ((w = W.exec(cleaned))) {
    const prev = cleaned.charAt(w.index - 1);
    if (prev && /[A-Z0-9_.]/i.test(prev)) continue;             // part of a number like 1E5
    if (/^\s*\(/.test(cleaned.slice(w.index + w[0].length))) continue;   // function name
    if (/^(TRUE|FALSE)$/i.test(w[0])) continue;
    return true;
  }
  return false;
}
// Text Sheets would turn into a number, date, boolean or formula if written as-is:
// "11-15", "1/2", "007", "1,5", "50%", "$5", "1e5", "TRUE", "=x"…
function misreadable_(v) {
  if (typeof v !== 'string') return false;
  const s = v.trim();
  return s !== '' && (/^[\d\s\-\/.:,+]+$/.test(s) || /^[-+]?[$€£]?\s*[\d.,]+\s*%?$/.test(s) ||
    /^[-+]?\d+(\.\d+)?e[-+]?\d+$/i.test(s) || /^(true|false)$/i.test(s) || /^[=+]/.test(s));
}
function srcSheet_(file, gid, cache) {
  if (file === target_().getId()) throw new Error('Source cannot be the data sheet itself');
  const ss = cache[file] = cache[file] || SpreadsheetApp.openById(file);
  const sh = ss.getSheets().filter(s => String(s.getSheetId()) === String(gid))[0];
  if (!sh) throw new Error('tab gid ' + gid + ' not found in ' + file);
  return sh;
}
function jobsSheet_(ss) {
  let sh = ss.getSheetByName(JOBS);
  if (!sh) {
    sh = guard_(ss.insertSheet(JOBS, ss.getSheets().length));
    sh.getRange(1, 1, 1, HEAD.length).setValues([HEAD]);
    sh.hideSheet();
  }
  return sh;
}
function freeName_(ss, base) {
  if (!ss.getSheetByName(base)) return base;
  let i = 1;
  while (ss.getSheetByName(base + '(' + i + ')')) i++;
  return base + '(' + i + ')';
}
function ensureCols_(sh, n) { guard_(sh); const m = sh.getMaxColumns(); if (n > m) sh.insertColumnsAfter(m, n - m); }
function ensureRows_(sh, n) { guard_(sh); const m = sh.getMaxRows(); if (n > m) sh.insertRowsAfter(m, n - m); }
function a1_(r, c) {
  let s = '';
  while (c > 0) { const m = (c - 1) % 26; s = String.fromCharCode(65 + m) + s; c = Math.floor((c - 1) / 26); }
  return s + r;
}
