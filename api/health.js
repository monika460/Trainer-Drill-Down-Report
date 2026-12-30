// Vercel Serverless Function: data for the Account Health dashboard (/account-health/)
//
//   GET /api/health          -> Redash query 1455's latest saved result, slimmed for the page (edge-cached 10 min)
//   GET /api/health?sync=1   -> asks Redash to re-run the query first, then returns the fresh result
//
// The Redash key is NOT in this file. Set it in Vercel: Project -> Settings -> Environment Variables
//   REDASH_1455_KEY = <API key of query 1455>
// The slimming mirrors account-health/build_data.py; keep the two in step.

const https = require('https');

const REDASH_HOST = 'redashv3.getpowerplay.in';
const QUERY_ID = '1455';
const MODS = ['attendance', 'material', 'task', 'staff', 'expenses', 'wo', 'boq', 'other'];
const NW_ACC = 8, MAX_DET_DAYS = 28;

module.exports = async (req, res) => {
  const key = process.env.REDASH_1455_KEY;
  if (!key) { res.status(500).json({ error: 'REDASH_1455_KEY is not set for this Vercel project.' }); return; }
  const sync = /[?&]sync=1\b/.test(req.url || '');
  let note = '', refreshed = false;
  try {
    if (sync) {
      try { await rerun(key); refreshed = true; }
      catch (e) { note = 'Redash did not finish a fresh run (' + e.message + '). Showing its latest saved result.'; }
    }
    const raw = await redash(key, 'GET', `/api/queries/${QUERY_ID}/results.json`);
    const parsed = JSON.parse(raw);
    if (!parsed.query_result) throw new Error('Redash returned no result: ' + raw.slice(0, 200));
    const out = slim(parsed.query_result);
    out[0].refreshed = refreshed; out[0].note = note;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', sync ? 'no-store' : 's-maxage=600, stale-while-revalidate=3600');
    res.status(200).send(JSON.stringify(out));
  } catch (err) {
    console.error('[health]', err.message);
    res.status(502).json({ error: err.message });
  }
};

// Ask Redash for a fresh execution and wait for it (up to ~35s; the function itself has 60s).
async function rerun(key) {
  const post = JSON.parse(await redash(key, 'POST', `/api/queries/${QUERY_ID}/results`, JSON.stringify({ max_age: 0 })));
  if (post.query_result) return;
  if (!post.job) throw new Error('unexpected reply ' + JSON.stringify(post).slice(0, 160));
  const t0 = Date.now();
  while (Date.now() - t0 < 35000) {
    await new Promise(r => setTimeout(r, 2500));
    const job = JSON.parse(await redash(key, 'GET', `/api/jobs/${post.job.id}`)).job;
    if (!job) throw new Error('job disappeared');
    if (job.status === 3) return;                                   // 1 pending, 2 started, 3 done, 4 failed, 5 cancelled
    if (job.status === 4) throw new Error('query failed: ' + (job.error || 'unknown'));
    if (job.status === 5) throw new Error('query cancelled');
  }
  throw new Error('still running after 35s');
}

function redash(key, method, path, body) {
  return new Promise((resolve, reject) => {
    const headers = { 'User-Agent': 'AccountHealth/1.0', Authorization: 'Key ' + key };
    let buf;
    if (body) { buf = Buffer.from(body, 'utf8'); headers['Content-Type'] = 'application/json'; headers['Content-Length'] = buf.length; }
    const rq = https.request({ hostname: REDASH_HOST, path, method, headers }, resp => {
      const chunks = [];
      resp.on('data', c => chunks.push(c));
      resp.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        if (resp.statusCode >= 400) reject(new Error(`Redash ${resp.statusCode}: ${text.slice(0, 160)}`)); else resolve(text);
      });
      resp.on('error', reject);
    });
    rq.on('error', reject);
    rq.setTimeout(40000, () => { rq.destroy(); reject(new Error('timeout reaching ' + REDASH_HOST)); });
    if (buf) rq.write(buf);
    rq.end();
  });
}

/* ---------- slimming (same rules as build_data.py, minus the local detail history) ---------- */
function modIdx(m) {
  const l = (m || '').toLowerCase();
  const k = l.includes('material') ? 'material' : l === 'staff' ? 'staff' : l.includes('attendance') ? 'attendance'
    : (l === 'wo' || l.includes('workorder')) ? 'wo' : (l.includes('petty') || l.includes('expense')) ? 'expenses'
    : (l === 'task' || l === 'boq') ? l : 'other';
  return MODS.indexOf(k);
}
const dayNo = iso => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 864e5;
const isoOf = n => new Date(n * 864e5).toISOString().slice(0, 10);
const num = v => { const n = (v === null || v === undefined || v === '') ? 0 : Number(v); return Number.isFinite(n) ? n : 0; };
const str = (v, n) => { const t = (v === null || v === undefined) ? '' : String(v).trim(); return n ? t.slice(0, n) : t; };
const int = v => parseInt(v || 0, 10) || 0;

function slim(qr) {
  const rows = qr.data.rows;
  let anchorIso = '';
  for (const r of rows) for (const e of r.daily_ig_array || []) { const d = e.slice(0, 10); if (d > anchorIso) anchorIso = d; }
  let detMin = '', detMax = '';
  for (const r of rows) for (const e of r.daily_breakdown_array || []) {
    const d = e.slice(0, 10); if (d > anchorIso) continue;
    if (!detMin || d < detMin) detMin = d; if (d > detMax) detMax = d;
  }
  const A = dayNo(anchorIso);
  const detDays = (detMax === anchorIso) ? Math.min(MAX_DET_DAYS, A - dayNo(detMin) + 1) : 0;   // the query's detail window, ending on the last full day
  const NW_DET = Math.max(1, Math.floor((detDays + 6) / 7));
  const cover = []; for (let k = 0; k < NW_DET; k++) cover.push(Math.max(0, Math.min(7, detDays - 7 * k)));
  const detStart = isoOf(A - (Math.max(detDays, 1) - 1));

  const recs = [];
  for (const r of rows) {
    const daily = new Array(NW_ACC * 7).fill(0);
    for (const e of r.daily_ig_array || []) {
      const i = e.indexOf('|'), off = A - dayNo(e.slice(0, i));
      if (off >= 0 && off < daily.length) daily[daily.length - 1 - off] += int(e.slice(i + 1));
    }
    const live = r.org_status_finance === 'Active' || r.org_status_finance === 'Grace Period';
    if (!live && daily.slice(-28).reduce((s, v) => s + v, 0) === 0) continue;

    const U = [], UI = new Map();
    const uidx = (uid, name) => {
      if (!UI.has(uid)) { UI.set(uid, U.length); U.push({ n: name || `Unnamed user (${uid.slice(-4)})`, r: '', o: 0, m: '', l30: -1, l90: 0, la: '', ic: 0, keep: false }); }
      return UI.get(uid);
    };
    for (const e of r.user_activity_array || []) {
      const p = e.split('|'); if (p.length < 25) continue;
      const u = U[uidx(p[0], p[1])];
      u.n = p[1] || `Unnamed user (${p[0].slice(-4)})`; u.r = p[2] !== '\u2014' ? p[2] : ''; u.o = int(p[3]); u.m = p[4];
      u.l30 = int(p[7]); u.l90 = int(p[8]); u.la = p[21]; u.ic = int(p[23]);
    }
    const P = [], PI = new Map();
    const pidx = (pid, name) => {
      if (!PI.has(pid)) { PI.set(pid, P.length); P.push({ n: name || '', l90: 0, la: '' }); }
      else if (name && !P[PI.get(pid)].n) P[PI.get(pid)].n = name;
      return PI.get(pid);
    };
    for (const e of r.project_activity_array || []) {
      const p = e.split('|'); if (p.length < 9) continue;
      const pr = P[pidx(p[0], p[1])]; pr.l90 += int(p[7]); if (p[8] > pr.la) pr.la = p[8];
    }
    const agg = new Map();
    for (const e of r.daily_breakdown_array || []) {
      const p = e.split('|'); if (p.length < 7) continue;
      const off = A - dayNo(p[0]); if (off < 0 || off >= detDays) continue;
      const ui = uidx(p[4], p[5]); U[ui].keep = true;
      const k = pidx(p[1], p[2]) + '|' + modIdx(p[3]) + '|' + ui;
      let w = agg.get(k); if (!w) { w = new Array(NW_DET).fill(0); agg.set(k, w); }
      w[Math.floor(off / 7)] += int(p[p.length - 1]);
    }
    const silent = U.map((u, i) => i).filter(i => !U[i].keep && U[i].l90 === 0)
      .sort((x, y) => (U[y].o - U[x].o) || (U[x].n.toLowerCase() < U[y].n.toLowerCase() ? -1 : U[x].n.toLowerCase() > U[y].n.toLowerCase() ? 1 : 0));
    const keep = U.map((u, i) => i).filter(i => U[i].keep || U[i].l90 > 0).concat(silent.slice(0, 18));
    const remap = new Map(keep.map((old, i) => [old, i]));
    const users = keep.map(i => [U[i].n, U[i].r, U[i].o, U[i].m, U[i].l30, U[i].l90, U[i].la, U[i].ic]);
    const det = []; for (const [k, w] of agg) { const [pi, mi, ui] = k.split('|').map(Number); det.push([pi, mi, remap.get(ui)].concat(w)); }
    const ev = [];
    for (const e of r.event_breakdown_array || []) { const p = e.split('|'); if (p.length === 4) ev.push([p[0], p[1], int(p[2]), int(p[3])]); }
    ev.sort((x, y) => y[3] - x[3]);
    const mx = num(r.mx_annual_pricing_post_discount), act = num(r.active_ten_arr), lat = num(r.latest_ten_arr);
    recs.push({
      id: r.org_id, n: str(r.portal_name) || str(r.org_name) || r.org_id,
      tr: str(r.trainer_name) || 'Unassigned', kam: str(r.kam_name),
      fin: str(r.org_status_finance), st: str(r.org_status_actual), sub: str(r.subs_type),
      rd: str(r.renewal_date, 10), arr: Math.round(mx > 0 ? mx : act > 0 ? act : lat),
      tu: Math.trunc(num(r.total_users)), tp: Math.trunc(num(r.total_projects)), nu: U.length,
      ns: U.filter(u => u.l30 === 0 && !u.keep).length,
      own: str(r.owner_name), ownm: str(r.owner_number),
      ld: [str(r.last_disposition_type), str(r.last_disposition_at, 10), str(r.last_disposition_trainer), str(r.last_disposition_user), str(r.last_disposition_exremarks, 220)],
      nc: str(r.least_next_call_date, 10), lsc: str(r.latest_successful_contact_date, 10), ltr: str(r.latest_actual_training_date, 10),
      dnd: ['1', 'true', 'True', 'Yes'].includes(String(r.last_disposition_dnd)) ? 1 : 0,
      ot: Math.trunc(num(r.open_tasks_count)), od: Math.trunc(num(r.overdue_tasks_count)),
      tk: [Math.trunc(num(r.dib_open)), Math.trunc(num(r.brb_open)), Math.trunc(num(r.pstd_open))],
      d: daily, P: P.map(p => [p.n, p.l90, p.la]), U: users, x: det, ev: ev.slice(0, 10),
    });
  }
  const lc = s => s.toLowerCase(), cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  recs.sort((a, b) => cmp(lc(a.tr), lc(b.tr)) || cmp(lc(a.n), lc(b.n)));
  const meta = { _meta: 1, anchor: anchorIso, synced: qr.retrieved_at, query: Number(QUERY_ID), mods: MODS, accWeeks: NW_ACC,
    detWeeks: NW_DET, cover, detStart, accounts: recs.length, sourceRows: rows.length, live: true };
  return [meta].concat(recs);
}
module.exports.slim = slim;
