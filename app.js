/* Page logic. Reads the files you choose in this browser tab and draws the graph.
 * It makes no network requests; the page's security policy would block them anyway. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var reader = null, fixed = null, current = null;
  var state = { days: 30, names: false, byModel: false, title: '', seed: 7 };
  var folders = 0;
  var sampleMode = false;   // the made-up sample always shows its names; it never changes your own setting
  function showNames() { return sampleMode || state.names; }
  /* Codenames typed into the rename boxes, by the real name they stand in for. They live in this page only. */
  var renames = { groups: new Map(), threads: new Map(), subs: true }, listed = '', charts = [];
  function ownData() {     // any real data starts with names hidden again, and with no codenames
    sampleMode = false; state.names = false; $('names').checked = false; $('names').disabled = false;
    renames.groups.clear(); renames.threads.clear(); renames.subs = true; $('subnames').checked = true; listed = '';
  }
  function isSub(a) { return a.parent != null && a.parent !== ''; }
  /* The data with the names the person chose to show. A copy: what was read is left as it was. */
  function named(data) {
    if (sampleMode || !state.names) return data;
    var out = Object.assign({}, data);
    out.groups = (data.groups || []).map(function (g) { var n = renames.groups.get(String(g.name)); return n ? { id: g.id, name: n } : g; });
    out.agents = (data.agents || []).map(function (a) {
      if (!a.label) return a;
      var label = isSub(a) ? (renames.subs ? a.label : '') : (renames.threads.has(a.label) ? renames.threads.get(a.label) : a.label);
      return label === a.label ? a : Object.assign({}, a, { label: label });
    });
    return out;
  }
  /* One box per project and per thread title, largest first. Rebuilt only when the names change,
   * so typing in a box is never interrupted by a redraw. */
  function renameBoxes(data) {
    $('rename').hidden = sampleMode || !state.names;
    if ($('rename').hidden) return;
    var size = new Map(), weight = new Map();
    (data.agents || []).forEach(function (a) {
      size.set(String(a.group), (size.get(String(a.group)) || 0) + 1);
      if (a.label && !isSub(a)) weight.set(a.label, (weight.get(a.label) || 0) + (+a.weight || 0));
    });
    var groups = (data.groups || []).filter(function (g) { return size.get(String(g.id)); })
      .sort(function (p, q) { return size.get(String(q.id)) - size.get(String(p.id)); }).map(function (g) { return String(g.name); });
    var threads = Array.from(weight.keys()).sort(function (p, q) { return weight.get(q) - weight.get(p); }).slice(0, 200);
    var key = JSON.stringify([groups, threads]);
    if (key === listed) return;
    listed = key;
    var list = $('rename-list'); list.replaceChildren();
    function rows(heading, names, map, fallback) {
      if (!names.length) return;
      var h = document.createElement('h3'); h.textContent = heading; list.appendChild(h);
      names.forEach(function (name, k) {
        var row = document.createElement('label'), was = document.createElement('span'), box = document.createElement('input');
        row.className = 'rename-row'; was.textContent = name; was.title = name;
        box.type = 'text'; box.maxLength = 80; box.value = map.has(name) ? map.get(name) : name;
        box.addEventListener('change', function () {
          var v = box.value.trim();
          if (!v && fallback) { v = fallback(k); box.value = v; }     // a project always has some name
          if (v === name) map.delete(name); else map.set(name, v);
          draw();
        });
        row.appendChild(was); row.appendChild(box); list.appendChild(row);
      });
    }
    rows('Projects', groups, renames.groups, function (k) { return 'Project ' + (k + 1); });
    rows('Thread titles', threads, renames.threads, null);
  }
  function asSvg(text) {   // the drawing is built from escaped text; parse it as an inert SVG document, never as HTML
    return document.importNode(new DOMParser().parseFromString(text, 'image/svg+xml').documentElement, true);
  }
  /* The other views of the same counts, each with its own downloads. */
  function drawCharts(data) {
    charts = Swarm.charts(data);
    var list = $('chart-list'); list.replaceChildren();
    charts.forEach(function (c, k) {
      var fig = document.createElement('figure'), box = document.createElement('div'), row = document.createElement('div');
      fig.className = 'chart'; box.className = 'graph'; row.className = 'choices';
      box.appendChild(asSvg(c.svg));
      [['png', 'Download PNG'], ['svg', 'SVG']].forEach(function (kind) {
        var b = document.createElement('button'); b.type = 'button'; b.className = 'btn'; b.textContent = kind[1];
        b.addEventListener('click', function () { if (kind[0] === 'svg') saveSvg(charts[k], c.id); else savePng(charts[k], c.id); });
        row.appendChild(b);
      });
      fig.appendChild(box); fig.appendChild(row); list.appendChild(fig);
    });
    $('charts').hidden = !charts.length;
  }

  function status(text) { $('status').textContent = text || ''; }
  /* Two hooks for a page that builds on this one (the hosted site's Publish step). Both are events inside
   * this page: nothing is sent anywhere. "swarm:drawn" says which graph is on screen, or null for none. */
  function announce(detail) { document.dispatchEvent(new CustomEvent('swarm:drawn', { detail: detail })); }
  function num(n) { return Math.round(n).toLocaleString('en-US'); }

  function dataNow() { return reader ? reader.finish({ days: state.days }) : fixed; }

  function draw() {
    var data = dataNow();
    if (!data) return;
    if (!data.agents || !data.agents.length) {
      $('result').hidden = true; announce(null);
      status('No agent activity found in that period. Try a longer period, or check that you chose the "projects" folder.');
      return;
    }
    renameBoxes(data);
    data = named(data);
    var res = Swarm.render(data, { anonymize: !showNames(), title: state.title || undefined, seed: state.seed, colorBy: state.byModel ? 'model' : undefined });
    $('graph').replaceChildren(asSvg(res.svg));
    drawCharts(data);
    current = { svg: res.svg, width: res.width, height: res.height, data: data };
    $('result').hidden = false;
    $('namewarn').hidden = sampleMode || !state.names;
    $('days').disabled = !reader;
    var s = res.stats;
    announce({ data: data, names: showNames(), sample: sampleMode, title: state.title, seed: state.seed, byModel: state.byModel, stats: s });
    $('numbers').textContent = num(s.agents) + ' agents (' + num(s.threads) + ' threads, ' + num(s.subagents) + ' subagents), ' +
      num(s.a2a) + ' messages between agents, ' + num(s.human) + ' prompts typed' + (s.models ? ', ' + num(s.models) + (s.models === 1 ? ' model' : ' models') : '') + '.';
  }

  /* read one file as lines without holding the whole file in memory */
  function readLines(file, sink) {
    var decoder = new TextDecoder(), rd = file.stream().getReader(), buf = '';
    function pump() {
      return rd.read().then(function (r) {
        if (r.done) { buf += decoder.decode(); if (buf) sink.line(buf); return; }
        buf += decoder.decode(r.value, { stream: true });
        var start = 0, nl;
        while ((nl = buf.indexOf('\n', start)) >= 0) { sink.line(buf.slice(start, nl)); start = nl + 1; }
        buf = buf.slice(start);
        return pump();
      });
    }
    return pump();
  }

  function readFolder(files) {
    var r = reader || Swarm.sessionReader(), wanted = [], i;   // folders add up: one per tool or account
    for (i = 0; i < files.length; i++) {
      var rel = files[i].webkitRelativePath || files[i].name;
      if (r.wants(rel)) wanted.push([rel, files[i]]);
    }
    if (!wanted.length) { status('No session files were found in that folder. Open "Which folders?" for the folders to choose.'); return; }
    var bar = $('progress'); bar.hidden = false; bar.max = wanted.length; bar.value = 0;
    $('result').hidden = true;
    var k = 0;
    function next() {
      if (k >= wanted.length) {
        bar.hidden = true; reader = r; fixed = null; ownData();
        folders++; $('reset').hidden = false;
        draw();
        var found = (r.finish({ days: state.days }).sources || []).map(function (x) { return x.tool + ' ' + num(x.agents); }).join(', ');
        status('Read ' + num(wanted.length) + ' files' + (folders > 1 ? ' (' + folders + ' folders so far)' : '') + (found ? '. In this period: ' + found + ' agents' : '') + '. Add another folder for another tool or account. Nothing left this computer.');
        return;
      }
      var rel = wanted[k][0], file = wanted[k][1];
      k++; bar.value = k;
      if (k % 5 === 0 || k === 1) status('Reading file ' + num(k) + ' of ' + num(wanted.length) + '…');
      var job = /\.json$/.test(rel) ? file.text().then(function (t) { r.addFile(rel, t); }) : readLines(file, r.open(rel));
      return job.then(next, function () { return next(); });
    }
    next();
  }

  function save(blob, name) {
    var url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }

  $('folder').addEventListener('change', function (e) { if (e.target.files && e.target.files.length) readFolder(e.target.files); e.target.value = ''; });
  $('file').addEventListener('change', function (e) {
    var f = e.target.files && e.target.files[0]; if (!f) return;
    f.text().then(function (t) {
      try { fixed = JSON.parse(t); reader = null; folders = 0; $('reset').hidden = true; ownData(); status('Opened that file.'); draw(); }
      catch (err) { status('That file is not valid JSON.'); }
    });
    e.target.value = '';
  });
  $('sample').addEventListener('click', function () {
    fixed = self.SWARM_SAMPLE; reader = null; folders = 0; $('reset').hidden = true; sampleMode = true; $('names').checked = true; $('names').disabled = true;
    status('Showing made-up sample data.'); draw();
  });
  if (location.hash === '#sample') $('sample').click();
  /* The prompt is text already on this page; copying it puts it on the clipboard and nowhere else. */
  $('copy-prompt').addEventListener('click', function () {
    var text = $('agent-prompt').textContent, said = function (t) { status(t); };
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(function () { said('Prompt copied. Paste it into your agent.'); }, function () { said('Select the prompt and copy it.'); });
    else said('Select the prompt and copy it.');
  });
  $('reset').addEventListener('click', function () {
    reader = null; fixed = null; current = null; folders = 0; $('reset').hidden = true; $('result').hidden = true; ownData(); announce(null); status('Cleared. Add a folder to start again.');
  });
  /* "swarm:load" puts back a graph this page drew earlier (the hosted site uses it after a sign-in round trip). */
  document.addEventListener('swarm:load', function (e) {
    var d = e.detail;
    if (!d || !d.data) return;
    fixed = d.data; reader = null; folders = 0; $('reset').hidden = true; ownData();
    state.names = !!d.names; $('names').checked = state.names;
    state.title = String(d.title || '').slice(0, 120); $('title').value = state.title;
    state.seed = +d.seed || 7; state.byModel = !!d.byModel; $('bymodel').checked = state.byModel;
    status('Your graph is back.'); draw();
  });
  $('days').addEventListener('change', function (e) { state.days = +e.target.value; draw(); });
  $('names').addEventListener('change', function (e) { if (!sampleMode) { state.names = e.target.checked; draw(); } });
  $('subnames').addEventListener('change', function (e) { renames.subs = e.target.checked; draw(); });
  $('bymodel').addEventListener('change', function (e) { state.byModel = e.target.checked; draw(); });
  $('title').addEventListener('input', function (e) { state.title = e.target.value.trim(); draw(); });
  $('shuffle').addEventListener('click', function () { state.seed = (state.seed * 31 + 17) % 100003; draw(); });

  function saveSvg(pic, name) { save(new Blob([pic.svg], { type: 'image/svg+xml' }), 'agent-swarm-' + name + '.svg'); }
  function savePng(pic, name) {
    var url = URL.createObjectURL(new Blob([pic.svg], { type: 'image/svg+xml' })), img = new Image();
    img.onload = function () {
      var c = document.createElement('canvas'); c.width = pic.width * 2; c.height = pic.height * 2;
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      c.toBlob(function (b) { if (b) save(b, 'agent-swarm-' + name + '.png'); }, 'image/png');
    };
    img.onerror = function () { URL.revokeObjectURL(url); status('This browser could not make a PNG. Download the SVG instead.'); };
    img.src = url;
  }
  $('svg').addEventListener('click', function () { if (current) saveSvg(current, 'graph'); });
  $('json').addEventListener('click', function () {
    if (!current) return;
    var d = Swarm.clean(current.data, { names: showNames() });
    save(new Blob([JSON.stringify(d)], { type: 'application/json' }), 'agent-swarm-graph.json');
  });
  $('png').addEventListener('click', function () { if (current) savePng(current, 'graph'); });
})();
