#!/usr/bin/env node
// Command-line version: same code as the web page, run on your own machine. Makes no network requests.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import readline from 'node:readline';
const require = createRequire(import.meta.url);
const Swarm = require('./swarm.js');

const args = process.argv.slice(2);
const opt = (name, dflt) => { const i = args.indexOf('--' + name); return i < 0 || !args[i + 1] || args[i + 1].startsWith('--') ? dflt : args[i + 1]; };
const all = (name) => args.flatMap((a, i) => (a === '--' + name && args[i + 1] && !args[i + 1].startsWith('--') ? [args[i + 1]] : []));
const flag = (name) => args.includes('--' + name);
if (flag('help') || args.length === 0) {
  console.log(`agent-swarm-graph ${Swarm.version}

Where to read from (combine freely):
  --all               Claude Code and Codex sessions in their usual places (~/.claude, ~/.codex)
  --t3 [T3 home]      everything T3 Code knows about: every account's session folder, plus T3's own
                      records of which agent started which (default home ~/.t3; needs Node 22.5+)
  --claude [folder]   one Claude Code folder (default ~/.claude/projects)
  --codex [folder]    one Codex folder (default ~/.codex/sessions)
  --dir FOLDER        any other folder of session files; repeat for more accounts
  --data FILE         a file in the documented data format
  --sample            the built-in made-up sample

Options:
  --days N            look back N days (default 30; 0 = everything)
  --out FILE          write FILE (.svg or .html; default graph.svg)
  --names             show project names and thread titles (hidden by default, for every source)
  --color model       colour the circles by model instead of by project
  --no-models         leave model names out of the picture and the saved counts
  --title TEXT        headline;  --subtitle TEXT
  --charts            also write the other views beside the picture: agents each day, who steers,
                      by model and fan-out (graph-daily.svg and so on)
  --json FILE         also save the counts as JSON (names hidden unless --names)
`);
  process.exit(0);
}

const home = os.homedir();
const expand = (p) => path.resolve(String(p).replace(/^~(?=$|[\\/])/, home).replace(/\$HOME|\$\{HOME\}/g, home));
const tilde = (p) => (p.startsWith(home) ? '~' + p.slice(home.length) : p);
const days = Number(opt('days', 30));
const DAY = 86400000;

/* Every folder T3 Code keeps sessions in: the usual homes, each account's own home from T3's
 * settings, and the provider folders T3 manages itself. */
function t3Roots(t3home) {
  const roots = [path.join(home, '.claude', 'projects'), path.join(home, '.codex', 'sessions')];
  if (process.env.CLAUDE_CONFIG_DIR) roots.push(path.join(expand(process.env.CLAUDE_CONFIG_DIR), 'projects'));
  if (process.env.CODEX_HOME) roots.push(path.join(expand(process.env.CODEX_HOME), 'sessions'));
  try {
    const settings = JSON.parse(fs.readFileSync(path.join(t3home, 'userdata', 'settings.json'), 'utf8'));
    for (const inst of Object.values(settings.providerInstances || {})) {
      const cfg = (inst && inst.config) || {};
      for (const hp of [cfg.homePath, cfg.shadowHomePath]) {
        if (!hp) continue;
        const p = expand(hp);
        roots.push(path.join(p, 'projects'), path.join(p, 'sessions'));
      }
    }
  } catch { /* no settings file: the usual homes still apply */ }
  roots.push(path.join(t3home, 'userdata', 'providers'));
  return roots;
}

/* T3 Code's own records, read-only: which thread started which, which prompts a person typed,
 * and which session files belong to each thread. Titles and counts only; never message text. */
async function t3Overlay(t3home) {
  let DatabaseSync;
  try { ({ DatabaseSync } = await import('node:sqlite')); }
  catch { console.error('Reading T3 Code\'s records needs Node 22.5 or newer. Continuing with session files only.'); return null; }
  const file = path.join(t3home, 'userdata', 'statev2.sqlite');
  if (!fs.existsSync(file)) { console.error('No T3 Code records at ' + tilde(file) + '. Continuing with session files only.'); return null; }
  const db = new DatabaseSync(file, { readOnly: true });
  const q = (sql, ...p) => db.prepare(sql).all(...p);
  const today = Math.floor(Date.now() / DAY);
  const START = days > 0 ? new Date((today - days + 1) * DAY).toISOString().slice(0, 19) : '0000';
  const projects = new Map(q('select project_id as id, title from projection_projects').map((r) => [r.id, r.title]));
  const items = new Map(q('select thread_id as id, item_count as n from orchestration_v2_projection_thread_item_counts').map((r) => [r.id, r.n]));
  const threads = new Map();
  for (const r of q(`select thread_id as id, project_id as project, title, created_at as created, default_provider as tool,
      json_extract(payload_json,'$.lineage.parentThreadId') as parent, json_extract(payload_json,'$.modelSelection.model') as model
      from orchestration_v2_projection_threads`))
    threads.set(r.id, { id: r.id, project: r.project, title: r.title || '', created: r.created || '', parent: r.parent, tool: r.tool, runs: 0, natives: [], human: 0, auto: 0, model: r.model || '', top: 0 });
  for (const r of q('select thread_id as id, count(*) as n from orchestration_v2_projection_runs where requested_at >= ? group by 1', START))
    if (threads.has(r.id)) threads.get(r.id).runs = r.n;
  // the model each thread ran on: the one most of its runs in the period used, whatever its maker
  for (const r of q(`select thread_id as id, json_extract(payload_json,'$.modelSelection.model') as model, count(*) as n
      from orchestration_v2_projection_runs where requested_at >= ? group by 1, 2`, START)) {
    const t = threads.get(r.id);
    if (t && r.model && r.n > t.top) { t.model = String(r.model); t.top = r.n; }
  }
  for (const r of q(`select thread_id as id, json_extract(payload_json,'$.nativeThreadRef.nativeId') as native from orchestration_v2_projection_provider_threads`))
    if (r.native && threads.has(r.id)) threads.get(r.id).natives.push(String(r.native));
  const subs = q(`select thread_id as parent, child_thread_id as child, status, started_at as at, json_extract(payload_json,'$.model') as model,
      json_extract(payload_json,'$.nativeTaskRef.nativeId') as native from orchestration_v2_projection_subagents`);
  for (const r of subs) {
    const t = threads.get(r.child); if (!t) continue;
    if (r.native) t.natives.push(String(r.native));
    if (r.model && !t.top) t.model = String(r.model);
  }
  const active = new Map([...threads].filter(([, t]) => t.runs || t.created >= START));
  const links = new Map();
  const link = (a, b) => { const k = a < b ? a + '\u0001' + b : b + '\u0001' + a; links.set(k, (links.get(k) || 0) + 1); };
  for (const r of q(`select thread_id as id, json_extract(payload_json,'$.createdBy') as by, json_extract(payload_json,'$.senderThreadId') as sender,
      json_extract(payload_json,'$.notification') is not null as notif, json_extract(payload_json,'$.scheduledTaskId') is not null as sched
      from orchestration_v2_projection_messages where role = 'user' and created_at >= ?`, START)) {
    const t = active.get(r.id); if (!t) continue;
    if (r.by === 'user') t.human++;
    else if (r.notif || r.sched) t.auto++;
    else if (r.sender && r.sender !== r.id && active.has(r.sender)) link(r.sender, r.id);
  }
  // a finished subagent's result going back to the thread that started it counts as one message
  for (const r of subs) if (r.status === 'completed' && r.at >= START && active.has(r.parent) && active.has(r.child)) link(r.parent, r.child);
  db.close();
  const toolName = { claudeAgent: 'claude', codex: 'codex', antigravity: 'antigravity' };
  return {
    threads: [...active.values()].map((t) => ({ id: t.id, parent: active.has(t.parent) ? t.parent : null, group: projects.get(t.project) || 'No project',
      title: t.title === 'Deleted thread' ? '' : t.title, natives: t.natives, weight: Math.max(1, items.get(t.id) || t.runs), human: t.human, auto: t.auto, tool: toolName[t.tool] || String(t.tool || 'other'), model: t.model })),
    links: [...links].map(([k, n]) => { const [a, b] = k.split('\u0001'); return { a, b, n }; }),
  };
}

async function readRoots(roots, overlay) {
  const reader = Swarm.sessionReader(), seen = new Set();
  let nFiles = 0;
  for (const root of roots) {
    let real; try { real = fs.realpathSync(root); } catch { continue; }
    if (seen.has(real)) continue; seen.add(real);
    const files = [], base = path.basename(real);
    const walk = (d, rel) => {
      let list; try { list = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
      for (const e of list) {
        const r = rel + '/' + e.name;
        if (e.isDirectory()) { if (e.name !== 'node_modules' && e.name !== 'chunks' && e.name !== 'tool-results') walk(path.join(d, e.name), r); }
        else if (reader.wants(r)) files.push(r);
      }
    };
    walk(real, base);
    for (const r of files) {
      const full = path.join(real, r.slice(base.length + 1));
      if (r.endsWith('.json')) { reader.addFile(r, fs.readFileSync(full, 'utf8')); continue; }
      const sink = reader.open(r);
      const rl = readline.createInterface({ input: fs.createReadStream(full, { encoding: 'utf8' }), crlfDelay: Infinity });
      for await (const l of rl) sink.line(l);
    }
    nFiles += files.length;
    console.error(`read ${files.length} files from ${tilde(real)}`);
  }
  if (!nFiles && !overlay) { console.error('No session files found.'); process.exit(1); }
  return reader.finish({ days, overlay });
}

let data;
if (flag('sample')) data = require('./sample/sample.js');
else if (opt('data')) data = JSON.parse(fs.readFileSync(opt('data'), 'utf8'));
else {
  const roots = [];
  let overlay = null;
  if (flag('t3')) {
    const t3home = expand(opt('t3', path.join(home, '.t3')));
    roots.push(...t3Roots(t3home));
    overlay = await t3Overlay(t3home);
  }
  if (flag('all')) {
    roots.push(path.join(home, '.claude', 'projects'), path.join(home, '.codex', 'sessions'));
    if (process.env.CLAUDE_CONFIG_DIR) roots.push(path.join(expand(process.env.CLAUDE_CONFIG_DIR), 'projects'));
    if (process.env.CODEX_HOME) roots.push(path.join(expand(process.env.CODEX_HOME), 'sessions'));
  }
  if (flag('claude')) roots.push(expand(opt('claude', path.join(home, '.claude', 'projects'))));
  if (flag('codex')) roots.push(expand(opt('codex', path.join(home, '.codex', 'sessions'))));
  for (const d of all('dir')) roots.push(expand(d));
  if (!roots.length) { console.error('Say where to read from: --all, --t3, --claude, --codex, --dir, --data or --sample. See --help.'); process.exit(2); }
  data = await readRoots(roots, overlay);
}

// Names stay hidden unless --names is given, in the picture and in the saved counts alike.
const names = flag('names') || flag('sample');
const models = !flag('no-models');
if (opt('json')) fs.writeFileSync(opt('json'), JSON.stringify(Swarm.clean(data, { names, models })));
const res = Swarm.render(data, { anonymize: !names, models, colorBy: opt('color') === 'model' ? 'model' : undefined, title: opt('title'), subtitle: opt('subtitle') });
const out = opt('out', 'graph.svg');
fs.writeFileSync(out, out.endsWith('.html')
  ? '<!doctype html><html><head><meta charset="utf-8"><title>Agent swarm graph</title></head><body style="margin:0;background:#fff">' + res.svg + '</body></html>'
  : res.svg);
if (flag('charts')) {
  const base = out.replace(/\.(svg|html)$/, '');
  for (const c of Swarm.charts(data, { models })) { fs.writeFileSync(base + '-' + c.id + '.svg', c.svg); console.log('  ' + base + '-' + c.id + '.svg: ' + c.title); }
}
for (const s of data.sources || []) console.log(`  ${s.tool}: ${s.agents} agents` + (s.accounts ? `, ${s.accounts} account${s.accounts > 1 ? 's' : ''}` : ''));
if (res.models.length) console.log('  models: ' + res.models.map((m) => `${m.name} ${m.agents}`).join(', ') + (res.unknownModel ? `, not recorded ${res.unknownModel}` : ''));
console.log(`${out}: ${res.stats.agents} agents, ${res.stats.threads} threads, ${res.stats.a2a} messages between agents, ${res.stats.human} prompts`);
