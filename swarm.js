/*
 * agent-swarm-graph: draws a network map of AI agent activity.
 * One file, no dependencies. Works in a browser (window.Swarm) and in Node (require).
 * Nothing in this file makes a network request.
 *
 * Data format (see README): {
 *   window: { label, days },
 *   groups: [{ id, name }],
 *   agents: [{ id, parent, group, label, weight, model }],   model is optional: the model's id, any maker
 *   links:  [{ a, b, n }],        messages between two agents
 *   human:  [{ to, n }],          prompts a person typed
 *   auto:   [{ to, n }]           optional: scheduled tasks and notifications
 *   daily:  [{ day, agents, turns, human, agent, auto }]   optional: the same totals for each day (day is YYYY-MM-DD, UTC)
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
  /* how every picture starts: the page-wide drawing on white paper */
  function svgOpen(H, title) {
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + W + ' ' + H + '" width="' + W + '" height="' + H + '" font-family="' + FONT + '" role="img" aria-label="' + esc(title) + '">' +
      '<rect width="' + W + '" height="' + H + '" fill="' + C.paper + '"/>';
  }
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

  /* A model's id as the tools record it, from any maker. Only the last part of a path-like id is kept
   * (a cloud deployment id can carry an account number before it), and anything unusual is dropped. */
  function modelId(m) {
    m = m == null ? '' : String(m).trim();
    if (!m || m.length > 200 || m.charAt(0) === '<') return '';
    m = m.replace(/\[[^\]]*\]$/, '').replace(/^.*\//, '').replace(/^(?:[a-z]{2,6}\.)?(?:anthropic|openai|google|meta|mistral|amazon|cohere|deepseek|xai)\./i, '').replace(/(?:-v\d+)?:\d+$/, '');
    return /^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/.test(m) ? m : '';
  }
  /* claude-opus-5-5 -> Opus 5.5, gpt-6.2-sol -> GPT 6.2 Sol: no list of known models to go out of date */
  function modelName(id) {
    var parts = String(id).split(/[-_]+/).filter(function (p) { return p && !/^\d{6,8}$/.test(p) && p !== 'latest'; });
    if (parts.length > 1 && /^claude$/i.test(parts[0])) parts.shift();
    var out = [];
    parts.forEach(function (p) {
      var last = out[out.length - 1];
      if (/^\d+$/.test(p) && last && /^\d+(\.\d+)*$/.test(last)) out[out.length - 1] = last + '.' + p;
      else out.push(/^(gpt|glm|llm|oss)$/i.test(p) ? p.toUpperCase() : /^[a-z]{2,}$/.test(p) ? p.charAt(0).toUpperCase() + p.slice(1) : p);
    });
    return out.join(' ') || String(id);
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
        label: x.label ? String(x.label) : '', weight: Math.max(1, +x.weight || 1), kids: 0, msgs: 0, human: 0, auto: 0,
        model: opts.models === false ? '' : modelId(x.model)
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

    // models, most agents first; an agent counts under the model that did most of its work
    var mcount = new Map(), unknown = 0;   // by display name, so two dated ids of one model count together
    agents.forEach(function (x) {
      x.mname = x.model ? modelName(x.model) : '';
      if (x.mname) mcount.set(x.mname, (mcount.get(x.mname) || 0) + 1); else unknown++;
    });
    var models = Array.from(mcount.keys()).sort(function (p, q) { return mcount.get(q) - mcount.get(p) || (p < q ? -1 : 1); })
      .map(function (nm) { return { name: nm, n: mcount.get(nm), color: PALETTE[5] }; });
    var byModel = opts.colorBy === 'model' && models.length > 0, swatches = groups;
    if (byModel) {
      // the five most used models get a colour each; the rest, and agents whose model is not recorded, are grey
      var top = models.slice(0, 5), rest = models.slice(5), mcolor = new Map();
      top.forEach(function (m, k) { m.color = PALETTE[k]; mcolor.set(m.name, m.color); });
      swatches = top.map(function (m) { return { name: m.name, n: m.n, color: m.color }; });
      var restN = rest.reduce(function (p, m) { return p + m.n; }, 0);
      if (rest.length || unknown) swatches.push({ name: !unknown ? rest.length + ' other models' : !rest.length ? 'Model not recorded' : 'Other models and not recorded', n: restN + unknown, color: PALETTE[5] });
      agents.forEach(function (x) { x.color = mcolor.get(x.mname) || PALETTE[5]; });
    } else agents.forEach(function (x) { x.color = x.g.color; });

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
      models: models, unknownModel: unknown, swatches: swatches, byModel: byModel,
      stats: { agents: list.length, threads: roots.length, subagents: list.length - roots.length, a2a: a2a, human: human, auto: auto, models: models.length },
      window: data.window || {}
    };
  }

  var MAX_DAYS = 370;   // the day-by-day totals kept in a saved copy: a year and a little
  function count(n) { n = Math.round(+n); return n > 0 && n < 1e9 ? n : 0; }
  /* A copy that is safe to save or share: known fields only, ids renumbered,
   * and (unless names are asked for) project names replaced and labels blanked. */
  function clean(data, opts) {
    opts = opts || {};
    var m = prepare(data, { anonymize: !opts.names, maxGroups: 1e9, models: opts.models });
    var gid = new Map(), aid = new Map();
    m.groups.forEach(function (g, k) { gid.set(g, 'g' + k); });
    m.agents.forEach(function (a, k) { aid.set(a, 'a' + k); });
    var byId = new Map(); m.agents.forEach(function (a) { byId.set(a.id, a); });
    var w = data.window || {};
    return {
      window: { label: String(w.label || '').slice(0, 60), days: +w.days || 0 },
      groups: m.groups.map(function (g) { return { id: gid.get(g), name: g.name }; }),
      agents: m.agents.map(function (a) { var r = { id: aid.get(a), parent: a.parent ? aid.get(byId.get(a.parent)) : null, group: gid.get(a.g), label: a.label, weight: a.weight }; if (a.model) r.model = a.model; return r; }),
      links: m.links.map(function (l) { return { a: aid.get(l.a), b: aid.get(l.b), n: l.n }; }),
      human: m.agents.filter(function (a) { return a.human; }).map(function (a) { return { to: aid.get(a), n: a.human }; }),
      auto: m.agents.filter(function (a) { return a.auto; }).map(function (a) { return { to: aid.get(a), n: a.auto }; }),
      daily: (Array.isArray(data.daily) ? data.daily : []).filter(function (x) { return x && /^\d{4}-\d\d-\d\d$/.test(x.day); }).slice(-MAX_DAYS)
        .map(function (x) { return { day: x.day, agents: count(x.agents), turns: count(x.turns), human: count(x.human), agent: count(x.agent), auto: count(x.auto) }; }),
      sources: (Array.isArray(data.sources) ? data.sources : []).slice(0, 12).map(function (x) { return { tool: String(x.tool || '').slice(0, 24), agents: +x.agents || 0, accounts: +x.accounts || 0 }; })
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
    // one line (two at most) naming every model, unless the circles are already coloured by model
    var mText = '', mLines = [];
    if (model.models.length && !model.byModel) {
      mText = 'Models: ' + model.models.slice(0, 12).map(function (m) { return m.name + ' (' + fmt(m.n) + ')'; }).join(' · ');
      if (model.models.length > 12) mText += ' · ' + (model.models.length - 12) + ' more';
      if (model.unknownModel) mText += ' · not recorded (' + fmt(model.unknownModel) + ')';
      mLines = wrap(mText, 16, W - 2 * M, 2, false);
    }
    // the colour key, wrapped onto a second row when it does not fit
    var keyRows = [[]], kx = M + 4;
    model.swatches.forEach(function (g) {
      var t = g.name + ' (' + fmt(g.n) + ')', w = 24 + textW(t, 17), row = keyRows[keyRows.length - 1];
      if (kx + w > W - M && row.length) { keyRows.push(row = []); kx = M + 4; }
      row.push({ x: kx, t: t, color: g.color }); kx += w + 30;
    });
    var legendY = bodyBot + 54, keysH = (keyRows.length - 1) * 30, H = legendY + keysH + 36 + 78 + (mLines.length ? 8 + mLines.length * 24 : 0);

    A(svgOpen(H, title));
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
      A('<circle cx="' + f1(a.x) + '" cy="' + f1(a.y) + '" r="' + f1(a.r) + '" fill="' + a.color + '" stroke="#fff" stroke-width="' + (a.r > 5 ? 1.5 : 0.8) + '"/>');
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
    keyRows.forEach(function (row, r) {
      row.forEach(function (k) {
        A('<circle cx="' + f1(k.x + 8) + '" cy="' + (legendY + r * 30 - 6) + '" r="8" fill="' + k.color + '"/><text x="' + f1(k.x + 24) + '" y="' + (legendY + r * 30) + '" font-size="17" fill="' + C.ink + '">' + esc(k.t) + '</text>');
      });
    });
    var ly = legendY + keysH + 36, lx = M;
    function lineKey(color, w, text) {
      A('<path d="M' + f1(lx) + ' ' + (ly - 6) + 'h30" stroke="' + color + '" stroke-width="' + w + '" stroke-linecap="round"/><text x="' + f1(lx + 40) + '" y="' + ly + '" font-size="17" fill="' + C.ink + '">' + esc(text) + '</text>');
      lx += 40 + textW(text, 17) + 34;
    }
    lineKey(C.thick, 3, 'Messages between agents');
    if (s.human) lineKey(C.green, 3, 'Prompts typed by hand');
    if (hasAuto) lineKey(C.tan, 3, 'Scheduled tasks and notifications');
    mLines.forEach(function (l, k) { A('<text x="' + M + '" y="' + (ly + 38 + k * 24) + '" font-size="16" fill="' + C.mute + '">' + esc(l) + '</text>'); });
    A('<text x="' + M + '" y="' + (H - 26) + '" font-size="15" fill="' + C.greenText + '">' + esc(model.window.label || '') + '</text>');
    if (opts.credit !== false) A('<text x="' + (W - M) + '" y="' + (H - 26) + '" text-anchor="end" font-size="15" fill="' + C.greenText + '">' + esc(opts.credit || 'agent-swarm-graph') + '</text>');
    A('</svg>');
    return { svg: o.join(''), width: W, height: H, stats: s, groups: gs.map(function (g) { return { name: g.name, agents: g.n, prompts: g.human }; }),
      models: model.models.map(function (m) { return { name: m.name, agents: m.n }; }), unknownModel: model.unknownModel, title: title, subtitle: sub };
  }

  /* ---------- 4. charts: the same counts as bars and areas, in the look of the map ---------- */
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function dayLabel(day) { return MONTHS[+day.slice(5, 7) - 1] + ' ' + (+day.slice(8, 10)); }
  function pct(part, whole) { return whole > 0 ? Math.round(100 * part / whole) : 0; }
  function plural(n, word) { return fmt(n) + ' ' + word + (Math.round(n) === 1 ? '' : 's'); }
  /* a round number at or above v, and how many equal steps to it give whole-number gridlines */
  function axisTop(v) {
    if (!(v > 0)) return { top: 1, steps: 1 };
    var p = Math.pow(10, Math.floor(Math.log(v) / Math.LN10 + 1e-9)), f = v / p, top = p * 10, steps = 5;
    [[1, 4], [1.5, 3], [2, 4], [2.5, 5], [3, 3], [4, 4], [5, 5], [6, 3], [8, 4], [10, 5]].some(function (c) {
      if (c[0] < f - 1e-9 || (p < 10 && c[0] % 1)) return false;
      top = c[0] * p; steps = c[1]; return true;
    });
    if (top % steps) steps = [5, 2, 1].filter(function (n) { return top % n === 0; })[0];
    return { top: top, steps: steps };
  }
  /* the days as they will be drawn: one per day, or one per week when there are too many days to show */
  function buckets(daily) {
    var days = (Array.isArray(daily) ? daily : []).filter(function (x) { return x && /^\d{4}-\d\d-\d\d$/.test(x.day); })
      .map(function (x) { return { day: x.day, agents: count(x.agents), turns: count(x.turns), human: count(x.human), agent: count(x.agent), auto: count(x.auto) }; })
      .sort(function (p, q) { return p.day < q.day ? -1 : p.day > q.day ? 1 : 0; }).slice(-MAX_DAYS);
    if (days.length <= 92) return { rows: days, weekly: false };
    var rows = [];
    days.forEach(function (x, k) {
      if (k % 7 === 0) rows.push({ day: x.day, agents: 0, turns: 0, human: 0, agent: 0, auto: 0 });
      var r = rows[rows.length - 1];
      r.agents = Math.max(r.agents, x.agents); r.turns += x.turns; r.human += x.human; r.agent += x.agent; r.auto += x.auto;
    });
    return { rows: rows, weekly: true };
  }
  /* the title, the subtitle and the foot of a chart; returns where its body goes */
  function frame(title, sub, bodyH, opts, windowLabel) {
    var tLines = wrap(title, 36, W - 2 * M - 40, 2, false), sLines = wrapBalanced(sub, 19, W - 2 * M - 60, 3);
    var subY = 34 + tLines.length * 44 + 26, top = subY + (sLines.length - 1) * 28 + 52, H = top + bodyH + 70, o = [];
    o.push(svgOpen(H, title));
    tLines.forEach(function (l, k) { o.push('<text x="' + M + '" y="' + (62 + k * 44) + '" font-size="36" font-weight="500" letter-spacing="-0.4" fill="' + C.ink + '">' + esc(l) + '</text>'); });
    sLines.forEach(function (l, k) { o.push('<text x="' + M + '" y="' + (subY + k * 28) + '" font-size="19" fill="' + C.mute + '">' + esc(l) + '</text>'); });
    o.push('<text x="' + M + '" y="' + (H - 26) + '" font-size="15" fill="' + C.greenText + '">' + esc(windowLabel || '') + '</text>');
    if (opts.credit !== false) o.push('<text x="' + (W - M) + '" y="' + (H - 26) + '" text-anchor="end" font-size="15" fill="' + C.greenText + '">' + esc(opts.credit || 'agent-swarm-graph') + '</text>');
    return { o: o, top: top, H: H, title: title };
  }
  function done(id, name, f) { f.o.push('</svg>'); return { id: id, name: name, title: f.title, svg: f.o.join(''), width: W, height: f.H }; }
  /* gridlines with their numbers down the left side */
  function gridY(o, x0, x1, y0, y1, ax, label) {
    for (var k = 0; k <= ax.steps; k++) {
      var y = y1 - (y1 - y0) * k / ax.steps;
      o.push('<path d="M' + x0 + ' ' + f1(y) + 'H' + x1 + '" stroke="' + (k ? '#e4e7ec' : C.boxLine) + '" stroke-width="1"/>');
      o.push('<text x="' + (x0 - 10) + '" y="' + f1(y + 5) + '" text-anchor="end" font-size="15" fill="' + C.mute + '">' + esc(label(ax.top * k / ax.steps)) + '</text>');
    }
  }
  /* about eight dates along the bottom */
  function datesX(o, rows, xOf, y) {
    var every = Math.max(1, Math.ceil(rows.length / 8));
    rows.forEach(function (r, k) { if (k % every === 0) o.push('<text x="' + f1(xOf(k)) + '" y="' + y + '" text-anchor="middle" font-size="15" fill="' + C.mute + '">' + esc(dayLabel(r.day)) + '</text>'); });
  }

  function chartDaily(b, model, opts) {
    var rows = b.rows, peak = 0, turns = 0;
    rows.forEach(function (r) { peak = Math.max(peak, r.agents); turns += r.turns; });
    if (!rows.length || !peak) return null;
    var f = frame('Up to ' + plural(peak, 'agent') + ' worked on a single day',
      'Agents that took at least one turn on each day' + (b.weekly ? ', shown as the busiest day of each week' : '') + '. Over the whole period ' + plural(model.stats.agents, 'agent') + ' took ' + plural(turns, 'turn') + '.',
      360, opts, model.window.label);
    var x0 = M + 60, x1 = W - M, y0 = f.top, y1 = f.top + 320, ax = axisTop(peak), step = (x1 - x0) / rows.length, bw = Math.max(1, Math.min(46, step * 0.74));
    gridY(f.o, x0, x1, y0, y1, ax, fmt);
    rows.forEach(function (r, k) {
      var h = (y1 - y0) * r.agents / ax.top;
      if (h > 0) f.o.push('<rect x="' + f1(x0 + step * (k + 0.5) - bw / 2) + '" y="' + f1(y1 - h) + '" width="' + f1(bw) + '" height="' + f1(h) + '" fill="' + PALETTE[0] + '"/>');
    });
    datesX(f.o, rows, function (k) { return x0 + step * (k + 0.5); }, y1 + 26);
    return done('daily', 'Agents each day', f);
  }

  function chartSteering(b, model, opts) {
    var rows = b.rows, span = b.weekly ? 4 : 7, tot = { human: 0, agent: 0, auto: 0 };
    rows.forEach(function (r) { tot.human += r.human; tot.agent += r.agent; tot.auto += r.auto; });
    var all = tot.human + tot.agent + tot.auto;
    if (rows.length < 3 || !all) return null;
    var f = frame(tot.agent >= tot.human ? 'Other agents sent ' + pct(tot.agent, all) + '% of the messages these agents received' : 'A person typed ' + pct(tot.human, all) + '% of the messages these agents received',
      'Share of the messages agents received, by who sent them, over a rolling ' + span + (b.weekly ? ' weeks' : ' days') + '.', 404, opts, model.window.label);
    var x0 = M + 60, x1 = W - M, y0 = f.top, y1 = f.top + 320, last = [1, 0, 0], pts = [];
    rows.forEach(function (r, k) {
      var h = 0, a = 0, u = 0;
      for (var j = Math.max(0, k - span + 1); j <= k; j++) { h += rows[j].human; a += rows[j].agent; u += rows[j].auto; }
      var sum = h + a + u;
      if (sum) last = [h / sum, a / sum, u / sum];
      else if (!k) last = [tot.human / all, tot.agent / all, tot.auto / all];
      pts.push(last);
    });
    var xOf = function (k) { return x0 + (x1 - x0) * k / (rows.length - 1); };
    function band(lo, hi, color) {   // lo and hi give the share below and at the top of the band
      var d = pts.map(function (p, k) { return (k ? 'L' : 'M') + f1(xOf(k)) + ' ' + f1(y1 - (y1 - y0) * hi(p)); }).join('');
      for (var k = pts.length - 1; k >= 0; k--) d += 'L' + f1(xOf(k)) + ' ' + f1(y1 - (y1 - y0) * lo(pts[k]));
      f.o.push('<path d="' + d + 'Z" fill="' + color + '"/>');
    }
    band(function () { return 0; }, function (p) { return p[0]; }, C.green);
    band(function (p) { return p[0]; }, function (p) { return p[0] + p[1]; }, C.thin);
    band(function (p) { return p[0] + p[1]; }, function () { return 1; }, C.tan);
    for (var g = 0; g <= 4; g++) {
      var y = y1 - (y1 - y0) * g / 4;
      f.o.push('<path d="M' + x0 + ' ' + f1(y) + 'H' + x1 + '" stroke="' + (g ? '#ffffff' : C.boxLine) + '" stroke-opacity="' + (g ? 0.55 : 1) + '" stroke-width="1"/>');
      f.o.push('<text x="' + (x0 - 10) + '" y="' + f1(y + 5) + '" text-anchor="end" font-size="15" fill="' + C.mute + '">' + (g * 25) + '%</text>');
    }
    datesX(f.o, rows, xOf, y1 + 26);
    var lx = x0, ly = y1 + 66;
    [[C.green, 'Typed by hand', tot.human], [C.thin, 'From other agents', tot.agent], [C.tan, 'Scheduled tasks and notifications', tot.auto]].forEach(function (k) {
      if (!k[2]) return;
      var t = k[1] + ' (' + fmt(k[2]) + ')';
      f.o.push('<rect x="' + f1(lx) + '" y="' + (ly - 14) + '" width="16" height="16" fill="' + k[0] + '"/><text x="' + f1(lx + 24) + '" y="' + ly + '" font-size="17" fill="' + C.ink + '">' + esc(t) + '</text>');
      lx += 24 + textW(t, 17) + 34;
    });
    return done('steering', 'Who steers', f);
  }

  function chartModels(model, opts) {
    var by = new Map(), all = 0;
    model.agents.forEach(function (a) {
      var k = a.mname || '', r = by.get(k); if (!r) by.set(k, r = { name: k, turns: 0, agents: 0 });
      r.turns += a.weight; r.agents++; all += a.weight;
    });
    var named = Array.from(by.values()).filter(function (r) { return r.name; }).sort(function (p, q) { return q.turns - p.turns || (p.name < q.name ? -1 : 1); });
    if (!named.length) return null;
    var rows = named.slice(0, 8), rest = named.slice(8), none = by.get('');
    if (rest.length) rows.push(rest.reduce(function (p, r) { p.turns += r.turns; p.agents += r.agents; return p; }, { name: plural(rest.length, 'other model'), turns: 0, agents: 0, grey: true }));
    if (none) rows.push({ name: 'Model not recorded', turns: none.turns, agents: none.agents, grey: true });
    var top = named[0], rowH = 46;
    var f = frame(named.length === 1 && !none ? 'Every agent ran on ' + top.name : top.name + ' took ' + pct(top.turns, all) + '% of the turns',
      'Share of all turns taken, by the model each agent mostly ran on. ' + plural(model.stats.agents, 'agent') + ' on ' + plural(named.length, 'model') + '.', rows.length * rowH + 8, opts, model.window.label);
    var nameW = Math.min(330, Math.max.apply(null, rows.map(function (r) { return textW(r.name, 18); })) + 16), x0 = M + nameW, x1 = W - M - 250, max = Math.max.apply(null, rows.map(function (r) { return r.turns; }));
    rows.forEach(function (r, k) {
      var y = f.top + k * rowH, w = Math.max(2, (x1 - x0) * r.turns / max);
      f.o.push('<text x="' + (x0 - 12) + '" y="' + (y + 24) + '" text-anchor="end" font-size="18" fill="' + C.ink + '">' + esc(r.name) + '</text>');
      f.o.push('<rect x="' + x0 + '" y="' + (y + 4) + '" width="' + f1(w) + '" height="30" fill="' + (r.grey ? PALETTE[5] : PALETTE[0]) + '"/>');
      f.o.push('<text x="' + f1(x0 + w + 10) + '" y="' + (y + 24) + '" font-size="17" fill="' + C.mute + '">' + pct(r.turns, all) + '% · ' + esc(plural(r.agents, 'agent')) + '</text>');
    });
    return done('models', 'By model', f);
  }

  function chartFanout(model, opts) {
    var kids = new Map(), byId = new Map();
    model.agents.forEach(function (a) { byId.set(a.id, a); });
    model.roots.forEach(function (r) { kids.set(r, 0); });
    model.agents.forEach(function (a) {
      if (!a.parent) return;
      var q = a, hops = 0;
      while (q.parent && hops++ < 64) q = byId.get(q.parent);
      if (kids.has(q)) kids.set(q, kids.get(q) + 1);
    });
    if (!kids.size) return null;
    var bins = [[0, 0, 'None'], [1, 4, '1–4'], [5, 9, '5–9'], [10, 19, '10–19'], [20, 49, '20–49'], [50, 99, '50–99'], [100, Infinity, '100 or more']].map(function (x) { return { lo: x[0], hi: x[1], label: x[2], n: 0 }; });
    var most = 0, wide = 0;
    kids.forEach(function (n) { most = Math.max(most, n); if (n >= 20) wide++; bins.forEach(function (x) { if (n >= x.lo && n <= x.hi) x.n++; }); });
    var f = frame(most ? 'The busiest thread started ' + plural(most, 'subagent') : 'No thread started a subagent',
      'Threads by how many subagents they started, counting the subagents of subagents. ' + fmt(wide) + ' of ' + plural(kids.size, 'thread') + ' started 20 or more.', 380, opts, model.window.label);
    var x0 = M + 60, x1 = W - M, y0 = f.top + 10, y1 = f.top + 310, ax = axisTop(Math.max.apply(null, bins.map(function (x) { return x.n; }))), step = (x1 - x0) / bins.length, bw = step * 0.62;
    gridY(f.o, x0, x1, y0, y1, ax, fmt);
    bins.forEach(function (x, k) {
      var cx = x0 + step * (k + 0.5), h = (y1 - y0) * x.n / ax.top;
      if (x.n) f.o.push('<rect x="' + f1(cx - bw / 2) + '" y="' + f1(y1 - h) + '" width="' + f1(bw) + '" height="' + f1(h) + '" fill="' + PALETTE[1] + '"/>');
      if (x.n) f.o.push('<text x="' + f1(cx) + '" y="' + f1(y1 - h - 8) + '" text-anchor="middle" font-size="16" fill="' + C.ink + '">' + fmt(x.n) + '</text>');
      f.o.push('<text x="' + f1(cx) + '" y="' + (y1 + 26) + '" text-anchor="middle" font-size="16" fill="' + C.mute + '">' + esc(x.label) + '</text>');
    });
    f.o.push('<text x="' + f1((x0 + x1) / 2) + '" y="' + (y1 + 56) + '" text-anchor="middle" font-size="16" fill="' + C.mute + '">Subagents started by one thread</text>');
    return done('fanout', 'Fan-out', f);
  }

  /* charts(data, opts) -> [{ id, name, title, svg, width, height }]. They show counts and model names
   * only, never a project name or a thread title. The two over time need data.daily and are left out
   * without it. opts.models === false leaves out the chart by model. */
  function charts(data, opts) {
    opts = opts || {};
    var model = prepare(data, { anonymize: true, models: opts.models }), b = buckets(data.daily);
    return [chartDaily(b, model, opts), chartSteering(b, model, opts), chartModels(model, opts), chartFanout(model, opts)].filter(Boolean);
  }

  /* ---------- 5. reader for session files ----------
   * Understands three layouts, told apart by file path, from as many folders and accounts as you add:
   *   Claude Code   <project>/<session>.jsonl  and  <project>/<session>/subagents/agent-<id>.jsonl (+ .meta.json)
   *   Codex         sessions/YYYY/MM/DD/rollout-<time>-<id>.jsonl
   *   Antigravity   brain/<id>/.system_generated/logs/transcript.jsonl
   * Keeps counts, days, the model's id, the last part of each project folder's name, session titles and
   * the short description of each subagent's task. Never keeps the body of a message or any tool output.
   */
  var TOOLS = { claude: 'Claude Code', codex: 'Codex', antigravity: 'Antigravity' };
  function sessionReader() {
    var agents = new Map(), toolOwner = new Map(), DAY = 86400000, accounts = new Map();
    var SUB = /(?:^|\/)([^\/]+)\/([^\/]+)\/subagents\/agent-([^\/]+)\.(jsonl|meta\.json)$/;
    var CODEX = /(?:^|\/)rollout-[^\/]*?([0-9a-fA-F]{8}-[0-9a-fA-F-]{27})\.jsonl$/;
    var ANTI = /(?:^|\/)(?:([^\/]+)\/[^\/]+\/)?brain\/([^\/]+)\/\.system_generated\/logs\/transcript\.jsonl$/;
    var MAIN = /(?:^|\/)([^\/]+)\/([^\/]+)\.jsonl$/;
    function norm(rel) { return String(rel).replace(/\\/g, '/'); }
    function classify(rel) {
      var m;
      if ((m = SUB.exec(rel))) return { tool: 'claude', sub: true, proj: m[1], session: m[2], native: m[3], meta: m[4] !== 'jsonl' };
      if ((m = CODEX.exec(rel))) return { tool: 'codex', native: m[1].toLowerCase() };
      if ((m = ANTI.exec(rel))) return { tool: 'antigravity', native: m[2], acct: m[1] || '' };
      if (/\/(\.system_generated|chunks|tool-results|subagents|memory)\//.test('/' + rel) || /(^|\/)history\.jsonl$/.test(rel)) return null;
      if ((m = MAIN.exec(rel))) return { tool: 'claude', sub: false, proj: m[1], session: m[2], native: m[2] };
      return null;
    }
    function wants(rel) { return !!classify(norm(rel)); }
    function account(tool, id) {
      if (!id) return -1;
      var k = tool + ':' + id; if (!accounts.has(k)) accounts.set(k, accounts.size);
      return accounts.get(k);
    }
    function agentFor(rel) {
      var c = classify(norm(rel)); if (!c) return null;
      var key = c.tool + ':' + (c.sub ? c.session + '/' : '') + c.native, a = agents.get(key);
      if (!a) {
        a = { key: key, tool: c.tool, sub: !!c.sub, proj: c.proj || '', session: c.sub ? 'claude:' + c.session : null, native: c.native,
          days: new Map(), title: '', cwd: '', toolUseId: null, acct: -1, spawned: false, parentNative: null, files: new Set(), models: new Map() };
        if (c.acct) a.acct = account(c.tool, c.acct);
        agents.set(key, a);
      }
      return { a: a, c: c };
    }
    function bump(a, ts, slot) {
      var t = Date.parse(ts); if (!(t > 0)) return;
      var d = Math.floor(t / DAY), row = a.days.get(d); if (!row) a.days.set(d, row = [0, 0, 0]);
      row[slot]++;
    }
    function note(a, m) { m = modelId(m); if (m) a.models.set(m, (a.models.get(m) || 0) + 1); }
    function mainModel(list) {   // the model that took the most turns across these files
      var sum = new Map(), best = '', bn = 0;
      list.forEach(function (a) { a.models.forEach(function (n, m) { sum.set(m, (sum.get(m) || 0) + n); }); });
      sum.forEach(function (n, m) { if (n > bn || (n === bn && m < best)) { best = m; bn = n; } });
      return best;
    }
    /* The opening words of a message a person or a program sent to the agent, or null when the line is not
     * such a message (a tool's result). A prompt may carry pictures or files beside its words, or be a
     * picture alone, so only a tool result rules a line out. */
    function isText(c) {
      if (typeof c === 'string') return c;
      if (!Array.isArray(c) || !c.length) return null;
      var words = null;
      for (var i = 0; i < c.length; i++) {
        var b = c[i];
        if (!b || b.type === 'tool_result') return null;
        if (b.type === 'text' && words == null) words = String(b.text || '');
      }
      return words == null ? '' : words;
    }
    // Lines Claude Code writes into the conversation itself, in the person's place
    var NOT_A_PROMPT = ['<local-command', '<system-reminder', '[Request interrupted', 'This session is being continued from a previous'];
    var CLAUDE_TYPES = { 'custom-title': 1, 'agent-name': 1, summary: 1, user: 1, assistant: 1, 'session-owner': 1 };
    function claudeLine(a, text) {
      var o;
      if (text.charCodeAt(1) === 34 && text.lastIndexOf('{"type":"', 0) === 0) {
        if (!CLAUDE_TYPES[text.slice(9, text.indexOf('"', 9))]) return;
      }
      try { o = JSON.parse(text); } catch (e) { return; }
      if (!o || typeof o !== 'object') return;
      if (o.type === 'custom-title') { if (o.customTitle) a.title = String(o.customTitle); return; }
      if (o.type === 'agent-name') { if (o.agentName && !a.title) a.title = String(o.agentName); return; }
      if (o.type === 'summary') { if (o.summary && !a.title) a.title = String(o.summary); return; }
      if (o.type === 'session-owner') { if (o.accountUuid) a.acct = account('claude', o.accountUuid); return; }
      if (o.cwd && !a.cwd) a.cwd = String(o.cwd);
      if (o.type === 'assistant') {
        bump(a, o.timestamp, 0);
        if (o.message && o.message.model) note(a, o.message.model);
        var c = o.message && o.message.content;
        if (Array.isArray(c)) for (var i = 0; i < c.length; i++) {
          var b = c[i];
          if (b && b.type === 'tool_use' && (b.name === 'Agent' || b.name === 'Task') && b.id) toolOwner.set(b.id, a);
        }
      } else if (o.type === 'user') {
        if (o.isMeta || o.isCompactSummary) return;
        var t = isText(o.message && o.message.content);
        if (t == null) return;
        var head = t.slice(0, 60);
        if (NOT_A_PROMPT.some(function (p) { return head.indexOf(p) === 0; })) return;
        /* Who sent it. Claude Code marks a message with where it came from: an origin whose kind is "human"
         * is a person; any other origin (a finished task, another agent, a plugin, a continued plan) is not.
         * Files without an origin say it with promptSource, where only "system" is not a person. */
        var from = o.origin && typeof o.origin === 'object' ? o.origin.kind : null;
        var auto = head.indexOf('<task-notification') === 0 || (from ? from !== 'human' : o.promptSource === 'system');
        bump(a, o.timestamp, auto ? 2 : 1);
      }
    }
    var CODEX_HEAD = /^\{"timestamp":"[^"]*","type":"([a-z_]+)"/, CODEX_WORK = { function_call: 1, custom_tool_call: 1, local_shell_call: 1 };
    function codexLine(a, text) {
      var m = CODEX_HEAD.exec(text.slice(0, 90)), o;
      if (m && m[1] !== 'response_item' && m[1] !== 'event_msg' && m[1] !== 'session_meta' && m[1] !== 'turn_context') return;
      try { o = JSON.parse(text); } catch (e) { return; }
      var p = o && o.payload; if (!p || typeof p !== 'object') return;
      if (o.type === 'turn_context') { if (p.model) note(a, p.model); return; }
      if (o.type === 'session_meta') {
        if (p.cwd && !a.cwd) a.cwd = String(p.cwd);
        if (p.creator_account_id) a.acct = account('codex', p.creator_account_id);
        var src = p.source, spawn = src && typeof src === 'object' && src.subagent && src.subagent.thread_spawn;
        if (spawn && spawn.parent_thread_id) a.parentNative = String(spawn.parent_thread_id).toLowerCase();
        if (p.thread_source === 'subagent' || (src && typeof src === 'object' && src.subagent)) a.spawned = true;
      } else if (o.type === 'response_item') {
        if ((p.type === 'message' && p.role === 'assistant') || CODEX_WORK[p.type]) bump(a, o.timestamp, 0);
      } else if (o.type === 'event_msg' && p.type === 'task_started') bump(a, o.timestamp, 1);
    }
    function antiLine(a, text) {
      var o; try { o = JSON.parse(text); } catch (e) { return; }
      if (!o || typeof o !== 'object') return;
      if (o.type === 'USER_INPUT') bump(a, o.created_at, 1);
      else if (o.source === 'MODEL' && o.status === 'DONE') { bump(a, o.created_at, 0); if (o.model) note(a, o.model); }
    }
    function lineFn(tool) { return tool === 'claude' ? claudeLine : tool === 'codex' ? codexLine : antiLine; }
    // one file is read once, even if its folder is added twice
    function claim(rel) {
      var r = agentFor(rel); if (!r) return null;
      var tag = r.c.meta ? 'meta' : 'log'; if (r.a.files.has(tag)) return null;
      r.a.files.add(tag); return r;
    }
    function addFile(rel, text) {
      var r = claim(rel); if (!r) return;
      var a = r.a;
      if (r.c.meta) { try { var m = JSON.parse(text); if (m && m.toolUseId) a.toolUseId = String(m.toolUseId); if (m && m.description) a.title = String(m.description); } catch (e) {} return; }
      var fn = lineFn(a.tool), start = 0, n = text.length;
      while (start < n) { var nl = text.indexOf('\n', start); if (nl < 0) nl = n; if (nl - start > 1) fn(a, text.slice(start, nl)); start = nl + 1; }
    }
    function open(rel) {
      var r = claim(rel);
      if (!r || r.c.meta) return { line: function () {} };
      var fn = lineFn(r.a.tool), a = r.a;
      return { line: function (t) { if (t.length > 1) fn(a, t); } };
    }
    // last part of the folder path; a home folder is named after the account, so call it Home
    function baseName(p) {
      p = String(p);
      if (/^(\/Users|\/home)\/[^\/]+\/?$/.test(p) || /^[A-Za-z]:[\\\/]Users[\\\/][^\\\/]+[\\\/]?$/.test(p) || p === '/root') return 'Home';
      var parts = p.split(/[\\\/]/).filter(Boolean); return parts.length ? parts[parts.length - 1] : '';
    }
    function dirName(d) { return /^-(Users|home)-[^-]+$/.test(d) || /^[A-Za-z]--Users-[^-]+$/.test(d) ? 'Home' : (d.replace(/^-+/, '').split('-').pop() || 'project'); }

    /* finish({ days, now, overlay }) -> data in the documented format.
     * overlay (optional) comes from an orchestrator's own records, for example T3 Code:
     *   { threads: [{ id, parent, group, title, natives: [session ids], weight, human, auto, tool, model }], links: [{ a, b, n }] }
     * A thread in the overlay stands in for the session files it names, so nothing is counted twice,
     * and the overlay says who started whom and which prompts a person typed. */
    function finish(opts) {
      opts = opts || {};
      var now = opts.now || Date.now(), days = opts.days == null ? 30 : +opts.days;
      var today = Math.floor(now / DAY), from = days > 0 ? today - days + 1 : -Infinity, lo = Infinity, hi = -Infinity;
      var live = [];
      agents.forEach(function (a) {
        var turns = 0, prompts = 0, autos = 0;
        a.days.forEach(function (row, d) { if (d >= from && d <= today + 1) { turns += row[0]; prompts += row[1]; autos += row[2]; if (d < lo) lo = d; if (d > hi) hi = d; } });
        a.turns = turns; a.prompts = prompts; a.autos = autos; a.merged = null;
        if (turns) live.push(a);
      });
      var byNative = new Map(); agents.forEach(function (a) { byNative.set(a.native, a); });
      var mains = new Map(); agents.forEach(function (a) { if (a.tool === 'claude' && !a.sub) mains.set('claude:' + a.native, a); });
      var nodes = [], out = { window: {}, groups: [], agents: [], links: [], human: [], auto: [], daily: [], sources: [] };
      var perTool = {}, acctSeen = {};
      function tally(tool, acct) { perTool[tool] = (perTool[tool] || 0) + 1; if (acct >= 0) (acctSeen[tool] = acctSeen[tool] || new Set()).add(acct); }

      // 1. threads the overlay knows about
      var ov = opts.overlay, tnode = new Map();
      if (ov && Array.isArray(ov.threads)) {
        ov.threads.forEach(function (t) {
          var files = (t.natives || []).map(function (id) { return byNative.get(String(id)) || byNative.get(String(id).toLowerCase()); }).filter(Boolean);
          var turns = 0, tool = null, acct = -1;
          files.forEach(function (f) { turns += f.turns; tool = tool || f.tool; if (f.acct >= 0) acct = f.acct; });
          var w = turns || +t.weight || 0;
          if (!w) return;
          var node = { id: 'a' + nodes.length, parentRef: t.parent == null ? null : String(t.parent), groupName: String(t.group || 'No project'), label: String(t.title || ''), weight: w, human: +t.human || 0, auto: +t.auto || 0,
            model: mainModel(files) || modelId(t.model) };
          nodes.push(node); tnode.set(String(t.id), node);
          files.forEach(function (f) { f.merged = node; });
          tally(tool || String(t.tool || 'other'), acct);
        });
        nodes.forEach(function (n) { var p = n.parentRef && tnode.get(n.parentRef); n.parent = p && p !== n ? p : null; });
      }
      // 2. every other session file
      var fnode = new Map();
      live.forEach(function (a) {
        if (a.merged) return;
        var node = { id: 'a' + nodes.length, parent: null, groupName: '', label: a.title || '', weight: a.turns, human: 0, auto: 0, file: a, model: mainModel([a]) };
        nodes.push(node); fnode.set(a, node); tally(a.tool, a.acct);
      });
      function nodeOf(a) { return a ? (a.merged || fnode.get(a) || null) : null; }
      fnode.forEach(function (node, a) {
        var parent = null, main = a.sub ? mains.get(a.session) : null;
        if (a.sub) { var owner = a.toolUseId && toolOwner.get(a.toolUseId); parent = nodeOf(owner && owner !== a ? owner : null) || nodeOf(main); }
        else if (a.parentNative) parent = nodeOf(byNative.get(a.parentNative));
        if (parent === node) parent = null;
        node.parent = parent;
        var home = a.sub ? main : a, name = baseName((home && home.cwd) || a.cwd) || (a.proj ? dirName(a.proj) : TOOLS[a.tool] + ' sessions');
        node.groupName = parent && parent.groupName ? parent.groupName : name;
        if (a.sub || a.spawned) { if (parent) out.links.push({ a: parent.id, b: node.id, n: a.prompts + 1 }); }
        else { node.human = a.prompts; node.auto = a.autos; }
      });
      for (var pass = 0; pass < 4; pass++) fnode.forEach(function (node) { if (node.parent && node.parent.groupName) node.groupName = node.parent.groupName; });
      if (ov && Array.isArray(ov.links)) ov.links.forEach(function (l) {
        var p = tnode.get(String(l.a)), q = tnode.get(String(l.b)), n = +l.n || 0;
        if (p && q && p !== q && n > 0) out.links.push({ a: p.id, b: q.id, n: n });
      });
      var gid = new Map();
      nodes.forEach(function (n) {
        if (!gid.has(n.groupName)) { gid.set(n.groupName, 'g' + gid.size); out.groups.push({ id: gid.get(n.groupName), name: n.groupName }); }
        var row = { id: n.id, parent: n.parent ? n.parent.id : null, group: gid.get(n.groupName), label: n.label, weight: n.weight };
        if (n.model) row.model = n.model;
        out.agents.push(row);
        if (n.human) out.human.push({ to: n.id, n: n.human });
        if (n.auto) out.auto.push({ to: n.id, n: n.auto });
      });
      Object.keys(perTool).sort().forEach(function (tool) { out.sources.push({ tool: TOOLS[tool] || (/^[A-Za-z][A-Za-z0-9 ._-]{0,23}$/.test(tool) && tool !== 'other' ? modelName(tool) : 'Other'), agents: perTool[tool], accounts: acctSeen[tool] ? acctSeen[tool].size : 0 }); });
      function label(d) { var dt = new Date(d * DAY + DAY / 2); return ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][dt.getUTCMonth()] + ' ' + dt.getUTCDate(); }
      if (nodes.length) {
        var a0 = days > 0 ? from : (lo === Infinity ? today : lo), a1 = days > 0 ? today : (hi === -Infinity ? today : hi);
        out.window = { label: label(a0) + ' – ' + label(a1) + ', ' + new Date(a1 * DAY + DAY / 2).getUTCFullYear(), days: a1 - a0 + 1 };
        /* The same activity day by day, for the charts: agents at work, turns taken, and who sent each
         * message. A subagent's prompts came from the agent that started it. Where an orchestrator's
         * records say how many of a thread's prompts a person typed, each day gets that share. */
        var rows = new Map(), sums = new Map();
        live.forEach(function (a) { var n = nodeOf(a), t = sums.get(n); if (!t) sums.set(n, t = { p: 0, u: 0 }); t.p += a.prompts; t.u += a.autos; });
        live.forEach(function (a) {
          var n = nodeOf(a), t = sums.get(n), sent = !a.merged && (a.sub || a.spawned), first = Infinity;
          var h = sent || !t.p ? 0 : Math.min(1, n.human / t.p), u = sent || !t.u ? 0 : Math.min(1, n.auto / t.u);
          a.days.forEach(function (row, d) {
            if (d < from || d > today + 1) return;
            d = Math.min(Math.max(d, a0), a1);
            var r = rows.get(d); if (!r) rows.set(d, r = { agents: new Set(), turns: 0, human: 0, agent: 0, auto: 0 });
            if (row[0]) { r.agents.add(n); r.turns += row[0]; if (d < first) first = d; }
            if (sent && !n.parent) return;
            r.human += row[1] * h; r.agent += row[1] * (1 - h); r.auto += row[2] * u;
          });
          if (sent && n.parent && first < Infinity) rows.get(first).agent += 1;   // the result it handed back
        });
        for (var dd = a0; dd <= a1; dd++) {
          var r = rows.get(dd);
          out.daily.push({ day: new Date(dd * DAY).toISOString().slice(0, 10), agents: r ? r.agents.size : 0, turns: r ? r.turns : 0, human: r ? Math.round(r.human) : 0, agent: r ? Math.round(r.agent) : 0, auto: r ? Math.round(r.auto) : 0 });
        }
      }
      return out;
    }
    return { wants: wants, addFile: addFile, open: open, finish: finish };
  }

  return { render: render, charts: charts, prepare: prepare, clean: clean, sessionReader: sessionReader, claudeReader: sessionReader, modelName: modelName, version: '0.4.1' };
});
