#!/usr/bin/env node
// Command-line version: same code as the web page, run on your own machine.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import readline from 'node:readline';
const require = createRequire(import.meta.url);
const Swarm = require('./swarm.js');

const args = process.argv.slice(2);
const opt = (name, dflt) => { const i = args.indexOf('--' + name); return i < 0 ? dflt : args[i + 1]; };
const flag = (name) => args.includes('--' + name);
if (flag('help') || args.length === 0) {
  console.log(`agent-swarm-graph ${Swarm.version}

  node cli.mjs --claude [folder]     read Claude Code sessions (default ~/.claude/projects)
  node cli.mjs --data file.json      read a file in the documented data format
  node cli.mjs --sample              use the built-in sample

  --days N          look back N days (default 30; 0 = everything)   [--claude only]
  --out FILE        write FILE (.svg or .html; default graph.svg)
  --names           show project names and thread titles (hidden by default, for every source)
  --title TEXT      headline;  --subtitle TEXT
  --json FILE       also save the counts as JSON (names hidden unless --names)
`);
  process.exit(0);
}
let data;
if (flag('sample')) data = require('./sample/sample.js');
else if (opt('data')) data = JSON.parse(fs.readFileSync(opt('data'), 'utf8'));
else if (flag('claude')) {
  const next = args[args.indexOf('--claude') + 1];
  const dir = next && !next.startsWith('--') ? next : path.join(os.homedir(), '.claude', 'projects');
  const reader = Swarm.claudeReader();
  const files = [];
  const walk = (d, rel) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const r = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) walk(path.join(d, e.name), r);
      else if (reader.wants(r)) files.push(r);
    }
  };
  walk(dir, '');
  for (const r of files) {
    const full = path.join(dir, r);
    if (r.endsWith('.json')) { reader.addFile(r, fs.readFileSync(full, 'utf8')); continue; }
    const sink = reader.open(r);
    const rl = readline.createInterface({ input: fs.createReadStream(full, { encoding: 'utf8' }), crlfDelay: Infinity });
    for await (const l of rl) sink.line(l);
  }
  data = reader.finish({ days: Number(opt('days', 30)) });
} else { console.error('Give --claude, --data or --sample. See --help.'); process.exit(2); }

// Names stay hidden unless --names is given, in the picture and in the saved counts alike.
const names = flag('names') || flag('sample');
if (opt('json')) fs.writeFileSync(opt('json'), JSON.stringify(Swarm.clean(data, { names })));
const res = Swarm.render(data, { anonymize: !names, title: opt('title'), subtitle: opt('subtitle') });
const out = opt('out', 'graph.svg');
fs.writeFileSync(out, out.endsWith('.html')
  ? '<!doctype html><html><head><meta charset="utf-8"><title>Agent swarm graph</title></head><body style="margin:0;background:#fff">' + res.svg + '</body></html>'
  : res.svg);
console.log(`${out}: ${res.stats.agents} agents, ${res.stats.threads} threads, ${res.stats.a2a} messages between agents, ${res.stats.human} prompts`);
