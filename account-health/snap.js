/* Weekly snap renderer: draws the customer-facing report on a canvas, so the preview and the
   downloaded PNG are the same pixels. window.renderSnap(model) -> HTMLCanvasElement (2x). */
(function () {
  'use strict';
  const FONT = '-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif';
  const C = { ink: '#111827', body: '#374151', sub: '#6b7280', mute: '#9ca3af', line: '#e5e7eb', blue: '#2f5bea',
    red: '#b3261e', redBg: '#fdeceb', redLn: '#f3c4c0', green: '#17703f', greenBg: '#e8f6ee', greenLn: '#bde3cc', grey: '#f3f4f6', trend: '#1f7a63' };
  const MOD = { task: ['Tasks', '#257de0'], material: ['Material', '#f47230'], wo: ['Work orders', '#00b894'], expenses: ['Expenses', '#f2a600'],
    boq: ['BOQ', '#ee7fac'], attendance: ['Attendance', '#008a17'], staff: ['Staff', '#6a4ce2'], other: ['Other', '#8a8f98'] };
  const ORDER = ['task', 'material', 'wo', 'expenses', 'boq', 'attendance', 'staff', 'other'];
  const AV = ['#3b6fb6', '#8a4fbf', '#b8532e', '#2f8f6b', '#a23b72', '#5b6b8c', '#7a6a1f', '#2c7da0'];
  const nf = n => Number(n || 0).toLocaleString('en-IN');
  const f = (wt, sz) => `${wt} ${sz}px ${FONT}`;
  const hexA = (h, a) => { const n = parseInt(h.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; };

  window.renderSnap = function (m) {
    const W = 760, S = 2, X = 28, IW = W - 2 * X;
    let g = document.createElement('canvas').getContext('2d'), dry = true, y = 0;

    const tw = (s, font) => { g.font = font; return g.measureText(s).width; };
    function text(s, x, yy, font, color, align, spacing) {
      g.font = font; if ('letterSpacing' in g) g.letterSpacing = (spacing || 0) + 'px';
      const w = g.measureText(s).width;
      if (!dry) { g.fillStyle = color; g.textAlign = align || 'left'; g.textBaseline = 'alphabetic'; g.fillText(s, x, yy); }
      if ('letterSpacing' in g) g.letterSpacing = '0px';
      return w;
    }
    function fit(s, font, maxW) { if (tw(s, font) <= maxW) return s; let t = s; while (t.length > 1 && tw(t + '…', font) > maxW) t = t.slice(0, -1); return t.trimEnd() + '…'; }
    function path(x, yy, w, h, r) { g.beginPath(); if (g.roundRect) g.roundRect(x, yy, w, h, r); else g.rect(x, yy, w, h); }
    function rr(x, yy, w, h, r, fill, stroke) { if (dry) return; path(x, yy, w, h, r); if (fill) { g.fillStyle = fill; g.fill(); } if (stroke) { g.strokeStyle = stroke; g.lineWidth = 1; g.stroke(); } }
    /* wrapped run of plain/bold segments; returns the baseline of the last line */
    function rich(segs, x, yy, maxW, lh, size, color) {
      let cx = x, cy = yy;
      for (const sg of segs) {
        const font = f(sg.b ? 700 : 400, size);
        for (const w of String(sg.t).split(/(\s+)/)) {
          if (!w) continue; const ww = tw(w, font);
          if (/^\s+$/.test(w)) { if (cx > x) cx += ww; continue; }
          if (cx + ww > x + maxW && cx > x) { cx = x; cy += lh; }
          text(w, cx, cy, font, sg.c || color); cx += ww;
        }
      }
      return cy;
    }
    function pill(label, x, top, o) { // 20px tall chip, returns its width
      const font = f(600, 11), dot = o.dot ? 12 : 0, w = tw(label, font) + 16 + dot;
      rr(x, top, w, 20, 10, o.bg, o.ln);
      if (o.dot && !dry) { g.fillStyle = o.dot; g.beginPath(); g.arc(x + 11, top + 10, 3.5, 0, 7); g.fill(); }
      text(label, x + 8 + dot, top + 14, font, o.fg);
      return w;
    }
    const deltaPill = (label, x, top, down) => pill(label, x, top, down ? { bg: C.redBg, fg: C.red } : { bg: C.greenBg, fg: C.green });
    function measure(draw, x, w) { const y0 = y, was = dry; dry = true; draw(x, w); const h = y - y0; y = y0; dry = was; return h; }
    function card(x, w, pad, st, draw, forceH) {
      const y0 = y, h = forceH || measure(draw, x + pad, w - 2 * pad) + 2 * pad;
      rr(x, y0, w, h, st.r == null ? 12 : st.r, st.bg, st.ln);
      if (st.bar && !dry) { g.save(); path(x, y0, w, h, st.r == null ? 12 : st.r); g.clip(); g.fillStyle = st.bar; g.fillRect(x, y0, 4, h); g.restore(); }
      y = y0 + pad; draw(x + pad, w - 2 * pad); y = y0 + h;
    }
    const heading = (s, x, color) => text(s, x, y, f(800, 12), color, 'left', 0.6);

    function paint() {
      y = 24;
      const down = m.cur < m.last, up = m.cur > m.last;

      /* 1. headline */
      card(X, IW, 22, { bg: '#fff', ln: C.line, r: 14 }, (cx, cw) => {
        const mid = cx + cw / 2;
        y += 10; text('POWERPLAY · WEEKLY SNAP', mid, y, f(700, 10.5), C.blue, 'center', 2.2);
        y += 32; text(fit(m.name, f(800, 26), cw), mid, y, f(800, 26), C.ink, 'center');
        const sub = [`Week ${m.week}`, m.hasPrev ? `vs ${m.prev}` : '', `${m.activeUsers} user${m.activeUsers === 1 ? '' : 's'} active this week`, m.renewal ? `Renewal: ${m.renewal}` : ''].filter(Boolean).join('  ·  ');
        y += 22; text(fit(sub, f(400, 12), cw), mid, y, f(400, 12), C.sub, 'center');
        y += 34; text('LAST WEEK', mid - 96, y, f(700, 10), C.mute, 'center', 1.6); text('THIS WEEK', mid + 96, y, f(700, 10), C.mute, 'center', 1.6);
        y += 46; text(nf(m.last), mid - 96, y, f(800, 44), C.body, 'center');
        text(nf(m.cur), mid + 96, y, f(800, 44), down ? C.red : up ? C.green : C.body, 'center');
        text(down ? '↓' : up ? '↑' : '→', mid, y - 6, f(400, 28), C.mute, 'center');
        y += 22;
        const label = m.cur === 0 && m.last === 0 ? 'No entries in the last two weeks'
          : m.cur === 0 ? 'No entries this week'
          : m.pct == null ? 'Back in action this week'
          : Math.abs(m.pct) < 0.5 ? 'Steady activity'
          : `${down ? '↓' : '↑'} ${Math.abs(m.pct) >= 10 ? Math.round(Math.abs(m.pct)) : Math.abs(m.pct).toFixed(1)}% activity`;
        const tone = down || m.cur === 0 ? [C.redBg, C.red] : up ? [C.greenBg, C.green] : [C.grey, C.body];
        rr(cx, y, cw, 34, 8, tone[0]); text(label, mid, y + 22, f(700, 13), tone[1], 'center'); y += 34;
      });
      y += 14;

      /* 2. daily trend */
      card(X, IW, 18, { bg: '#fff', ln: C.line }, (cx, cw) => {
        y += 12; text('Daily activity, last 7 days', cx, y, f(700, 13), C.ink); text('entries per day', cx + cw, y, f(400, 11), C.mute, 'right');
        const top = y + 30, H = 96, bot = top + H, max = Math.max(1, ...m.daily.map(d => d.v));
        const px = i => cx + 22 + i * (cw - 44) / 6, py = v => bot - (v / max) * H;
        if (!dry) {
          const gr = g.createLinearGradient(0, top, 0, bot); gr.addColorStop(0, hexA(C.trend, 0.22)); gr.addColorStop(1, hexA(C.trend, 0.02));
          g.beginPath(); g.moveTo(px(0), bot); m.daily.forEach((d, i) => g.lineTo(px(i), py(d.v))); g.lineTo(px(6), bot); g.closePath(); g.fillStyle = gr; g.fill();
          g.beginPath(); m.daily.forEach((d, i) => i ? g.lineTo(px(i), py(d.v)) : g.moveTo(px(i), py(d.v))); g.strokeStyle = C.trend; g.lineWidth = 2; g.lineJoin = 'round'; g.stroke();
          g.strokeStyle = C.line; g.lineWidth = 1; g.beginPath(); g.moveTo(cx, bot + 0.5); g.lineTo(cx + cw, bot + 0.5); g.stroke();
          m.daily.forEach((d, i) => { g.beginPath(); g.arc(px(i), py(d.v), i === 6 ? 4.5 : 3.5, 0, 7); g.fillStyle = '#fff'; g.fill(); g.beginPath(); g.arc(px(i), py(d.v), i === 6 ? 3.5 : 2.5, 0, 7); g.fillStyle = C.trend; g.fill(); });
        }
        m.daily.forEach((d, i) => { text(nf(d.v), px(i), py(d.v) - 9, f(700, 10.5), C.ink, 'center'); text(d.label, px(i), bot + 16, f(400, 10.5), C.sub, 'center'); });
        y = bot + 38;
        const w1 = text(nf(m.cur), cx, y, f(700, 12), C.ink); text((m.cur === 1 ? ' entry' : ' entries') + ' · 7 days', cx + w1, y, f(400, 12), C.sub);
        if (m.peak.v > 0) { const p2 = ` on ${m.peak.label}`, wp = tw(p2, f(400, 12)), wv = tw(nf(m.peak.v), f(700, 12)); text(p2, cx + cw, y, f(400, 12), C.sub, 'right'); text(nf(m.peak.v), cx + cw - wp, y, f(700, 12), C.ink, 'right'); text('Peak: ', cx + cw - wp - wv, y, f(400, 12), C.sub, 'right'); }
        y += 2;
      });
      y += 14;

      /* 3. needs attention */
      const att = [];
      if (m.cur === 0 && m.last > 0) att.push([{ t: 'No entries this week. ', b: 1 }, { t: `Last week had ${nf(m.last)}.` }]);
      if (m.stoppedAll.length) att.push([{ t: 'Modules stopped: ', b: 1 }].concat(m.stoppedAll.flatMap((s, i) => [{ t: (i ? ' · ' : '') }, { t: MOD[s.key][0], b: 1 }, { t: ` on ${s.project}` + (m.cmp ? ` (was ${nf(s.last)}${s.by.length ? ' by ' + s.by.slice(0, 2).join(', ') : ''})` : s.by.length ? ` (last week by ${s.by.slice(0, 2).join(', ')})` : '') }])));
      if (m.goneProjects.length) att.push([{ t: 'No entries this week on: ', b: 1 }, { t: m.goneProjects.join(', ') + (m.goneMore ? ` and ${m.goneMore} more` : '') }]);
      if (m.drops.length) att.push([{ t: 'Biggest drops: ', b: 1 }].concat(m.drops.flatMap((d, i) => [{ t: (i ? ' · ' : '') }, { t: d.name, b: 1 }, { t: ` ↓${nf(d.by)} (${MOD[d.key][0]} on ${d.project})` }])));
      if (m.quiet.length) att.push([{ t: 'Not seen this week: ', b: 1 }, { t: m.quiet.join(', ') + (m.quietMore ? ` and ${m.quietMore} more` : '') + ' made entries last week.' }]);
      if (att.length) {
        card(X, IW, 16, { bg: C.redBg, ln: C.redLn, bar: C.red }, (cx, cw) => {
          y += 12; heading('NEEDS ATTENTION', cx + 4, C.red);
          for (const segs of att) { y += 22; y = rich(segs, cx + 4, y, cw - 8, 18, 12, C.ink); }
          y += 2;
        });
        y += 16;
      }

      /* 4. module legend */
      if (m.modKeys.length) {
        let cx = X; const top = y;
        for (const k of m.modKeys) { const w = tw(MOD[k][0], f(600, 11)) + 28; if (cx + w > X + IW) { cx = X; y += 26; } pill(MOD[k][0], cx, y, { bg: hexA(MOD[k][1], 0.12), ln: hexA(MOD[k][1], 0.45), fg: C.ink, dot: MOD[k][1] }); cx += w + 8; }
        y += 34; void top;
      }

      /* 5. projects */
      m.projects.forEach((p, idx) => {
        const warn = p.stopped.length > 0 || (m.cmp && p.last > 0 && (p.last - p.cur) / p.last >= 0.5);
        y += 14;
        let rx = X + IW;
        if (m.cmp && p.last != null && p.last !== p.cur && p.last > 0) {
          const pc = Math.round(Math.abs(p.cur - p.last) / p.last * 100), lab = (p.cur < p.last ? '↓ ' : '↑ ') + (pc > 999 ? Math.round(p.cur / p.last) + '×' : pc + '%');
          const w = tw(lab, f(600, 11)) + 16; deltaPill(lab, rx - w, y - 14, p.cur < p.last); rx -= w + 8;
        }
        if (m.cmp && p.last != null) { const wc = text(nf(p.cur), rx, y, f(700, 13), C.ink, 'right'); text(nf(p.last) + ' → ', rx - wc, y, f(400, 13), C.sub, 'right'); rx -= wc + tw(nf(p.last) + ' → ', f(400, 13)) + 10; }
        else { const wl = text(p.cur === 1 ? ' entry' : ' entries', rx, y, f(400, 12), C.sub, 'right'); text(nf(p.cur), rx - wl, y, f(700, 13), C.ink, 'right'); rx -= wl + tw(nf(p.cur), f(700, 13)) + 10; }
        text(fit(p.name, f(700, 14), rx - X), X, y, f(700, 14), warn ? C.red : C.ink);
        y += 9;
        // stacked bar, fixed module order, 2px gaps
        const segs = ORDER.map(k => p.mods.find(mm => mm.key === k)).filter(Boolean), tot = p.cur || 1, gap = 2, bw = IW - gap * (segs.length - 1);
        let bx = X; const big = segs.reduce((b, s) => s.cur > b.cur ? s : b, segs[0] || { cur: 0 });
        if (!dry && segs.length) { g.save(); path(X, y, IW, 18, 5); g.clip(); }
        segs.forEach(s => { const w = Math.max(3, bw * s.cur / tot); if (!dry) { g.fillStyle = MOD[s.key][1]; g.fillRect(bx, y, w, 18); } if (s === big && w > 40) text(nf(s.cur), bx + w / 2, y + 13, f(700, 10.5), s.key === 'expenses' ? '#0b0b0b' : '#fff', 'center'); bx += w + gap; });
        if (!dry && segs.length) g.restore();
        y += 18;
        for (const mm of p.mods) {
          y += 8; let cx = X;
          cx += pill(`${MOD[mm.key][0]} ${nf(mm.cur)}`, cx, y, { bg: hexA(MOD[mm.key][1], 0.12), ln: hexA(MOD[mm.key][1], 0.45), fg: C.ink, dot: MOD[mm.key][1] }) + 6;
          if (m.cmp && mm.last > 0 && mm.last !== mm.cur) { const pm = Math.round(Math.abs(mm.cur - mm.last) / mm.last * 100); cx += deltaPill((mm.cur < mm.last ? '↓' : '↑') + (pm > 999 ? Math.round(mm.cur / mm.last) + '×' : pm + '%'), cx, y, mm.cur < mm.last) + 6; }
          cx += text('—', cx + 2, y + 14, f(400, 12), C.mute) + 10;
          const us = mm.users.slice(0, 5);
          us.forEach((u, i) => {
            const nm = fit(u.name, f(600, 12), 150), need = tw(nm + ' ' + nf(u.cur), f(600, 12)) + 60;
            if (cx + need > X + IW) { cx = X + 24; y += 24; }
            cx += text(nm, cx, y + 14, f(600, 12), C.ink) + 4; cx += text(nf(u.cur), cx, y + 14, f(400, 12), C.body) + 6;
            if (m.cmp && u.last !== u.cur && u.last > 0) cx += deltaPill((u.cur < u.last ? '↓' : '↑') + nf(Math.abs(u.cur - u.last)), cx, y, u.cur < u.last) + 4;
            if (i < us.length - 1) cx += text('·', cx + 2, y + 14, f(400, 12), C.mute) + 8;
          });
          if (mm.users.length > 5) text(`+${mm.users.length - 5} more`, cx + 6, y + 14, f(400, 11.5), C.sub);
          y += 20;
        }
        if (p.stopped.length) {
          y += 10; let cx = X + text('Stopped this week:', X, y + 14, f(700, 11.5), C.red) + 8;
          for (const s of p.stopped.slice(0, 3)) { const lab = MOD[s.key][0] + (m.cmp ? ` (was ${nf(s.last)}${s.by.length ? ' by ' + s.by[0] : ''})` : s.by.length ? ` (last week by ${s.by[0]})` : ''); const w = tw(lab, f(600, 11)) + 16; if (cx + w > X + IW) { cx = X; y += 24; } pill(lab, cx, y, { bg: C.redBg, fg: C.red }); cx += w + 6; }
          y += 20;
        }
        y += 14;
        if (!dry && (idx < m.projects.length - 1 || m.moreProjects)) { g.fillStyle = C.line; g.fillRect(X, y, IW, 1); }
      });
      if (m.moreProjects) { y += 20; text(`+ ${m.moreProjects.n} more project${m.moreProjects.n === 1 ? '' : 's'} with ${nf(m.moreProjects.cur)} entries this week`, X, y, f(400, 12), C.sub); y += 8; }
      if (!m.projects.length) { y += 8; text('No project had entries this week.', X, y, f(400, 13), C.sub); y += 10; }
      y += 10;

      /* 6 + 7. people */
      function people(title, list, total, st, color, showCount) {
        card(X, IW, 16, st, (cx, cw) => {
          y += 12; heading(title, cx, color); text(`${nf(total)} user${total === 1 ? '' : 's'}`, cx + cw, y, f(700, 11), color, 'right');
          y += 12; const cols = 3, gp = 8, bw = (cw - gp * (cols - 1)) / cols, bh = 46;
          list.forEach((u, i) => {
            const bx = cx + (i % cols) * (bw + gp), by = y + Math.floor(i / cols) * (bh + gp);
            rr(bx, by, bw, bh, 8, '#fff', st.ln);
            const ini = u.name.split(/\s+/).filter(Boolean).slice(0, 2).map(s => s[0]).join('').toUpperCase() || '?';
            let hsh = 0; for (const ch of u.name) hsh = (hsh * 31 + ch.charCodeAt(0)) >>> 0;
            if (!dry) { g.fillStyle = AV[hsh % AV.length]; g.beginPath(); g.arc(bx + 23, by + 23, 14, 0, 7); g.fill(); }
            text(ini, bx + 23, by + 27, f(700, 10.5), '#fff', 'center');
            const cnt = showCount ? ' ' + nf(u.cur) : '', cwid = tw(cnt, f(700, 12));
            const nm = fit(u.name, f(700, 12), bw - 54 - cwid), nw = text(nm, bx + 44, by + 20, f(700, 12), C.ink);
            if (showCount) text(cnt, bx + 44 + nw, by + 20, f(700, 12), color);
            const tail = u.mobile ? ' · ' + u.mobile : '', role = u.role || (u.mobile ? '' : 'Team member');   // the number is never cut; the role gives way
            text((role ? fit(role, f(400, 10.5), bw - 52 - tw(tail, f(400, 10.5))) : '') + (role ? tail : u.mobile), bx + 44, by + 35, f(400, 10.5), C.sub);
          });
          y += Math.ceil(list.length / cols) * (bh + gp) - gp;
          if (total > list.length) { y += 20; text(`+ ${nf(total - list.length)} more`, cx, y, f(400, 11.5), C.sub); }
          y += 2;
        });
        y += 14;
      }
      if (m.active.length) people('ACTIVE USERS · entries in the last 7 days', m.active, m.activeTotal, { bg: C.greenBg, ln: C.greenLn }, C.green, true);
      if (m.inactive.length) people('INACTIVE USERS · no entries in the last 30 days', m.inactive, m.inactiveTotal, { bg: C.redBg, ln: C.redLn }, C.red, false);

      /* 8. highlights */
      y += 8; text("THIS WEEK'S HIGHLIGHTS", X, y, f(800, 11), C.body, 'left', 1.4); y += 14;
      const hw = (IW - 12) / 2;
      const hl = (title, item, none, color) => (cx, cw) => { y += 12; heading(title, cx, color); if (item) { y += 24; text(fit(item.title, f(700, 13.5), cw), cx, y, f(700, 13.5), color); y += 18; y = rich([{ t: item.sub }], cx, y, cw, 16, 11.5, C.body); } else { y += 22; y = rich([{ t: none }], cx, y, cw, 16, 12, C.body); } y += 4; };
      const a = hl('TOP MOVER', m.top, 'No standout gains this week.', C.green), b = hl('WATCH OUT', m.watch, 'Nothing flagged this week.', C.red);
      const hh = Math.max(measure(a, X + 14, hw - 28), measure(b, X + 14, hw - 28)) + 28, y0 = y;
      card(X, hw, 14, { bg: C.greenBg, ln: C.greenLn }, a, hh); y = y0;
      card(X + hw + 12, hw, 14, { bg: C.redBg, ln: C.redLn }, b, hh);
      y += 14;

      /* 9. closing line */
      const pc = m.pct == null ? null : Math.round(Math.abs(m.pct));
      const sum = m.cur === 0 && m.last === 0 ? [{ t: 'No entries in the last two weeks. A short restart session will help the team get going again.' }]
        : m.cur === 0 ? [{ t: `No entries this week after ${nf(m.last)} last week. A quick check-in will help get things moving again.` }]
        : m.pct == null ? [{ t: `Activity is back this week with ${nf(m.cur)} entries.` }]
        : down && pc >= 1 ? [{ t: `This week's snap: activity dipped ${pc}% vs last week.` }].concat(m.watch ? [{ t: ' ' }, { t: m.watch.title, b: 1 }, { t: ' could use a nudge.' }] : [])
        : up && pc >= 1 ? [{ t: `This week's snap: activity is up ${pc}% vs last week.` }].concat(m.top && m.cmp ? [{ t: ' Good momentum on ' }, { t: m.top.title, b: 1 }, { t: '.' }] : [{ t: ' Keep it going.' }])
        : [{ t: "This week's snap: activity is steady vs last week." }];
      card(X, IW, 14, { bg: C.greenBg, ln: null, r: 8, bar: C.green }, (cx, cw) => { y += 12; y = rich(sum, cx + 6, y, cw - 12, 18, 12.5, C.ink); y += 2; });
      y += 22; text(`${m.name} · Weekly Snap · ${m.stamp}`, W / 2, y, f(400, 10.5), C.mute, 'center');
      y += 22;
      return y;
    }

    dry = true; const H = Math.ceil(paint());
    const cv = document.createElement('canvas'); cv.width = W * S; cv.height = H * S;
    g = cv.getContext('2d'); g.scale(S, S); g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
    dry = false; paint();
    return cv;
  };
})();
