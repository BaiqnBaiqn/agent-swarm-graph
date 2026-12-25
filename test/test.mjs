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

test('a home folder is not named after the account', () => {
  const r = Swarm.claudeReader();
  r.addFile('projects/-Users-alice/s9.jsonl', [
    JSON.stringify({ type: 'user', timestamp: T, cwd: '/Users/alice', message: { role: 'user', content: 'hi' } }),
    JSON.stringify({ type: 'assistant', timestamp: T, cwd: '/Users/alice', message: { role: 'assistant', content: [{ type: 'text', text: 'ok' }] } }),
  ].join('\n'));
  const d = r.finish({ days: 30, now: NOW });
  assert.equal(d.groups[0].name, 'Home');
  assert.ok(!JSON.stringify(d).includes('alice'));
});

test('the saved counts hide names and ids unless names are asked for', () => {
  const raw = { window: { label: 'x', days: 3, extra: 'PRIVATE' }, groups: [{ id: 'proj-uuid-PRIVATE', name: 'Secret Client' }],
    agents: [{ id: 'thread-uuid-PRIVATE', group: 'proj-uuid-PRIVATE', label: 'Secret title', weight: 9, note: 'PRIVATE' },
             { id: 'sub-PRIVATE', parent: 'thread-uuid-PRIVATE', group: 'proj-uuid-PRIVATE', label: 'Secret task', weight: 2 }],
    links: [{ a: 'thread-uuid-PRIVATE', b: 'sub-PRIVATE', n: 2 }], human: [{ to: 'thread-uuid-PRIVATE', n: 4 }] };
  const hidden = JSON.stringify(Swarm.clean(raw, {}));
  assert.ok(!/PRIVATE|Secret/.test(hidden));
  const shown = Swarm.clean(raw, { names: true });
  assert.equal(shown.groups[0].name, 'Secret Client'); assert.ok(!JSON.stringify(shown).includes('PRIVATE'));
  assert.equal(Swarm.render(Swarm.clean(raw, {}), {}).stats.a2a, 2);
});

test('no code path can send data anywhere', () => {
  const banned = ['fetch(', 'XMLHttpRequest', 'WebSocket', 'sendBeacon', 'EventSource', 'importScripts', 'import(', 'RTCPeerConnection',
    'window.open', 'location.assign', 'location.replace', 'location.href', 'postMessage', 'https://', 'document.write', 'eval('];
  for (const f of ['swarm.js', 'app.js', 'sample/sample.js']) {
    const src = read(f);
    for (const api of banned) assert.ok(!src.includes(api), f + ' contains ' + api);
    assert.ok(!/location\s*=[^=]/.test(src), f + ' assigns location');
    assert.ok(src.split('http://').length <= 2 && (!src.includes('http://') || src.includes('http://www.w3.org/2000/svg')), f + ' has a web address');
  }
  // the only places an address is set: the local blob used for the PNG, and the local blob used for a download
  const app = read('app.js');
  assert.equal((app.match(/\.src\s*=/g) || []).length, 1);
  assert.equal((app.match(/\.href\s*=/g) || []).length, 1);
  assert.ok(app.includes('img.src = url') && app.includes('a.href = url'));
  const html = read('index.html');
  assert.match(html, /Content-Security-Policy[^>]*default-src 'none'/);
  assert.match(html, /connect-src 'none'/);
  assert.ok(!/http-equiv="refresh"/i.test(html));
  assert.ok(!/<script(?![^>]*\ssrc="(swarm|app|sample\/sample)\.js")/.test(html), 'only local script files');
  assert.ok(!/\son[a-z]+=|style="/.test(html), 'no inline handlers or styles');
});
