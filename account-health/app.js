/* Trainer account health — page logic.
   Data: data.json (built from Redash query 1455 by build_data.py). Record 0 is meta, the rest are accounts.
   Weeks are 7 days ending on meta.anchor (the last full day of data). a.d = daily entries, oldest first. */
'use strict';

const MOD_LABEL = { attendance: 'Attendance', material: 'Material', task: 'Tasks', staff: 'Staff', expenses: 'Expenses', wo: 'Work orders', boq: 'BOQ', other: 'Other' };
const MOD_STACK = ['task', 'material', 'wo', 'expenses', 'boq', 'attendance', 'staff', 'other']; // fixed colour order
const PRIO = [
  { k: 'CRITICAL', l: 'Critical', c: 'var(--crit)', d: 'Went silent this week' },
  { k: 'HIGH', l: 'High', c: 'var(--serious)', d: 'Down 75% or more' },
  { k: 'MEDIUM', l: 'Medium', c: 'var(--warn)', d: 'Down 25–75%' },
  { k: 'LOW', l: 'Low', c: 'var(--low)', d: 'Down under 25%' },
  { k: 'STABLE', l: 'Stable', c: 'var(--good)', d: 'Flat or growing' },
  { k: 'INACTIVE', l: 'Inactive', c: 'var(--m-other)', d: 'No entries in 2 weeks' },
];
const PRIO_IDX = Object.fromEntries(PRIO.map((p, i) => [p.k, i]));
const EVENT_LABEL = {
  add_attendance_success: 'Attendance marked', punch_in_sys: 'Punch in', punch_out_sys: 'Punch out',
  task_log_success_sys: 'Task progress logged', db_remark_update_progress_create_success: 'Daily progress report',
  task_creation_success: 'Task created', task_create_success: 'Task created', po_create_sys: 'PO created',
  grn_create_sys: 'GRN created', inventory_update_sys: 'Inventory updated', indent_create_success_sys: 'Indent raised',
  mi_site_transfer_create_sys: 'Site transfer', mi_sub_contractor_create_sys: 'Issued to subcontractor',
  mi_sub_contractor_return_create_sys: 'Subcontractor return', new_material_added: 'Material added',
  wo_log_success_sys: 'Work order progress', create_asset_sys: 'Asset created', record_payable_payment_sys: 'Payment recorded',
  record_payable_sys: 'Payable recorded', record_payment_reveived_record_payment_success_sys: 'Payment received',
  boq_main_achieved_qty_update_success_sys: 'BOQ quantity updated', project_create_sys: 'Project created',
};

let META = null, ACCS = [], LIVE = false;
const API = '/api/health';   // served by api/health.js on the hosted copy
const state = { trainer: 'ALL', kam: 'ALL', prio: null, q: '', lapsed: false, sort: 'prio', dir: 1, open: new Set(), shown: {} };
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = n => Number(n || 0).toLocaleString('en-IN');
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dUTC = iso => new Date(iso + 'T00:00:00Z');
const addDays = (d, n) => new Date(d.getTime() + n * 864e5);
const fmtD = (d, y) => d.getUTCDate() + ' ' + MON[d.getUTCMonth()] + (y ? ' ' + d.getUTCFullYear() : '');
const fmtIso = (iso, y) => (iso && iso > '1971') ? fmtD(dUTC(iso), y) : '';
function weekRange(k, y) { // k = 0 is the latest week
  const end = addDays(dUTC(META.anchor), -7 * k), start = addDays(end, -6);
  return start.getUTCMonth() === end.getUTCMonth()
    ? start.getUTCDate() + '–' + fmtD(end, y) : fmtD(start) + ' – ' + fmtD(end, y);
}
const pctTxt = p => p == null ? '' : (p > 0 ? '+' : '') + (Math.abs(p) >= 10 ? Math.round(p) : p.toFixed(1)) + '%';

/* Same bands as the existing Trainer DrillDown dashboard. */
function calcPrio(w0, w1) {
  if (w0 === 0 && w1 > 0) return 'CRITICAL';
  const pct = w1 > 0 ? (w0 - w1) / w1 * 100 : 0;
  if (pct <= -75) return 'HIGH';
  if (pct <= -25) return 'MEDIUM';
  if (pct < 0) return 'LOW';
  if (w0 === 0) return 'INACTIVE';
  return 'STABLE';
}

function prep(a) {
  const n = a.d.length, K = META.detWeeks;
  a.w = [];
  for (let k = 0; k < META.accWeeks; k++) { let s = 0; for (let i = n - 7 * (k + 1); i < n - 7 * k; i++) s += a.d[i] || 0; a.w.push(s); }
  a.diff = a.w[0] - a.w[1];
  a.pct = a.w[1] > 0 ? a.diff / a.w[1] * 100 : null;
  a.prio = calcPrio(a.w[0], a.w[1]);
  const tot = Array(K).fill(0); a.uw = {}; a.pw = {}; a.mw = {};
  const bump = (o, key, k, v) => { (o[key] || (o[key] = Array(K).fill(0)))[k] += v; };
  for (const r of a.x) for (let k = 0; k < K; k++) { const v = r[3 + k]; if (!v) continue; tot[k] += v; bump(a.uw, r[2], k, v); bump(a.pw, r[0], k, v); bump(a.mw, r[1], k, v); }
  // A detail week is usable when the source covers all 7 days, or when the split already adds up to the account total.
  a.ok = tot.map((t, k) => META.cover[k] === 7 || t === a.w[k]);
  a.cmp = K > 1 && a.ok[0] && a.ok[1];          // project/module/user comparison is trustworthy
  const uk = Object.keys(a.uw);
  a.au0 = uk.filter(u => a.uw[u][0] > 0).length;
  a.quiet = K > 1 ? uk.filter(u => a.uw[u][1] > 0 && !a.uw[u][0]).map(Number) : [];
  a.ap0 = Object.keys(a.pw).filter(p => a.pw[p][0] > 0).length;
  a.mods0 = Object.keys(a.mw).filter(m => a.mw[m][0] > 0).map(Number).sort((x, y) => a.mw[y][0] - a.mw[x][0]);
  a.slide = a.w[0] > 0 && a.w[3] > a.w[2] && a.w[2] > a.w[1] && a.w[1] > a.w[0];
  a.rdays = a.rd ? Math.round((dUTC(a.rd) - Date.now()) / 864e5) : null;
  a.cdays = (a.lsc && a.lsc > '1971') ? Math.round((Date.now() - dUTC(a.lsc)) / 864e5) : null;
  a.live = a.fin === 'Active' || a.fin === 'Grace Period';
  a.tix = a.tk[0] + a.tk[1] + a.tk[2];
}

/* ---------- filters ---------- */
const inScope = a => state.lapsed || a.live;
const byTrainer = a => state.trainer === 'ALL' || a.tr === state.trainer;
const kamOf = a => a.kam || 'No KAM';
const byKam = a => state.kam === 'ALL' || kamOf(a) === state.kam;
function visible() {
  const q = state.q.trim().toLowerCase();
  let rows = ACCS.filter(a => inScope(a) && byTrainer(a) && byKam(a) && (!state.prio || a.prio === state.prio) && (!q || a.n.toLowerCase().includes(q)));
  const s = state.sort, dir = state.dir;
  const key = {
    prio: a => [PRIO_IDX[a.prio], a.diff, -a.arr], name: a => [a.n.toLowerCase()], w0: a => [-a.w[0]], diff: a => [a.diff],
    pct: a => [a.pct == null ? 1e9 : a.pct], users: a => [-a.au0], quiet: a => [-a.quiet.length],
    renew: a => [a.rdays == null ? 1e9 : a.rdays], arr: a => [-a.arr], contact: a => [a.cdays == null ? -1e9 : -a.cdays],
  }[s];
  rows.sort((x, y) => { const kx = key(x), ky = key(y); for (let i = 0; i < kx.length; i++) { if (kx[i] < ky[i]) return -dir; if (kx[i] > ky[i]) return dir; } return x.n.localeCompare(y.n); });
  return rows;
}

/* ---------- header, trainers, tiles ---------- */
function renderHeader() {
  const sync = new Date(META.synced);
  const when = sync.toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });
  $('fresh').innerHTML = `${LIVE ? '<span class="livedot"></span>Live' : 'Snapshot'} · data through <b>${esc(fmtIso(META.anchor, true))}</b><br>Redash query ${META.query}, last run ${esc(when)} IST` +
    (META.note ? `<br><span class="warn">${esc(META.note)}</span>` : '');
  $('subline').textContent = `This week = ${weekRange(0, true)} · compared with ${weekRange(1)}`;
  const part = META.detWeeks < 2 || META.cover[1] < 7;
  $('howtext').textContent = 'Each week is 7 days ending on the last full day of data, so a half-finished today never shows up as a drop. ' +
    'Health compares this week with last week: Critical = entries last week and none this week; High = down 75% or more; Medium = down 25–75%; ' +
    'Low = down under 25%; Stable = flat or growing; Inactive = no entries in either week. Entries are the tracked create and update actions in the app, excluding internal users. ' +
    (part ? `The source query keeps project, module and user detail for ${META.cover.reduce((s, c) => s + c, 0)} days, so last week\'s split is missing ${7 - (META.cover[1] || 0)} day(s). Where that changes an account's numbers, project-level changes are hidden instead of guessed.` : '');
}
function renderTrainers() {
  const scope = ACCS.filter(a => inScope(a) && byKam(a)), by = {};
  for (const a of scope) { const t = by[a.tr] || (by[a.tr] = { n: 0, c: 0 }); t.n++; if (a.prio === 'CRITICAL') t.c++; }
  const names = Object.keys(by).sort((x, y) => (x === 'Unassigned') - (y === 'Unassigned') || by[y].n - by[x].n || x.localeCompare(y));
  const chip = (key, label, n, c) => `<button class="tchip" data-t="${esc(key)}" aria-pressed="${state.trainer === key}">${esc(label)} <span class="c num">${n}</span>${c ? `<span class="k num" title="${c} critical">${c}</span>` : ''}</button>`;
  $('trainers').innerHTML = chip('ALL', 'All trainers', scope.length, scope.filter(a => a.prio === 'CRITICAL').length) + names.map(t => chip(t, t, by[t].n, by[t].c)).join('');
}
function renderKams() {
  const by = {}; for (const a of ACCS) if (inScope(a) && byTrainer(a)) by[kamOf(a)] = (by[kamOf(a)] || 0) + 1;
  if (state.kam !== 'ALL' && !by[state.kam]) by[state.kam] = 0;
  const names = Object.keys(by).sort((x, y) => (x === 'No KAM') - (y === 'No KAM') || by[y] - by[x] || x.localeCompare(y));
  const total = names.reduce((s, k) => s + by[k], 0);
  $('kam').innerHTML = `<option value="ALL">All KAMs (${total})</option>` + names.map(k => `<option value="${esc(k)}"${state.kam === k ? ' selected' : ''}>${esc(k)} (${by[k]})</option>`).join('');
}
function renderTiles() {
  const scope = ACCS.filter(a => inScope(a) && byTrainer(a) && byKam(a));
  const cnt = Object.fromEntries(PRIO.map(p => [p.k, 0])); let risk = 0, renew = 0;
  for (const a of scope) { cnt[a.prio]++; if (a.prio === 'CRITICAL' || a.prio === 'HIGH') risk += a.arr; if (a.rdays != null && a.rdays >= 0 && a.rdays <= 60) renew++; }
  $('tiles').innerHTML = PRIO.map(p => `<button class="tile" style="--tc:${p.c}" data-p="${p.k}" aria-pressed="${state.prio === p.k}"><div class="v num">${cnt[p.k]}</div><div class="l">${p.l}</div><div class="d">${p.d}</div></button>`).join('') +
    `<div class="tile static"><div class="v num">₹${nf(risk)}</div><div class="l">ARR in Critical + High</div><div class="d">${renew} renewals due in 60 days</div></div>`;
}

/* ---------- table ---------- */
function spark(a) {
  const v = a.w.slice().reverse(), max = Math.max(1, ...v), bw = 5, gap = 2, H = 24;
  const bars = v.map((x, i) => { const h = x ? Math.max(2, Math.round(x / max * H)) : 1; const last = i === v.length - 1;
    return `<rect x="${i * (bw + gap)}" y="${H - h}" width="${bw}" height="${h}" rx="1" fill="${last ? 'var(--accent)' : 'var(--ink2)'}" opacity="${last ? 1 : i >= v.length - 4 ? .55 : .28}"/>`; }).join('');
  const tip = v.map((x, i) => weekRange(v.length - 1 - i) + ': ' + nf(x)).join('\n');
  return `<svg class="spark" width="${v.length * (bw + gap)}" height="${H}" role="img" aria-label="8-week trend"><title>${esc(tip)}</title>${bars}</svg>`;
}
function pill(k) { const p = PRIO[PRIO_IDX[k]]; return `<span class="pill" style="--pc:${p.c}"><i></i>${p.l}</span>`; }
function flags(a) {
  const f = [];
  if (a.slide) f.push('<span class="flag hot" title="Entries fell three weeks in a row">Sliding 3 weeks</span>');
  if (a.rdays != null && a.rdays < 0 && a.live) f.push(`<span class="flag hot">Renewal overdue ${-a.rdays}d</span>`);
  else if (a.rdays != null && a.rdays <= 60 && a.rdays >= 0) f.push(`<span class="flag hot">Renews in ${a.rdays}d</span>`);
  if (a.au0 === 1 && a.w[0] >= 20) f.push('<span class="flag" title="All of this week\'s entries came from one user">Single user</span>');
  if (a.tix) f.push(`<span class="flag" title="Open tickets: DIB ${a.tk[0]}, BRB ${a.tk[1]}, PSTD ${a.tk[2]}">${a.tix} open tickets</span>`);
  if (!a.live) f.push('<span class="flag">Lapsed</span>');
  return f.join('');
}
function renderHead() {
  const sb = (k, l) => `<button data-s="${k}">${l}${state.sort === k ? (state.dir > 0 ? ' ▾' : ' ▴') : ''}</button>`;
  $('thead').innerHTML = `<tr><th></th><th class="l">${sb('name', 'Account')}</th>
    <th title="Entries, ${weekRange(3)}">${weekRange(3)}</th><th title="Entries, ${weekRange(2)}">${weekRange(2)}</th>
    <th title="Last week">${weekRange(1)}</th><th title="This week">${sb('w0', weekRange(0))}</th>
    <th>${sb('diff', 'Change')}</th><th>${sb('pct', '%')}</th><th class="l">8 weeks</th><th class="l">${sb('prio', 'Health')}</th>
    <th title="Users with entries this week">${sb('users', 'Users')}</th><th title="Users with entries last week and none this week">${sb('quiet', 'Went quiet')}</th>
    <th class="l" title="Modules used this week">Modules</th><th>${sb('renew', 'Renewal')}</th><th>${sb('arr', 'ARR ₹')}</th><th class="l">${sb('contact', 'Last connect')}</th><th></th></tr>`;
}
function rowHtml(a) {
  const open = state.open.has(a.id), dc = a.diff < 0 ? 'down' : a.diff > 0 ? 'up' : 'muted';
  const dots = a.mods0.map(m => { const k = META.mods[m]; return `<i style="background:var(--m-${k})" title="${MOD_LABEL[k]}: ${nf(a.mw[m][0])}"></i>`; }).join('');
  const renew = a.rd ? `${esc(fmtIso(a.rd, true))}<br><small class="${a.rdays <= 60 ? 'late' : 'muted'}">${a.rdays < 0 ? -a.rdays + 'd overdue' : 'in ' + a.rdays + 'd'}</small>` : '<span class="muted">—</span>';
  const contact = a.cdays == null ? '<span class="late">No connect yet</span>' : `${esc(fmtIso(a.lsc))}<br><small class="${a.cdays > 30 ? 'late' : 'muted'}">${a.cdays}d ago</small>`;
  return `<tr class="row" data-id="${esc(a.id)}">
    <td><button class="exp" aria-expanded="${open}" aria-label="Show projects, modules and users for ${esc(a.n)}">${open ? '−' : '+'}</button></td>
    <td class="l name"><b>${esc(a.n)}</b><div class="meta"><span>${a.ap0} project${a.ap0 === 1 ? '' : 's'} active</span>${state.trainer === 'ALL' ? `<span>· ${esc(a.tr)}</span>` : ''}${state.kam === 'ALL' && a.kam ? `<span>· KAM ${esc(a.kam)}</span>` : ''}${flags(a)}</div></td>
    <td class="num muted">${nf(a.w[3])}</td><td class="num muted">${nf(a.w[2])}</td><td class="num">${nf(a.w[1])}</td><td class="num cur">${nf(a.w[0])}</td>
    <td class="num ${dc}">${a.diff > 0 ? '+' : ''}${nf(a.diff)}</td><td class="num ${dc}">${a.pct == null ? (a.w[0] > 0 ? 'new' : '—') : pctTxt(a.pct)}</td>
    <td class="l">${spark(a)}</td><td class="l">${pill(a.prio)}</td>
    <td class="num">${a.au0}<small class="muted"> / ${a.tu || a.nu}</small></td><td class="num ${a.quiet.length ? 'down' : 'muted'}">${a.quiet.length || '—'}</td>
    <td class="l"><span class="dots">${dots || '<span class="muted">—</span>'}</span></td>
    <td class="num">${renew}</td><td class="num">${a.arr ? nf(a.arr) : '—'}</td><td class="l">${contact}</td>
    <td><button class="snapbtn" data-snap="1">Snap</button></td></tr>` + (open ? `<tr class="detail"><td colspan="17">${detailHtml(a)}</td></tr>` : '');
}
function renderTable() {
  const rows = visible();
  $('count').textContent = `${rows.length} account${rows.length === 1 ? '' : 's'}`;
  $('tbody').innerHTML = rows.length ? rows.map(rowHtml).join('') : '<tr><td class="empty" colspan="17">No accounts match these filters.</td></tr>';
}

/* ---------- detail ---------- */
function tree(a) { // project -> module -> user, latest two weeks
  const K = META.detWeeks, pr = {};
  for (const r of a.x) {
    const p = pr[r[0]] || (pr[r[0]] = { i: r[0], w: Array(K).fill(0), m: {} });
    const m = p.m[r[1]] || (p.m[r[1]] = { i: r[1], w: Array(K).fill(0), u: {} });
    const u = m.u[r[2]] || (m.u[r[2]] = { i: r[2], w: Array(K).fill(0) });
    for (let k = 0; k < K; k++) { const v = r[3 + k] || 0; p.w[k] += v; m.w[k] += v; u.w[k] += v; }
  }
  const rank = o => Object.values(o).sort((x, y) => (y.w[0] - x.w[0]) || ((y.w[1] || 0) - (x.w[1] || 0)));
  return rank(pr).map(p => ({ ...p, name: a.P[p.i][0] || 'Unnamed project', mods: rank(p.m).map(m => ({ ...m, key: META.mods[m.i], users: rank(m.u).map(u => ({ ...u, name: a.U[u.i][0] })) })) }));
}
function detailHtml(a) {
  const K = META.detWeeks, T = tree(a), lim = state.shown[a.id] || 6;
  const wks = []; for (let k = K - 1; k >= 1; k--) wks.push(k);
  const part = wks.some(k => !a.ok[k]);
  const last = w => wks.map(k => `<td class="num${a.ok[k] ? '' : ' part'}">${nf(w[k])}${a.ok[k] ? '' : '*'}</td>`).join('');
  const delta = w => (K > 1 && a.cmp) ? `<td class="num ${w[0] < w[1] ? 'down' : w[0] > w[1] ? 'up' : 'muted'}">${w[0] - w[1] > 0 ? '+' : ''}${nf(w[0] - w[1])}</td>` : (K > 1 ? '<td class="num muted">—</td>' : '');
  let body = '';
  for (const p of T.slice(0, lim)) {
    const segs = MOD_STACK.map(k => p.mods.find(m => m.key === k)).filter(m => m && m.w[0] > 0);
    body += `<tr class="p"><td>${esc(p.name)}${segs.length ? `<div class="stack">${segs.map(m => `<i style="flex:${m.w[0]};background:var(--m-${m.key})" title="${MOD_LABEL[m.key]}: ${nf(m.w[0])}"></i>`).join('')}</div>` : ''}</td>${last(p.w)}<td class="num">${nf(p.w[0])}</td>${delta(p.w)}</tr>`;
    for (const m of p.mods) {
      body += `<tr class="m"><td><span class="mdot" style="background:var(--m-${m.key})"></span>${MOD_LABEL[m.key]}</td>${last(m.w)}<td class="num">${nf(m.w[0])}</td>${delta(m.w)}</tr>`;
      for (const u of m.users.slice(0, 5)) body += `<tr class="u"><td>${esc(u.name)}</td>${last(u.w)}<td class="num">${nf(u.w[0])}</td>${delta(u.w)}</tr>`;
      if (m.users.length > 5) body += `<tr class="u"><td>+ ${m.users.length - 5} more users</td><td colspan="${K + 1}"></td></tr>`;
    }
  }
  const proj = `<div class="dcard"><h3>Projects, modules and users</h3>
    ${T.length ? `<table class="tree"><thead><tr><th>Project → module → user</th>${wks.map(k => `<th>${weekRange(k)}</th>`).join('')}<th>${weekRange(0)}</th>${K > 1 ? '<th>Change</th>' : ''}</tr></thead><tbody>${body}</tbody></table>` : '<p class="muted">No entries in the last two weeks.</p>'}
    ${T.length > lim ? `<button class="more" data-more="${esc(a.id)}">Show all ${T.length} projects</button>` : ''}
    ${part ? `<p class="note">* The project split for that week starts on ${esc(fmtIso(META.detStart))}, so it is short of 7 days and changes at this level are not shown. The account totals above are complete. The next data refresh fills the gap.</p>` : ''}
    <h4>Other projects active in the last 90 days</h4>${otherProjects(a, T)}</div>`;

  const U = i => a.U[i];
  const act = Object.keys(a.uw).map(Number).filter(u => a.uw[u][0] > 0).sort((x, y) => a.uw[y][0] - a.uw[x][0]);
  const urow = (i, right) => `<div class="urow"><span>${esc(U(i)[0])} <small>${esc([U(i)[1], U(i)[3]].filter(Boolean).join(' · '))}</small></span><span class="num">${right}</span></div>`;
  const silent = a.U.map((u, i) => i).filter(i => a.U[i][4] === 0 && !a.uw[i]).sort((x, y) => a.U[y][5] - a.U[x][5]);
  const users = `<div class="dcard"><h3>Users</h3>
    <h4>Active this week (${act.length})</h4><div class="ulist">${act.slice(0, 12).map(i => urow(i, nf(a.uw[i][0]) + (a.cmp ? ` <small class="${a.uw[i][0] < a.uw[i][1] ? 'down' : 'up'}">${a.uw[i][0] - a.uw[i][1] >= 0 ? '+' : ''}${nf(a.uw[i][0] - a.uw[i][1])}</small>` : ''))).join('') || '<span class="muted">Nobody made an entry this week.</span>'}${act.length > 12 ? `<small class="muted">+ ${act.length - 12} more</small>` : ''}</div>
    <h4>Went quiet this week (${a.quiet.length})</h4><div class="ulist">${a.quiet.slice(0, 10).map(i => urow(i, `<small class="down">last entry ${esc(fmtIso(U(i)[6]))}</small>`)).join('') || '<span class="muted">Nobody dropped off.</span>'}</div>
    <h4>No entries in 30 days (${a.ns})</h4><div class="ulist">${silent.slice(0, 8).map(i => urow(i, `<small class="muted">${U(i)[5] ? 'last ' + esc(fmtIso(U(i)[6])) : 'never in 90d'}</small>`)).join('') || '<span class="muted">Everyone has been active.</span>'}${a.ns > 8 ? `<small class="muted">+ ${a.ns - Math.min(8, silent.length)} more</small>` : ''}</div></div>`;

  const ld = a.ld, facts = [
    ['Subscription', [a.fin, a.st && a.st !== a.fin ? 'CS status: ' + a.st : '', a.sub].filter(Boolean).join(' · ')],
    ['Trainer / KAM', [a.tr, a.kam].filter(Boolean).join(' / ')],
    ['Owner', [a.own, a.ownm].filter(Boolean).join(' · ')],
    ['Seats and projects', `${a.tu || a.nu} users · ${a.tp} projects`],
    ['Last call', ld[1] ? `${fmtIso(ld[1], true)} · ${ld[0] || 'no outcome'}${ld[2] ? ' · by ' + ld[2] : ''}${ld[3] ? ' · with ' + ld[3] : ''}` : ''],
    ['Call remark', ld[4]], ['Next call', fmtIso(a.nc, true)], ['Last training', fmtIso(a.ltr, true)],
    ['Open tasks', a.ot ? `${a.ot} open${a.od ? ', ' + a.od + ' overdue' : ''}` : ''],
    ['Open tickets', a.tix ? `DIB ${a.tk[0]} · BRB ${a.tk[1]} · PSTD ${a.tk[2]}` : ''],
  ].filter(f => f[1]);
  const evm = new Map(); // the same action can arrive under two module labels: merge by name
  for (const e of a.ev) { const l = EVENT_LABEL[e[1]] || e[1].replace(/_(sys|success)\b/g, '').replace(/_/g, ' '); evm.set(l, (evm.get(l) || 0) + e[3]); }
  const ev = [...evm].sort((x, y) => y[1] - x[1]).slice(0, 6).map(e => `<div class="urow"><span>${esc(e[0])}</span><span class="num">${nf(e[1])}</span></div>`).join('');
  const acct = `<div class="dcard"><h3>Weekly entries, last 8 weeks</h3>${weekBars(a)}
    <h4>Account</h4><dl class="facts">${facts.map(f => `<dt>${f[0]}</dt><dd>${esc(f[1])}</dd>`).join('')}</dl>
    ${ev ? `<h4>Most-used actions, last 30 days</h4><div class="ulist">${ev}</div>` : ''}
    <button class="snapbtn" style="margin-top:12px" data-snap="1">Open weekly snap</button></div>`;
  return `<div class="dgrid" data-id="${esc(a.id)}">${proj}${users}${acct}</div>`;
}
function otherProjects(a, T) {
  const inT = new Set(T.map(p => p.i));
  const rest = a.P.map((p, i) => ({ i, n: p[0] || 'Unnamed project', l90: p[1], la: p[2] })).filter(p => !inT.has(p.i) && p.l90 > 0).sort((x, y) => y.l90 - x.l90);
  if (!rest.length) return '<span class="muted">None.</span>';
  return `<div class="ulist">${rest.slice(0, 6).map(p => `<div class="urow"><span>${esc(p.n)}</span><small>last entry ${esc(fmtIso(p.la))}</small></div>`).join('')}${rest.length > 6 ? `<small class="muted">+ ${rest.length - 6} more</small>` : ''}</div>`;
}
function weekBars(a) {
  const v = a.w.slice().reverse(), max = Math.max(1, ...v), W = 320, H = 120, n = v.length, bw = 26, step = (W - 8) / n;
  let s = `<svg class="wkbars" viewBox="0 0 ${W} ${H + 34}" role="img" aria-label="Weekly entries for the last 8 weeks"><line x1="0" x2="${W}" y1="${H + 0.5}" y2="${H + 0.5}" stroke="var(--line)"/>`;
  v.forEach((x, i) => {
    const h = x ? Math.max(2, (x / max) * (H - 22)) : 0, cx = 4 + i * step + step / 2, last = i === n - 1, end = addDays(dUTC(META.anchor), -7 * (n - 1 - i));
    s += `<rect x="${cx - bw / 2}" y="${H - h}" width="${bw}" height="${h}" rx="4" fill="${last ? 'var(--accent)' : 'var(--ink2)'}" opacity="${last ? 1 : .4}"><title>${esc(weekRange(n - 1 - i))}: ${nf(x)}</title></rect>
      <text x="${cx}" y="${H - h - 5}" text-anchor="middle" font-size="10.5" fill="var(--ink)" font-weight="${last ? 700 : 400}">${nf(x)}</text>
      <text x="${cx}" y="${H + 14}" text-anchor="middle" font-size="9.5" fill="var(--ink2)">${end.getUTCDate()} ${MON[end.getUTCMonth()]}</text>`;
  });
  return s + `<text x="${W / 2}" y="${H + 30}" text-anchor="middle" font-size="9.5" fill="var(--ink2)">week ending</text></svg>`;
}

/* ---------- weekly snap (customer-facing) ---------- */
function snapModel(a) {
  const T = tree(a), cmp = a.cmp, K = META.detWeeks, days = a.d.slice(-7), anchor = dUTC(META.anchor);
  const daily = days.map((v, i) => ({ v, label: fmtD(addDays(anchor, i - 6)) }));
  const peak = daily.reduce((b, d) => d.v > b.v ? d : b, daily[0]);
  const live = T.filter(p => p.w[0] > 0), gone = K > 1 ? T.filter(p => !p.w[0] && p.w[1] > 0) : [];
  const projects = live.slice(0, 12).map(p => ({
    name: p.name, cur: p.w[0], last: K > 1 ? p.w[1] : null,
    mods: p.mods.filter(m => m.w[0] > 0).map(m => ({ key: m.key, cur: m.w[0], last: m.w[1], users: m.users.filter(u => u.w[0] > 0).map(u => ({ name: u.name, cur: u.w[0], last: u.w[1] })) })),
    stopped: K > 1 ? p.mods.filter(m => !m.w[0] && m.w[1] > 0).map(m => ({ key: m.key, last: m.w[1], by: m.users.filter(u => u.w[1] > 0).map(u => u.name) })) : [],
  }));
  const act = Object.keys(a.uw).map(Number).filter(u => a.uw[u][0] > 0).sort((x, y) => a.uw[y][0] - a.uw[x][0]);
  const silent = a.U.map((u, i) => i).filter(i => a.U[i][4] === 0 && !a.uw[i]).sort((x, y) => a.U[y][5] - a.U[x][5]);
  const person = i => ({ name: a.U[i][0], role: a.U[i][1] || '', mobile: a.U[i][3] || '' });
  const drops = [];
  if (cmp) for (const p of T) for (const m of p.mods) for (const u of m.users) if (u.w[1] - u.w[0] >= 5 && u.w[0] > 0) drops.push({ name: u.name, by: u.w[1] - u.w[0], key: m.key, project: p.name });
  drops.sort((x, y) => y.by - x.by);
  const stoppedAll = projects.flatMap(p => p.stopped.map(s => ({ ...s, project: p.name })));
  const gain = cmp ? live.map(p => ({ name: p.name, by: p.w[0] - p.w[1] })).filter(p => p.by > 0).sort((x, y) => y.by - x.by)[0] : null;
  const fall = cmp ? live.map(p => ({ name: p.name, by: p.w[1] - p.w[0], pct: p.w[1] ? (p.w[1] - p.w[0]) / p.w[1] * 100 : 0 })).filter(p => p.by > 0).sort((x, y) => y.by - x.by)[0] : null;
  const watch = stoppedAll[0] ? { title: stoppedAll[0].project, sub: MOD_LABEL[stoppedAll[0].key] + ' entries stopped' }
    : gone[0] ? { title: gone[0].name, sub: 'No entries this week' }
    : fall && fall.pct >= 25 ? { title: fall.name, sub: `Down ${Math.round(fall.pct)}% on last week` } : null;
  const top = gain ? { title: gain.name, sub: `${nf(gain.by)} more entries than last week` }
    : (!cmp && act[0] != null) ? { title: a.U[act[0]][0], sub: `Most active this week with ${nf(a.uw[act[0]][0])} entries` } : null;
  return {
    name: a.n, week: weekRange(0, true), prev: weekRange(1), stamp: META.anchor, renewal: a.rd && a.rdays >= 0 ? fmtIso(a.rd, true) : '',
    cur: a.w[0], last: a.w[1], pct: a.pct, activeUsers: a.au0, daily, peak, cmp, hasPrev: K > 1,
    modKeys: MOD_STACK.filter(k => { const i = META.mods.indexOf(k); return a.mw[i] && (a.mw[i][0] > 0 || (a.mw[i][1] || 0) > 0); }),
    projects, moreProjects: live.length > 12 ? { n: live.length - 12, cur: live.slice(12).reduce((s, p) => s + p.w[0], 0) } : null,
    goneProjects: gone.slice(0, 8).map(p => p.name), goneMore: Math.max(0, gone.length - 8),
    active: act.slice(0, 18).map(i => ({ ...person(i), cur: a.uw[i][0], last: a.uw[i][1] || 0 })), activeTotal: act.length,
    inactive: silent.slice(0, 12).map(person), inactiveTotal: a.ns,
    quiet: a.quiet.slice(0, 8).map(i => a.U[i][0]), quietMore: Math.max(0, a.quiet.length - 8),
    drops: drops.slice(0, 4), stoppedAll: stoppedAll.slice(0, 5), top, watch,
  };
}
let snapBlob = null, snapName = '', dlApi = null;
if (window.claude && window.claude.use) window.claude.use('downloads').then(d => { dlApi = d; }).catch(() => {});
function openSnap(a) {
  const cv = window.renderSnap(snapModel(a));
  snapName = (a.n.replace(/[^\p{L}\p{N} ._-]+/gu, ' ').replace(/\s+/g, ' ').trim() || 'Account') + ' weekly snap ' + META.anchor + '.png';
  $('snaptitle').textContent = 'Weekly snap · ' + a.n;
  $('snapmsg').textContent = "This image holds only the customer's own usage data. ARR, tickets and internal notes stay out.";
  $('ov').hidden = false; $('dl').focus();
  cv.toBlob(b => { snapBlob = b; const img = $('snapimg'); if (img.src.startsWith('blob:')) URL.revokeObjectURL(img.src); img.src = URL.createObjectURL(b); }, 'image/png');
}
function closeSnap() { $('ov').hidden = true; }
async function downloadSnap() {
  if (!snapBlob) return;
  if (!dlApi) { $('snapmsg').textContent = 'Saving is not available in this view. Right-click the image (or press and hold on a phone) and choose Save image, or use Copy image.'; return; }
  try { await dlApi.save({ filename: snapName, data: snapBlob }); $('snapmsg').textContent = 'Saved as ' + snapName; }
  catch (e) { $('snapmsg').textContent = e && e.code === 'declined' ? 'Download cancelled.' : 'Could not save here. Right-click the image and choose Save image, or use Copy image.'; }
}
async function copySnap() {
  try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': snapBlob })]); $('snapmsg').textContent = 'Image copied. Paste it into WhatsApp or email.'; }
  catch (e) { $('snapmsg').textContent = 'Copy is blocked in this view. Right-click the image and choose Copy image.'; }
}

/* ---------- wiring ---------- */
function renderAll() { renderTrainers(); renderKams(); renderTiles(); renderHead(); renderTable(); }
const accOf = el => { const r = el.closest('[data-id]'); return r && ACCS.find(a => a.id === r.dataset.id); };
document.addEventListener('click', e => {
  const t = e.target;
  const chip = t.closest('.tchip'); if (chip) { state.trainer = chip.dataset.t; state.open.clear(); renderAll(); return; }
  const tile = t.closest('.tile[data-p]'); if (tile) { state.prio = state.prio === tile.dataset.p ? null : tile.dataset.p; renderTiles(); renderTable(); return; }
  const sb = t.closest('th button[data-s]'); if (sb) { const k = sb.dataset.s; if (state.sort === k) state.dir = -state.dir; else { state.sort = k; state.dir = 1; } renderHead(); renderTable(); return; }
  if (t.closest('[data-snap]')) { const a = accOf(t); if (a) openSnap(a); return; }
  const more = t.closest('[data-more]'); if (more) { state.shown[more.dataset.more] = 1e9; renderTable(); return; }
  const ex = t.closest('.exp'); if (ex) { const a = accOf(ex); if (a) { state.open.has(a.id) ? state.open.delete(a.id) : state.open.add(a.id); renderTable(); } return; }
  if (t.id === 'cl' || t.id === 'ov') closeSnap();
  if (t.id === 'dl') downloadSnap();
  if (t.id === 'cp') copySnap();
  if (t.id === 'sync') syncNow();
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('ov').hidden) closeSnap(); });
$('q').addEventListener('input', e => { state.q = e.target.value; renderTable(); });
$('lapsed').addEventListener('change', e => { state.lapsed = e.target.checked; renderAll(); });
$('kam').addEventListener('change', e => { state.kam = e.target.value; state.open.clear(); renderAll(); });

/* ---------- loading and sync ----------
   Inside Claude the page reads the data file saved beside it. On the hosted copy it asks /api/health,
   which pulls Redash query 1455, and Sync now asks Redash to re-run the query first. */
function boot(all) {
  META = all[0]; ACCS = all.slice(1); ACCS.forEach(prep);
  if (state.trainer !== 'ALL' && !ACCS.some(a => a.tr === state.trainer)) state.trainer = 'ALL';
  if (state.kam !== 'ALL' && !ACCS.some(a => kamOf(a) === state.kam)) state.kam = 'ALL';
  renderHeader(); renderAll();
}
async function getJson(url) {
  const r = await fetch(url); let j = null;
  try { j = await r.json(); } catch (e) { throw new Error(r.ok ? 'the reply was not data' : 'HTTP ' + r.status); }
  if (!r.ok || !Array.isArray(j)) throw new Error((j && j.error) || 'HTTP ' + r.status);
  return j;
}
async function load() {
  const order = window.claude ? ['data.json'] : [API, 'data.json'];
  let lastErr = null;
  for (const src of order) {
    try { if (src === API) $('fresh').textContent = 'Loading from Redash…'; const j = await getJson(src); LIVE = src === API; boot(j); $('sync').hidden = !LIVE; return; }
    catch (e) { lastErr = e; }
  }
  $('tbody').innerHTML = `<tr><td class="empty">Could not load the data (${esc(lastErr.message)}). Reload the page; if it keeps failing, check that Redash is reachable.</td></tr>`;
  $('fresh').textContent = 'Data did not load';
}
async function syncNow() {
  const b = $('sync'); if (b.disabled) return;
  b.disabled = true; b.textContent = 'Syncing…';
  try { boot(await getJson(API + '?sync=1&t=' + Date.now())); }
  catch (e) { META.note = 'Sync failed (' + e.message + '). The data below is from the previous load.'; renderHeader(); }
  finally { b.disabled = false; b.textContent = 'Sync now'; }
}
load();
