/*
 * agent-swarm-graph: draws a network map of AI agent activity.
 * One file, no dependencies. Works in a browser (window.Swarm) and in Node (require).
 * Nothing in this file makes a network request.
 *
 * Data format (see README): {
 *   window: { label, days },
 *   groups: [{ id, name }],
 *   agents: [{ id, parent, group, label, weight }],
 *   links:  [{ a, b, n }],        messages between two agents
 *   human:  [{ to, n }],          prompts a person typed
 *   auto:   [{ to, n }]           optional: scheduled tasks and notifications
 * }
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Swarm = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var PALETTE = ['#4a72c4', '#9160bf', '#d1a444', '#2b8a8c', '#d96f5d', '#8d939c'];
  var C = {
    green: '#3c7566', greenText: '#2f6253', thin: '#8a94a8', thick: '#55607a',
    tan: '#c9bda3', ink: '#1d2530', mute: '#6b7280', paper: '#ffffff', box: '#eef0f3', boxLine: '#b9bec8'
  };
  var FONT = "Inter, 'Helvetica Neue', Helvetica, Arial, system-ui, sans-serif";
  var W = 1200, M = 40;

  function rng(seed) {
    var s = seed >>> 0;
    return function () {
      s = (s + 0x6D2B79F5) >>> 0;
      var t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function esc(s) {
    return String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function fmt(n) { return Math.round(n).toLocaleString('en-US'); }
  function f1(n) { return (Math.round(n * 10) / 10).toFixed(1); }
  function textW(s, size, bold) { return String(s).length * size * (bold ? 0.56 : 0.51); }
  function wrap(s, size, maxW, maxLines, bold) {
    var words = String(s).split(/\s+/).filter(Boolean), lines = [], cur = '';
    for (var i = 0; i < words.length; i++) {
      var next = cur ? cur + ' ' + words[i] : words[i];
      if (textW(next, size, bold) <= maxW || !cur) cur = next;
      else { lines.push(cur); cur = words[i]; }
    }
    if (cur) lines.push(cur);
    if (lines.length > maxLines) {
      lines = lines.slice(0, maxLines);
      lines[maxLines - 1] = lines[maxLines - 1].replace(/.{0,2}$/, '') + '…';
    }
    return lines;
  }

  function wrapBalanced(s, size, maxW, maxLines) {
    var lines = wrap(s, size, maxW, maxLines, false);
    for (var k = 0; k < 6 && lines.length > 1 && lines[lines.length - 1].split(' ').length < 4; k++) {
      maxW *= 0.95; var next = wrap(s, size, maxW, maxLines, false);
      if (next.length > lines.length) break;
      lines = next;
    }
    return lines;
  }

  /* ---------- 1. prepare: validate, fold small groups, count ---------- */
  function prepare(data, opts) {
    opts = opts || {};
    var maxGroups = opts.maxGroups || 4;
    var agents = new Map(), i, a;
    (data.agents || []).forEach(function (x) {
      if (x == null || x.id == null || agents.has(String(x.id))) return;
      agents.set(String(x.id), {
        id: String(x.id), parent: x.parent == null ? null : String(x.parent), group: String(x.group == null ? 'none' : x.group),
        label: x.label ? String(x.label) : '', weight: Math.max(1, +x.weight || 1), kids: 0, msgs: 0, human: 0, auto: 0
      });
    });
    agents.forEach(function (x) { if (x.parent && (!agents.has(x.parent) || x.parent === x.id)) x.parent = null; });
    function rootOf(x) {
      var seen = 0;
      while (x.parent && seen++ < 64) x = agents.get(x.parent);
      return x;
    }
    agents.forEach(function (x) { x.root = rootOf(x); if (x.root === x) x.parent = null; });
    agents.forEach(function (x) { x.group = x.root.group; if (x.parent) agents.get(x.parent).kids++; });

    var names = new Map();
    (data.groups || []).forEach(function (g) { names.set(String(g.id), String(g.name == null ? g.id : g.name)); });
    var count = new Map();
    agents.forEach(function (x) { count.set(x.group, (count.get(x.group) || 0) + 1); });
    var order = Array.from(count.keys()).sort(function (p, q) { return count.get(q) - count.get(p) || (p < q ? -1 : 1); });
    var keep = order.length > maxGroups ? order.slice(0, maxGroups) : order.slice();
    var groups = keep.map(function (id, k) {
      var nm = opts.anonymize ? 'Project ' + (k + 1) : (names.get(id) || id);
      if (nm.length > 26) nm = nm.slice(0, 25) + '…';
      return { id: id, name: nm, color: PALETTE[k % PALETTE.length], n: 0, human: 0 };
    });
    var other = null;
    if (keep.length < order.length) { other = { id: '\u0000other', name: 'Other', color: PALETTE[5], n: 0, human: 0 }; groups.push(other); }
    var gmap = new Map(); groups.forEach(function (g) { gmap.set(g.id, g); });
    agents.forEach(function (x) { x.g = gmap.get(x.group) || other; x.g.n++; if (opts.anonymize) x.label = ''; });

    var linkMap = new Map(), a2a = 0;
    (data.links || []).forEach(function (l) {
      var p = agents.get(String(l.a)), q = agents.get(String(l.b)), n = +l.n || 0;
      if (!p || !q || p === q || n <= 0) return;
      var key = p.id < q.id ? p.id + '\u0001' + q.id : q.id + '\u0001' + p.id;
      var e = linkMap.get(key);
      if (!e) linkMap.set(key, e = { a: p, b: q, n: 0 });
      e.n += n; p.msgs += n; q.msgs += n; a2a += n;
    });
    var human = 0, auto = 0;
    (data.human || []).forEach(function (h) { var t = agents.get(String(h.to)); var n = +h.n || 0; if (t && n > 0) { t.human += n; t.g.human += n; human += n; } });
    (data.auto || []).forEach(function (h) { var t = agents.get(String(h.to)); var n = +h.n || 0; if (t && n > 0) { t.auto += n; auto += n; } });

    var list = Array.from(agents.values());
    var roots = list.filter(function (x) { return !x.parent; });
    return {
      agents: list, roots: roots, groups: groups, links: Array.from(linkMap.values()),
      stats: { agents: list.length, threads: roots.length, subagents: list.length - roots.length, a2a: a2a, human: human, auto: auto },
      window: data.window || {}
    };
  }

  /* A copy that is safe to save or share: known fields only, ids renumbered,
   * and (unless names are asked for) project names replaced and labels blanked. */
  function clean(data, opts) {
    opts = opts || {};
    var m = prepare(data, { anonymize: !opts.names, maxGroups: 1e9 });
    var gid = new Map(), aid = new Map();
    m.groups.forEach(function (g, k) { gid.set(g, 'g' + k); });
    m.agents.forEach(function (a, k) { aid.set(a, 'a' + k); });
    var byId = new Map(); m.agents.forEach(function (a) { byId.set(a.id, a); });
    var w = data.window || {};
    return {
      window: { label: String(w.label || '').slice(0, 60), days: +w.days || 0 },
      groups: m.groups.map(function (g) { return { id: gid.get(g), name: g.name }; }),
      agents: m.agents.map(function (a) { return { id: aid.get(a), parent: a.parent ? aid.get(byId.get(a.parent)) : null, group: gid.get(a.g), label: a.label, weight: a.weight }; }),
      links: m.links.map(function (l) { return { a: aid.get(l.a), b: aid.get(l.b), n: l.n }; }),
      human: m.agents.filter(function (a) { return a.human; }).map(function (a) { return { to: aid.get(a), n: a.human }; }),
      auto: m.agents.filter(function (a) { return a.auto; }).map(function (a) { return { to: aid.get(a), n: a.auto }; })
    };
  }

  /* ---------- 2. layout: sizes, then an open web of hubs with clouds of subagents ---------- */
  function sizes(model, area) {
    var n = model.agents.length, rmin = 2, rmax = 60;
    function total(k) {
      var s = 0;
      for (var i = 0; i < n; i++) { var r = Math.min(rmax, Math.max(rmin, k * Math.sqrt(model.agents[i].weight))); s += r * r; }
      return s * Math.PI;
    }
    var lo = 0.001, hi = 400;
    for (var it = 0; it < 50; it++) { var mid = (lo + hi) / 2; if (total(mid) > area) hi = mid; else lo = mid; }
    model.agents.forEach(function (x) { x.r = Math.min(rmax, Math.max(rmin, lo * Math.sqrt(x.weight))); });
  }
  function spreadOf(kids) { return Math.min(320, 20 + 13 * Math.sqrt(kids)); }

  function simulate(model, box, seed) {
    var rand = rng(seed), nodes = model.agents, n = nodes.length, i, j, x;
    var cy = (box.y0 + box.y1) / 2, bh = box.y1 - box.y0;
    var byId = new Map(); nodes.forEach(function (a) { byId.set(a.id, a); });
    nodes.forEach(function (a) { a.p = a.parent ? byId.get(a.parent) : null; a.depth = 0; });
    nodes.forEach(function (a) { var d = 0, q = a; while (q.p && d < 64) { q = q.p; d++; } a.depth = d; });
    var order = nodes.slice().sort(function (p, q) { return p.depth - q.depth || q.r - p.r; });
    nodes.forEach(function (a) {
      a.reach = a.r + (a.kids ? 8 + spreadOf(a.kids) * 0.8 : 5);
      if (a.p) a.ring = a.p.r + a.r + 7 + Math.sqrt(rand()) * spreadOf(a.p.kids);
      a.pad = a.p ? (a.r > 8 ? 5 : 3) : 8;
    });
    var yoff = [0, -0.1, 0.1, 0.2, -0.2, 0.26];
    model.groups.forEach(function (g, k) { g.ay = cy + yoff[Math.min(k, yoff.length - 1)] * bh; });
    var first = new Map();
    order.forEach(function (a) {
      var ang = rand() * Math.PI * 2;
      if (!a.p) {
        var lead = first.get(a.g);
        if (!lead) { first.set(a.g, a); a.x = a.g.ax; a.y = a.g.ay; }
        else { var k = lead.reach * 0.7 + a.reach * 0.6 + rand() * 60; a.x = a.g.ax + Math.cos(ang) * k; a.y = a.g.ay + Math.sin(ang) * k; }
      } else { a.x = a.p.x + Math.cos(ang) * a.ring; a.y = a.p.y + Math.sin(ang) * a.ring; }
    });
    var roots = nodes.filter(function (a) { return !a.p; });
    var sorted = nodes.slice();
    function collide(strength) {
      sorted.sort(function (p, q) { return (p.x - p.r) - (q.x - q.r); });
      for (i = 0; i < n; i++) {
        var a = sorted[i], right = a.x + a.r + a.pad;
        for (j = i + 1; j < n; j++) {
          var b = sorted[j];
          if (b.x - b.r - b.pad > right) break;
          var dx = b.x - a.x, dy = b.y - a.y, need = a.r + b.r + Math.max(a.pad, b.pad);
          if (Math.abs(dy) >= need) continue;
          var d2 = dx * dx + dy * dy;
          if (d2 >= need * need) continue;
          var d = Math.sqrt(d2);
          if (d < 0.01) { dx = rand() - 0.5; dy = rand() - 0.5; d = Math.sqrt(dx * dx + dy * dy) || 0.01; }
          var push = (need - d) * strength, ma = a.r * a.r, mb = b.r * b.r, wa = mb / (ma + mb), wb = ma / (ma + mb);
          a.x -= dx / d * push * wa; a.y -= dy / d * push * wa; b.x += dx / d * push * wb; b.y += dy / d * push * wb;
        }
      }
    }
    var ITER = n > 6000 ? 140 : n > 2500 ? 200 : 300;
    for (var it = 0; it < ITER; it++) {
      var t = 0.3 + 0.7 * (1 - it / ITER);
      for (i = 0; i < n; i++) { nodes[i].mx = 0; nodes[i].my = 0; }
      // threads: stay under their block, keep clear of each other's clouds
      for (i = 0; i < roots.length; i++) {
        x = roots[i];
        x.mx += (x.g.ax - x.x) * 0.03 * t; x.my += (x.g.ay - x.y) * 0.02 * t;
      }
      for (i = 0; i < roots.length; i++) {
        for (j = i + 1; j < roots.length; j++) {
          var p = roots[i], q = roots[j], dx = q.x - p.x, dy = q.y - p.y, d = Math.sqrt(dx * dx + dy * dy) || 0.01;
          var need = (p.reach + q.reach) * 0.66 + 14;
          if (d >= need) continue;
          var push = (need - d) * 0.25, mp = p.reach * p.reach, mq = q.reach * q.reach;
          p.mx -= dx / d * push * mq / (mp + mq); p.my -= dy / d * push * mq / (mp + mq);
          q.mx += dx / d * push * mp / (mp + mq); q.my += dy / d * push * mp / (mp + mq);
        }
      }
      // parents first, so a cloud travels with its hub
      for (i = 0; i < n; i++) {
        x = order[i];
        if (x.p) {
          x.mx += x.p.mx; x.my += x.p.my;
          var ddx = x.p.x - x.x, ddy = x.p.y - x.y, dd = Math.sqrt(ddx * ddx + ddy * ddy) || 0.01;
          var f = (dd - x.ring) / dd * 0.09 * t; x.mx += ddx * f; x.my += ddy * f;
        }
        x.x += x.mx; x.y += x.my;
      }
      collide(0.5);
      for (i = 0; i < n; i++) {
        x = nodes[i];
        x.x = Math.min(box.x1 - x.r - 2, Math.max(box.x0 + x.r + 2, x.x));
        x.y = Math.min(box.y1 - x.r - 2, Math.max(box.y0 + x.r + 2, x.y));
      }
    }
    for (it = 0; it < 30; it++) collide(0.9);
    nodes.forEach(function (a) { a.x = Math.min(box.x1 - a.r - 1, Math.max(box.x0 + a.r + 1, a.x)); });
  }

  /* ---------- 3. render ---------- */
  function defaultTitle(s, w) {
    return fmt(s.agents) + ' agents worked for one person' + (w && w.days ? ' in ' + w.days + ' days' : '');
  }
  function defaultSubtitle(s) {
    var t = 'Each circle is one of ' + fmt(s.agents) + ' agents: ' + fmt(s.threads) + ' threads and the ' + fmt(s.subagents) +
      ' subagents they started, sized by how much work it did. Grey lines show messages between agents (' + fmt(s.a2a) + ' in total)';
    t += s.human ? ', while green lines show the ' + fmt(s.human) + ' prompts typed by hand.' : '.';
    return t;
  }

  function render(data, opts) {
    opts = opts || {};
    var model = prepare(data, opts), s = model.stats, o = [], A = function (x) { o.push(x); };
    var rand = rng((opts.seed || 7) + 101);
    var title = opts.title || defaultTitle(s, model.window);
    var sub = opts.subtitle || defaultSubtitle(s);
    var tLines = wrap(title, 36, W - 2 * M - 40, 3, false), sLines = wrapBalanced(sub, 19, W - 2 * M - 60, 4);
    var y = 34 + tLines.length * 44;
    var subY = y + 26; y = subY + (sLines.length - 1) * 28;
    var blockY = y + 78, blockH = 24;
    var bodyTop = blockY + blockH + 96, bodyH = opts.bodyHeight || 1010, bodyBot = bodyTop + bodyH;
    var hasAuto = s.auto > 0;
    var box = { x0: M - 14, x1: W - M + 14, y0: bodyTop, y1: bodyBot };
    // top blocks: one per group, width by prompts typed into it; the biggest group sits in the middle
    var gs = model.groups, labelSize = 19;
    var slots = [];
    gs.forEach(function (g, k) { if (k % 2) slots.unshift(g); else slots.push(g); });
    if (gs.length % 2 === 0) slots.reverse();
    var lw = slots.map(function (g) { return textW(g.name, labelSize, false) + 8; });
    var innerW = W - 2 * M, gap = 30, minB = 22;
    var fixed = lw.reduce(function (p, q) { return p + q + 10; }, 0) + gap * (slots.length - 1);
    var totalP = slots.reduce(function (p, g) { return p + Math.max(g.human, 1); }, 0);
    var room = Math.max(0, innerW - fixed - minB * slots.length) * 0.55;
    slots.forEach(function (g) { g.bw = minB + room * Math.max(g.human, 1) / totalP; });
    var used = fixed + slots.reduce(function (p, g) { return p + g.bw; }, 0);
    var spread = slots.length > 1 ? Math.max(0, innerW - used) / (slots.length - 1) : 0, bx = M + (slots.length > 1 ? 0 : (innerW - used) / 2);
    slots.forEach(function (g, k) {
      g.bx = bx; g.ax = Math.min(W - M - 150, Math.max(M + 150, bx + g.bw / 2)) * 0.8 + (W / 2) * 0.2;
      bx += g.bw + 10 + lw[k] + gap + spread;
    });

    var nA = model.agents.length, fill = nA < 40 ? 0.07 : nA < 400 ? 0.1 : 0.13;
    sizes(model, (box.x1 - box.x0) * bodyH * fill);
    simulate(model, box, opts.seed || 7);
    // fit the page to the web: no bare band above or below it
    var top = Infinity, bot = -Infinity;
    model.agents.forEach(function (a) { top = Math.min(top, a.y - a.r); bot = Math.max(bot, a.y + a.r); });
    var shift = bodyTop + 4 - top;
    model.agents.forEach(function (a) { a.y += shift; });
    bodyBot = Math.max(bot + shift + 30, bodyTop + (hasAuto ? 330 : 220));
    var legendY = bodyBot + 54, H = legendY + 36 + 78;

    A('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + W + ' ' + H + '" width="' + W + '" height="' + H + '" font-family="' + FONT + '" role="img" aria-label="' + esc(title) + '">');
    A('<rect width="' + W + '" height="' + H + '" fill="' + C.paper + '"/>');
    tLines.forEach(function (l, k) { A('<text x="' + M + '" y="' + (62 + k * 44) + '" font-size="36" font-weight="500" letter-spacing="-0.4" fill="' + C.ink + '">' + esc(l) + '</text>'); });
    sLines.forEach(function (l, k) { A('<text x="' + M + '" y="' + (subY + k * 28) + '" font-size="19" fill="' + C.mute + '">' + esc(l) + '</text>'); });
    if (opts.mark) A('<text x="' + (W - M) + '" y="62" text-anchor="end" font-size="15" font-weight="600" letter-spacing="0.6" fill="' + C.greenText + '">' + esc(opts.mark) + '</text>');
    slots.forEach(function (g) {
      A('<rect x="' + f1(g.bx) + '" y="' + blockY + '" width="' + f1(g.bw) + '" height="' + blockH + '" fill="' + C.green + '"/>');
      A('<text x="' + f1(g.bx + g.bw + 10) + '" y="' + (blockY + 18) + '" font-size="' + labelSize + '" fill="' + C.greenText + '">' + esc(g.name) + '</text>');
    });

    // automation box (bottom-left) and its lines
    var ab = null;
    if (hasAuto) {
      ab = { x: M - 10, y: bodyBot - 116, w: 176, h: 116 };
      model.agents.forEach(function (a) {
        if (!a.auto) return;
        var k = Math.min(10, Math.max(1, Math.round(Math.sqrt(a.auto))));
        for (var q = 0; q < k; q++) {
          var sy = ab.y + 8 + rand() * (ab.h - 16), ex = a.x, ey = a.y, c1x = ab.x + ab.w + 80 + rand() * 120;
          A('<path d="M' + f1(ab.x + ab.w) + ' ' + f1(sy) + 'C' + f1(c1x) + ' ' + f1(sy) + ' ' + f1(ex - 60) + ' ' + f1(ey + 90) + ' ' + f1(ex) + ' ' + f1(ey) + '" fill="none" stroke="' + C.tan + '" stroke-width="' + f1(0.8 + rand() * 0.6) + '" opacity="0.6"/>');
        }
      });
    }

    // grey: messages between agents (thin first, thick on top)
    var links = model.links.slice().sort(function (p, q) { return p.n - q.n; });
    var thinPath = [];
    links.forEach(function (l) {
      var a = l.a, b = l.b, dx = b.x - a.x, dy = b.y - a.y, d = Math.sqrt(dx * dx + dy * dy) || 1;
      var bend = (rand() - 0.5) * (l.n <= 3 ? 0.1 : 0.3) * d, mx = (a.x + b.x) / 2 - dy / d * bend, my = (a.y + b.y) / 2 + dx / d * bend;
      var w = l.n <= 3 ? 0.6 : Math.min(14, 0.5 + 0.9 * Math.sqrt(l.n));
      var p = 'M' + f1(a.x) + ' ' + f1(a.y) + 'Q' + f1(mx) + ' ' + f1(my) + ' ' + f1(b.x) + ' ' + f1(b.y);
      if (w < 1) thinPath.push(p);
      else A('<path d="' + p + '" fill="none" stroke="' + C.thick + '" stroke-width="' + f1(w) + '" opacity="' + Math.min(0.85, 0.22 + w * 0.075).toFixed(2) + '" stroke-linecap="round"/>');
    });
    if (thinPath.length) o.splice(o.length - (links.length - thinPath.length), 0, '<path d="' + thinPath.join('') + '" fill="none" stroke="#bfc5d2" stroke-width="0.6" opacity="0.95"/>');

    // green: prompts typed by hand, fanned from the group's block
    var fan = [];
    model.agents.forEach(function (a) {
      if (!a.human) return;
      var g = a.g, k = Math.min(16, Math.max(1, Math.round(1.6 * Math.sqrt(a.human))));
      for (var q = 0; q < k; q++) {
        var sx = g.bx + (g.bw <= 24 ? g.bw / 2 : 2 + rand() * (g.bw - 4)), y0 = blockY + blockH;
        var ex = a.x + (rand() - 0.5) * a.r * 0.9, ey = a.y - a.r * 0.2;
        var w = 0.9 + rand() * Math.min(0.9, Math.sqrt(a.human) * 0.05);
        fan.push('<path d="M' + f1(sx) + ' ' + y0 + 'C' + f1(sx) + ' ' + f1(y0 + (ey - y0) * 0.5) + ' ' + f1(ex) + ' ' + f1(y0 + (ey - y0) * 0.45) + ' ' + f1(ex) + ' ' + f1(ey) + '" fill="none" stroke="' + C.green + '" stroke-width="' + f1(w) + '" opacity="0.4"/>');
      }
    });
    A(fan.join(''));

    // circles, small ones first
    var circles = model.agents.slice().sort(function (p, q) { return p.r - q.r; });
    circles.forEach(function (a) {
      A('<circle cx="' + f1(a.x) + '" cy="' + f1(a.y) + '" r="' + f1(a.r) + '" fill="' + a.g.color + '" stroke="#fff" stroke-width="' + (a.r > 5 ? 1.5 : 0.8) + '"/>');
    });

    // labels: inside big circles, beside the next most important ones
    var placed = [], big = model.agents.slice().sort(function (p, q) { return q.r - p.r; });
    var outside = [];
    big.forEach(function (a) {
      if (!a.label) return;
      if (a.r >= 28) {
        var maxLines = a.r > 34 ? 4 : a.r > 28 ? 3 : 2, done = false;
        for (var size = Math.min(19, Math.max(11, a.r * 0.3)); size >= 11 && !done; size -= 0.75) {
          for (var nl = 1; nl <= maxLines && !done; nl++) {
            var lines = wrap(a.label, size, a.r * (nl === 1 ? 1.7 : nl === 2 ? 1.55 : 1.35), 9, false);
            if (lines.length > nl) continue;
            var ok = lines.every(function (l, k) {
              var off = Math.abs((k - (lines.length - 1) / 2) * size * 1.16) + size * 0.5;
              return off < a.r - 3 && textW(l, size) <= 2 * Math.sqrt(a.r * a.r - off * off) - 6;
            });
            if (!ok) continue;
            var y0 = a.y - (lines.length - 1) * size * 0.58 + size * 0.34;
            lines.forEach(function (l, k) { A('<text x="' + f1(a.x) + '" y="' + f1(y0 + k * size * 1.16) + '" text-anchor="middle" font-size="' + f1(size) + '" fill="#fff">' + esc(l) + '</text>'); });
            placed.push([a.x - a.r, a.y - a.r, a.x + a.r, a.y + a.r]);
            done = true;
          }
        }
        if (done) return;
      }
      outside.push(a);
    });
    var budget = opts.labels == null ? 45 : opts.labels;
    outside.sort(function (p, q) { return (q.parent ? 0 : 1e6) + q.r * q.r + q.msgs - ((p.parent ? 0 : 1e6) + p.r * p.r + p.msgs); });
    var obstacles = model.agents.filter(function (a) { return a.r >= 7; });
    outside.slice(0, budget).forEach(function (a) {
      var size = 14, lines = wrap(a.label, size, 176, 2, false), lh = size * 1.18;
      var w = Math.max.apply(null, lines.map(function (l) { return textW(l, size); })) + 4, h = lines.length * lh;
      var must = !a.parent && (a.kids >= 3 || a.r >= 12), best = null, g = a.r + 5, e = a.r * 0.72 + 4;
      var cands = [
        ['start', a.x + g, a.y - h / 2], ['end', a.x - g, a.y - h / 2], ['middle', a.x, a.y + g - 1], ['middle', a.x, a.y - g - h + 1],
        ['start', a.x + e, a.y + e - 4], ['end', a.x - e, a.y + e - 4], ['start', a.x + e, a.y - e - h + 4], ['end', a.x - e, a.y - e - h + 4],
        ['start', a.x + g + 14, a.y - h / 2], ['end', a.x - g - 14, a.y - h / 2], ['middle', a.x, a.y + g + 14], ['middle', a.x, a.y - g - h - 14]
      ];
      for (var c = 0; c < cands.length; c++) {
        var anc = cands[c][0], lx = cands[c][1], top = cands[c][2];
        var bx0 = anc === 'middle' ? lx - w / 2 : anc === 'start' ? lx : lx - w, bb = [bx0, top, bx0 + w, top + h];
        if (bb[0] < 4 || bb[2] > W - 4 || bb[1] < bodyTop - 40 || bb[3] > bodyBot + 34) continue;
        var score = c * 0.05;
        placed.forEach(function (p) { if (!(bb[2] < p[0] || bb[0] > p[2] || bb[3] < p[1] || bb[1] > p[3])) score += 10; });
        obstacles.forEach(function (q) {
          if (q === a) return;
          var qx = Math.min(Math.max(q.x, bb[0]), bb[2]), qy = Math.min(Math.max(q.y, bb[1]), bb[3]);
          var ddx = q.x - qx, ddy = q.y - qy;
          if (ddx * ddx + ddy * ddy < q.r * q.r) score += q.r > 16 ? 6 : 1;
        });
        if (!best || score < best.score) best = { score: score, anc: anc, lx: lx, top: top, bb: bb };
        if (score < 1) break;
      }
      if (!best || (best.score >= 1 && !must) || best.score >= 10) return;
      placed.push(best.bb);
      lines.forEach(function (l, k) {
        A('<text x="' + f1(best.lx) + '" y="' + f1(best.top + size * 0.86 + k * lh) + '" text-anchor="' + best.anc + '" font-size="' + size + '" fill="' + C.ink + '" stroke="#fff" stroke-width="4" stroke-linejoin="round" paint-order="stroke">' + esc(l) + '</text>');
      });
    });

    if (ab) {
      A('<rect x="' + ab.x + '" y="' + ab.y + '" width="' + ab.w + '" height="' + ab.h + '" rx="6" fill="' + C.box + '" stroke="' + C.boxLine + '"/>');
      ['Scheduled tasks', 'and', 'notifications'].forEach(function (l, k) { A('<text x="' + (ab.x + ab.w / 2) + '" y="' + (ab.y + 42 + k * 21) + '" text-anchor="middle" font-size="16" fill="' + C.ink + '">' + l + '</text>'); });
    }

    // legend
    var lx = M + 4;
    gs.forEach(function (g) {
      var t = g.name + ' (' + fmt(g.n) + ')';
      A('<circle cx="' + f1(lx + 8) + '" cy="' + (legendY - 6) + '" r="8" fill="' + g.color + '"/><text x="' + f1(lx + 24) + '" y="' + legendY + '" font-size="17" fill="' + C.ink + '">' + esc(t) + '</text>');
      lx += 24 + textW(t, 17) + 30;
    });
    var ly = legendY + 36; lx = M;
    function lineKey(color, w, text) {
      A('<path d="M' + f1(lx) + ' ' + (ly - 6) + 'h30" stroke="' + color + '" stroke-width="' + w + '" stroke-linecap="round"/><text x="' + f1(lx + 40) + '" y="' + ly + '" font-size="17" fill="' + C.ink + '">' + esc(text) + '</text>');
      lx += 40 + textW(text, 17) + 34;
    }
    lineKey(C.thick, 3, 'Messages between agents');
    if (s.human) lineKey(C.green, 3, 'Prompts typed by hand');
    if (hasAuto) lineKey(C.tan, 3, 'Scheduled tasks and notifications');
    A('<text x="' + M + '" y="' + (H - 26) + '" font-size="15" fill="' + C.greenText + '">' + esc(model.window.label || '') + '</text>');
    if (opts.credit !== false) A('<text x="' + (W - M) + '" y="' + (H - 26) + '" text-anchor="end" font-size="15" fill="' + C.greenText + '">' + esc(opts.credit || 'agent-swarm-graph') + '</text>');
    A('</svg>');
    return { svg: o.join(''), width: W, height: H, stats: s, groups: gs.map(function (g) { return { name: g.name, agents: g.n, prompts: g.human }; }), title: title, subtitle: sub };
  }

  /* ---------- 4. reader for Claude Code session files ----------
   * Layout on disk:  <project>/<session>.jsonl
   *                  <project>/<session>/subagents/agent-<id>.jsonl  (+ .meta.json)
   * Keeps counts, days, the last part of each project folder's name, session titles and the short
   * description of each subagent's task. Never keeps the body of a message or any tool output.
   */
  function claudeReader() {
    var agents = new Map(), toolOwner = new Map(), metas = new Map(), DAY = 86400000;
    var MAIN = /^(?:.*\/)?([^\/]+)\/([^\/]+)\.jsonl$/, SUB = /^(?:.*\/)?([^\/]+)\/([^\/]+)\/subagents\/(agent-[^\/]+)\.(jsonl|meta\.json)$/;
    function wants(rel) {
      rel = rel.replace(/\\/g, '/');
      if (SUB.test(rel)) return true;
      var m = MAIN.exec(rel);
      return !!m && rel.indexOf('/subagents/') < 0 && rel.indexOf('/tool-results/') < 0;
    }
    function agentFor(rel) {
      rel = rel.replace(/\\/g, '/');
      var m = SUB.exec(rel), key, a;
      if (m) { key = m[1] + '/' + m[2] + '/' + m[3]; a = agents.get(key); if (!a) agents.set(key, a = blank(key, m[1], m[1] + '/' + m[2], true)); return a; }
      m = MAIN.exec(rel); if (!m) return null;
      key = m[1] + '/' + m[2]; a = agents.get(key); if (!a) agents.set(key, a = blank(key, m[1], null, false));
      return a;
    }
    function blank(key, proj, session, sub) { return { key: key, proj: proj, session: session, sub: sub, days: new Map(), title: '', cwd: '', toolUseId: null }; }
    function bump(a, ts, slot) {
      var t = Date.parse(ts); if (!(t > 0)) return;
      var d = Math.floor(t / DAY), row = a.days.get(d); if (!row) a.days.set(d, row = [0, 0, 0]);
      row[slot]++;
    }
    function isText(c) {
      if (typeof c === 'string') return c;
      if (Array.isArray(c) && c.length && c.every(function (b) { return b && b.type === 'text'; })) return String(c[0].text || '');
      return null;
    }
    function line(a, text) {
      if (text.length < 2) return;
      var o;
      if (text.charCodeAt(1) === 34 && text.lastIndexOf('{"type":"', 0) === 0) {
        var end = text.indexOf('"', 9), type = text.slice(9, end);
        if (type !== 'custom-title' && type !== 'agent-name' && type !== 'summary' && type !== 'user' && type !== 'assistant') return;
      }
      try { o = JSON.parse(text); } catch (e) { return; }
      if (!o || typeof o !== 'object') return;
      if (o.type === 'custom-title') { if (o.customTitle) a.title = String(o.customTitle); return; }
      if (o.type === 'agent-name') { if (o.agentName && !a.title) a.title = String(o.agentName); return; }
      if (o.type === 'summary') { if (o.summary && !a.title) a.title = String(o.summary); return; }
      if (o.cwd && !a.cwd) a.cwd = String(o.cwd);
      if (o.type === 'assistant') {
        bump(a, o.timestamp, 0);
        var c = o.message && o.message.content;
        if (Array.isArray(c)) for (var i = 0; i < c.length; i++) {
          var b = c[i];
          if (b && b.type === 'tool_use' && (b.name === 'Agent' || b.name === 'Task') && b.id) toolOwner.set(b.id, a);
        }
      } else if (o.type === 'user') {
        if (o.isMeta || o.isCompactSummary) return;
        var t = isText(o.message && o.message.content);
        if (t == null) return;
        var head = t.slice(0, 40);
        if (head.indexOf('<local-command') === 0 || head.indexOf('<system-reminder') === 0) return;
        var auto = head.indexOf('<task-notification') === 0 || o.promptSource === 'system' || (o.origin && typeof o.origin === 'object' && o.origin.kind);
        bump(a, o.timestamp, auto ? 2 : 1);
      }
    }
    function addFile(rel, text) {
      rel = rel.replace(/\\/g, '/');
      var a = agentFor(rel); if (!a) return;
      if (/\.meta\.json$/.test(rel)) { try { var m = JSON.parse(text); if (m && m.toolUseId) a.toolUseId = String(m.toolUseId); if (m && m.description) a.title = String(m.description); } catch (e) {} return; }
      var start = 0, n = text.length;
      while (start < n) { var nl = text.indexOf('\n', start); if (nl < 0) nl = n; line(a, text.slice(start, nl)); start = nl + 1; }
    }
    function open(rel) {
      var a = agentFor(rel);
      return { line: function (t) { if (a) line(a, t); } };
    }
    // last part of the folder path; a home folder is named after the account, so call it Home
    function baseName(p) {
      p = String(p);
      if (/^(\/Users|\/home)\/[^\/]+\/?$/.test(p) || /^[A-Za-z]:[\\\/]Users[\\\/][^\\\/]+[\\\/]?$/.test(p) || p === '/root') return 'Home';
      var parts = p.split(/[\\\/]/).filter(Boolean); return parts.length ? parts[parts.length - 1] : '';
    }
    function dirName(d) { return /^-(Users|home)-[^-]+$/.test(d) || /^[A-Za-z]--Users-[^-]+$/.test(d) ? 'Home' : (d.replace(/^-+/, '').split('-').pop() || 'project'); }
    function finish(opts) {
      opts = opts || {};
      var now = opts.now || Date.now(), days = opts.days == null ? 30 : +opts.days;
      var today = Math.floor(now / DAY), from = days > 0 ? today - days + 1 : -Infinity, lo = Infinity, hi = -Infinity;
      var list = [], groups = new Map(), idOf = new Map(), k = 0;
      agents.forEach(function (a) {
        var turns = 0, prompts = 0, autos = 0;
        a.days.forEach(function (row, d) { if (d >= from && d <= today + 1) { turns += row[0]; prompts += row[1]; autos += row[2]; if (d < lo) lo = d; if (d > hi) hi = d; } });
        if (!turns) return;
        a.turns = turns; a.prompts = prompts; a.autos = autos; idOf.set(a, 'a' + (k++)); list.push(a);
      });
      var mains = new Map(); list.forEach(function (a) { if (!a.sub) mains.set(a.key, a); });
      var out = { window: {}, groups: [], agents: [], links: [], human: [], auto: [] };
      list.forEach(function (a) {
        var parent = null;
        if (a.sub) {
          var owner = a.toolUseId && toolOwner.get(a.toolUseId);
          parent = owner && idOf.has(owner) && owner !== a ? owner : mains.get(a.session) || null;
        }
        var main = a.sub ? mains.get(a.session) : a, name = baseName((main && main.cwd) || a.cwd) || dirName(a.proj);
        if (!groups.has(a.proj)) groups.set(a.proj, name);
        out.agents.push({ id: idOf.get(a), parent: parent ? idOf.get(parent) : null, group: a.proj, label: a.title || '', weight: a.turns });
        if (a.sub) { if (parent) out.links.push({ a: idOf.get(parent), b: idOf.get(a), n: a.prompts + 1 }); }
        else { if (a.prompts) out.human.push({ to: idOf.get(a), n: a.prompts }); if (a.autos) out.auto.push({ to: idOf.get(a), n: a.autos }); }
      });
      var gid = new Map(), gi = 0;
      groups.forEach(function (name, proj) { gid.set(proj, 'g' + (gi++)); out.groups.push({ id: gid.get(proj), name: name }); });
      out.agents.forEach(function (x) { x.group = gid.get(x.group); });
      function label(d) { var dt = new Date(d * DAY + DAY / 2); return ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][dt.getUTCMonth()] + ' ' + dt.getUTCDate(); }
      if (list.length) {
        var a0 = days > 0 ? from : lo, a1 = days > 0 ? today : hi;
        out.window = { label: label(a0) + ' – ' + label(a1) + ', ' + new Date(a1 * DAY + DAY / 2).getUTCFullYear(), days: a1 - a0 + 1 };
      }
      return out;
    }
    return { wants: wants, addFile: addFile, open: open, finish: finish };
  }

  return { render: render, prepare: prepare, clean: clean, claudeReader: claudeReader, version: '0.1.0' };
});
