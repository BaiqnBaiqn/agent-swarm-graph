import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const Swarm = require('../swarm.js');
const sample = require('../sample/sample.js');
const read = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');

test('draws one circle per agent', () => {
  const res = Swarm.render(sample, {});
  assert.equal((res.svg.match(/<circle /g) || []).length - res.groups.length, sample.agents.length); // minus legend dots
  assert.equal(res.stats.agents, sample.agents.length);
  assert.ok(res.svg.startsWith('<svg') && res.svg.endsWith('</svg>'));
});

test('same input and seed give the same picture', () => {
  assert.equal(Swarm.render(sample, { seed: 3 }).svg, Swarm.render(sample, { seed: 3 }).svg);
});

test('hiding names removes every project name and thread title', () => {
  const svg = Swarm.render(sample, { anonymize: true }).svg;
  for (const g of sample.groups) assert.ok(!svg.includes(g.name), 'project name leaked: ' + g.name);
  for (const a of sample.agents) if (a.label) assert.ok(!svg.includes(a.label), 'label leaked: ' + a.label);
});

test('labels are escaped, so a hostile data file cannot inject markup', () => {
  const data = { groups: [{ id: 'g', name: '<script>alert(1)</script>' }], agents: [{ id: 'a', group: 'g', label: '"><img src=x onerror=alert(1)>', weight: 500 }], links: [], human: [{ to: 'a', n: 3 }] };
  const svg = Swarm.render(data, { title: '<b>x</b>' }).svg;
  assert.ok(!/<script|<img|<b>/.test(svg));
});

const T = '2026-12-20T10:00:00.000Z', NOW = Date.parse('2026-12-24T12:00:00Z');
const u = (o) => JSON.stringify(Object.assign({ parentUuid: null, timestamp: T, cwd: '/home/alice/work/my-app', sessionId: 's1' }, o));
function fixture() {
  const r = Swarm.claudeReader();
  r.addFile('projects/-home-alice-work-my-app/s1.jsonl', [
    '{"type":"custom-title","customTitle":"Fix the login page","sessionId":"s1"}',
    '{"type":"api-request-blob","message":{"content":"SECRET-MARKER in a request blob"}}',
    u({ type: 'user', message: { role: 'user', content: 'please fix it SECRET-MARKER' } }),
    u({ type: 'user', isMeta: true, message: { role: 'user', content: 'meta SECRET-MARKER' } }),
    u({ type: 'user', message: { role: 'user', content: '<task-notification>done SECRET-MARKER</task-notification>' } }),
    u({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'SECRET-MARKER reply' }, { type: 'tool_use', id: 'toolu_1', name: 'Agent', input: { prompt: 'SECRET-MARKER task' } }] } }),
    u({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'SECRET-MARKER result' }] } }),
    u({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'done' }] } }),
    u({ type: 'user', timestamp: '2026-01-01T00:00:00.000Z', message: { role: 'user', content: 'an old prompt' } }),
    'not json at all',
  ].join('\n'));
  r.addFile('projects/-home-alice-work-my-app/s1/subagents/agent-abc.meta.json', JSON.stringify({ toolUseId: 'toolu_1', description: 'Look at the form' }));
  r.addFile('projects/-home-alice-work-my-app/s1/subagents/agent-abc.jsonl', [
    u({ type: 'user', isSidechain: true, agentId: 'abc', message: { role: 'user', content: 'SECRET-MARKER task' } }),
    u({ type: 'assistant', isSidechain: true, agentId: 'abc', message: { role: 'assistant', content: [{ type: 'text', text: 'ok' }] } }),
  ].join('\n'));
  return r;
}

test('Claude Code reader counts agents, messages and prompts', () => {
  const d = fixture().finish({ days: 30, now: NOW });
  assert.equal(d.agents.length, 2);
  const main = d.agents.find((a) => !a.parent), sub = d.agents.find((a) => a.parent);
  assert.equal(main.weight, 2); assert.equal(sub.weight, 1); assert.equal(sub.parent, main.id);
  assert.deepEqual(d.links, [{ a: main.id, b: sub.id, n: 2 }]);   // the task and its result
  assert.deepEqual(d.human, [{ to: main.id, n: 1 }]);             // meta, notification and old prompt are not counted
  assert.deepEqual(d.auto, [{ to: main.id, n: 1 }]);
  assert.equal(d.groups[0].name, 'my-app');
  assert.equal(main.label, 'Fix the login page');
});

test('Claude Code reader keeps no message text and no folder path', () => {
  const out = JSON.stringify(fixture().finish({ days: 0, now: NOW }));
  assert.ok(!out.includes('SECRET-MARKER'));
  assert.ok(!out.includes('/home/alice') && !out.includes('alice'));
  assert.ok(!out.includes('toolu_1') && !out.includes('s1'));
});

test('the period filter drops older activity', () => {
  assert.equal(fixture().finish({ days: 2, now: NOW }).agents.length, 0);
});

test('the reader only asks for session files', () => {
  const r = Swarm.claudeReader();
  assert.ok(r.wants('projects/p/abc.jsonl'));
  assert.ok(r.wants('projects/p/abc/subagents/agent-1.jsonl'));
  assert.ok(!r.wants('projects/p/abc/tool-results/out.txt'));
  assert.ok(!r.wants('projects/p/memory/MEMORY.md'));
});

test('no code path can send data anywhere', () => {
  for (const f of ['swarm.js', 'app.js']) {
    const src = read(f);
    for (const api of ['fetch(', 'XMLHttpRequest', 'WebSocket', 'sendBeacon', 'EventSource', 'importScripts', 'import(', 'http://', 'https://'])
      if (!(api === 'http://' && src.includes('http://www.w3.org/2000/svg') && src.split('http://').length === 2))
        assert.ok(!src.includes(api), f + ' contains ' + api);
  }
  const html = read('index.html');
  assert.match(html, /Content-Security-Policy[^>]*default-src 'none'/);
  assert.match(html, /connect-src 'none'/);
  assert.ok(!/<script(?![^>]*\ssrc="(swarm|app|sample\/sample)\.js")/.test(html), 'only local script files');
  assert.ok(!/\son[a-z]+=|style="/.test(html), 'no inline handlers or styles');
});
