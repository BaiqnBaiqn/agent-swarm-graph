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
    u({ type: 'assistant', message: { role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text: 'SECRET-MARKER reply' }, { type: 'tool_use', id: 'toolu_1', name: 'Agent', input: { prompt: 'SECRET-MARKER task' } }] } }),
    u({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'SECRET-MARKER result' }] } }),
    u({ type: 'assistant', message: { role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text: 'done' }] } }),
    u({ type: 'assistant', timestamp: '2026-01-01T00:00:00.000Z', message: { role: 'assistant', model: '<synthetic>', content: [] } }),
    u({ type: 'user', timestamp: '2026-01-01T00:00:00.000Z', message: { role: 'user', content: 'an old prompt' } }),
    'not json at all',
  ].join('\n'));
  r.addFile('projects/-home-alice-work-my-app/s1/subagents/agent-abc.meta.json', JSON.stringify({ toolUseId: 'toolu_1', description: 'Look at the form' }));
  r.addFile('projects/-home-alice-work-my-app/s1/subagents/agent-abc.jsonl', [
    u({ type: 'user', isSidechain: true, agentId: 'abc', message: { role: 'user', content: 'SECRET-MARKER task' } }),
    u({ type: 'assistant', isSidechain: true, agentId: 'abc', message: { role: 'assistant', model: 'claude-haiku-5-5-20261001', content: [{ type: 'text', text: 'ok' }] } }),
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

test('a prompt a person typed counts as theirs however Claude Code marks it', () => {
  // catches: typed prompts counted as automatic because they carry an origin, and prompts with a picture attached not counted at all
  const r = Swarm.claudeReader();
  const img = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } };
  r.addFile('projects/-home-alice-work-my-app/s2.jsonl', [
    // typed by a person: newer Claude Code marks these with an origin of kind "human", and T3 Code with promptSource "sdk"
    u({ type: 'user', sessionId: 's2', origin: { kind: 'human' }, promptSource: 'typed', message: { role: 'user', content: 'make the header smaller' } }),
    u({ type: 'user', sessionId: 's2', origin: { kind: 'human' }, promptSource: 'queued', message: { role: 'user', content: [img, { type: 'text', text: 'what is wrong here' }] } }),
    u({ type: 'user', sessionId: 's2', origin: { kind: 'human' }, message: { role: 'user', content: [img] } }),
    u({ type: 'user', sessionId: 's2', promptSource: 'sdk', message: { role: 'user', content: [{ type: 'text', text: 'and the footer' }] } }),
    // not typed by a person
    u({ type: 'user', sessionId: 's2', origin: { kind: 'task-notification' }, promptSource: 'system', message: { role: 'user', content: '<task-notification>done</task-notification>' } }),
    u({ type: 'user', sessionId: 's2', origin: { kind: 'auto-continuation' }, message: { role: 'user', content: 'Implement this plan.' } }),
    // not prompts at all
    u({ type: 'user', sessionId: 's2', origin: { kind: 'peer' }, isMeta: true, message: { role: 'user', content: 'Another session sent a message' } }),
    u({ type: 'user', sessionId: 's2', message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user]' }] } }),
    u({ type: 'user', sessionId: 's2', message: { role: 'user', content: 'This session is being continued from a previous conversation that ran out of context.' } }),
    u({ type: 'user', sessionId: 's2', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: [img] }, { type: 'text', text: 'a note beside a tool result' }] } }),
    u({ type: 'assistant', sessionId: 's2', message: { role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text: 'ok' }] } }),
  ].join('\n'));
  const d = r.finish({ days: 30, now: NOW });
  assert.deepEqual(d.human, [{ to: d.agents[0].id, n: 4 }]);
  assert.deepEqual(d.auto, [{ to: d.agents[0].id, n: 2 }]);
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

const c = (type, payload) => JSON.stringify({ timestamp: T, type, payload });
function manyTools() {
  const r = fixture();
  r.addFile('sessions/2026/12/20/rollout-2026-12-20T10-00-00-0199aaaa-bbbb-7ccc-8ddd-eeeeeeeeeeee.jsonl', [
    c('session_meta', { id: '0199aaaa-bbbb-7ccc-8ddd-eeeeeeeeeeee', cwd: '/home/alice/work/my-app', creator_account_id: 'acct-PRIVATE', base_instructions: 'SECRET-MARKER' }),
    c('event_msg', { type: 'task_started' }),
    c('turn_context', { model: 'gpt-6.2-sol', cwd: '/home/alice/SECRET-MARKER', summary: 'SECRET-MARKER' }),
    c('response_item', { type: 'message', role: 'user', content: 'SECRET-MARKER codex prompt' }),
    c('response_item', { type: 'function_call', name: 'shell', arguments: 'SECRET-MARKER' }),
    c('response_item', { type: 'message', role: 'assistant', content: 'SECRET-MARKER answer' }),
    c('world_state', { note: 'SECRET-MARKER' }),
  ].join('\n'));
  r.addFile('providers/antigravity/hashPRIVATE/antigravity-acp/brain/brain-1/.system_generated/logs/transcript.jsonl', [
    JSON.stringify({ step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', created_at: '2026-12-20T10:00:00Z', content: 'SECRET-MARKER ag prompt' }),
    JSON.stringify({ step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', created_at: '2026-12-20T10:00:05Z', content: 'SECRET-MARKER plan', model: 'gemini-pro-orchestrator-neon' }),
    JSON.stringify({ step_index: 2, source: 'MODEL', type: 'GENERIC', status: 'ERROR', created_at: '2026-12-20T10:00:06Z' }),
    JSON.stringify({ step_index: 3, source: 'MODEL', type: 'GENERIC', status: 'DONE', created_at: '2026-12-20T10:00:07Z', model: 'gemini-pro-orchestrator-neon' }),
  ].join('\n'));
  return r;
}

test('reads Claude Code, Codex and Antigravity files into one picture', () => {
  const d = manyTools().finish({ days: 30, now: NOW });
  assert.deepEqual(d.sources, [{ tool: 'Antigravity', agents: 1, accounts: 1 }, { tool: 'Claude Code', agents: 2, accounts: 0 }, { tool: 'Codex', agents: 1, accounts: 1 }]);
  const byWeight = d.agents.filter((a) => !a.parent).map((a) => a.weight).sort();
  assert.deepEqual(byWeight, [2, 2, 2]);                          // Claude main, Codex (call + answer), Antigravity (two finished steps)
  assert.equal(d.human.reduce((s, h) => s + h.n, 0), 3);          // one typed prompt in each tool
  assert.equal(d.groups.filter((g) => g.name === 'my-app').length, 1);   // the same project in two tools is one group
  const out = JSON.stringify(d);
  assert.ok(!/SECRET-MARKER|PRIVATE|alice|0199aaaa|brain-1/.test(out));
});

test('every agent carries its model, whatever the maker, and the picture names them all', () => {
  const d = manyTools().finish({ days: 30, now: NOW });
  assert.deepEqual(d.agents.map((a) => a.model).sort(), ['claude-haiku-5-5-20261001', 'claude-opus-5-5', 'gemini-pro-orchestrator-neon', 'gpt-6.2-sol']);
  const res = Swarm.render(d, { anonymize: true });
  assert.deepEqual(res.models.map((m) => m.name).sort(), ['GPT 6.2 Sol', 'Gemini Pro Orchestrator Neon', 'Haiku 5.5', 'Opus 5.5']);
  assert.equal(res.models.reduce((s, m) => s + m.agents, 0) + res.unknownModel, res.stats.agents);   // nobody is left out
  assert.ok(res.svg.includes('Models: ') && res.svg.includes('Haiku 5.5 (1)') && !res.svg.includes('my-app'));
  // coloured by model: the legend lists models, and still one circle per agent
  const col = Swarm.render(d, { anonymize: true, colorBy: 'model' });
  assert.equal((col.svg.match(/<circle /g) || []).length, d.agents.length + 4);
  const many = { agents: Array.from({ length: 30 }, (_, k) => ({ id: 'm' + k, model: 'maker-model-' + (k % 8) })).concat([{ id: 'none' }]) };
  const wide = Swarm.render(many, { colorBy: 'model' });   // five colours, then one grey entry for the rest
  assert.equal((wide.svg.match(/<circle /g) || []).length, 31 + 6);
  assert.ok(wide.svg.includes('Other models and not recorded (11)'));
  assert.ok(col.svg.includes('GPT 6.2 Sol (1)') && !col.svg.includes('Models: '));
  // left out on request, in the picture and in the saved counts
  assert.ok(!Swarm.render(d, { models: false }).svg.includes('Opus'));
  assert.ok(!JSON.stringify(Swarm.clean(d, { models: false })).includes('opus'));
  assert.equal(Swarm.clean(d, {}).agents.filter((a) => a.model).length, 4);
});

test('a model id cannot carry markup or an account number into the picture', () => {
  const ids = ['"><img src=x onerror=alert(1)>', 'arn:aws:bedrock:us-east-1:123456789012:inference-profile/us.anthropic.claude-opus-4-1-20250805-v1:0', 'my model with spaces', '<synthetic>', 'x'.repeat(300), 'claude-opus-4-8[1m]'];
  const data = { agents: ids.map((m, k) => ({ id: 'a' + k, model: m })) };
  const res = Swarm.render(data, {}), saved = JSON.stringify(Swarm.clean(data, {}));
  assert.deepEqual(res.models.map((m) => m.name).sort(), ['Opus 4.1', 'Opus 4.8']);
  assert.equal(res.unknownModel, 4);
  for (const bad of ['<img', '123456789012', 'arn:', 'with spaces', 'xxxxxxxxxx']) assert.ok(!res.svg.includes(bad) && !saved.includes(bad), bad);
});

test('the reader ignores copies and side files', () => {
  const r = Swarm.sessionReader();
  assert.ok(r.wants('sessions/2026/12/20/rollout-2026-12-20T10-00-00-0199aaaa-bbbb-7ccc-8ddd-eeeeeeeeeeee.jsonl'));
  assert.ok(r.wants('providers/antigravity/h/antigravity-acp/brain/b/.system_generated/logs/transcript.jsonl'));
  assert.ok(!r.wants('providers/antigravity/h/antigravity-acp/brain/b/.system_generated/logs/transcript_full.jsonl'));
  assert.ok(!r.wants('providers/antigravity/h/antigravity-acp/brain/b/.system_generated/logs/chunks/transcript/00000000.jsonl'));
  assert.ok(!r.wants('.claude/history.jsonl'));
});

test('adding the same folder twice counts each file once', () => {
  const r = manyTools();
  r.addFile('projects/-home-alice-work-my-app/s1.jsonl', u({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'again' }] } }));
  r.open('other-copy/-home-alice-work-my-app/s1.jsonl').line(u({ type: 'assistant', message: { role: 'assistant', content: [] } }));
  assert.equal(r.finish({ days: 30, now: NOW }).agents.find((a) => a.label === 'Fix the login page').weight, 2);
});

test('an orchestrator overlay links sessions and replaces their prompt counts', () => {
  const overlay = {
    threads: [
      { id: 'T-main-PRIVATE', parent: null, group: 'Shop', title: 'Lead thread', natives: ['s1'], human: 5, auto: 1 },
      { id: 'T-codex-PRIVATE', parent: 'T-main-PRIVATE', group: 'Shop', title: 'Codex helper', natives: ['0199AAAA-bbbb-7ccc-8ddd-eeeeeeeeeeee'], human: 0 },
      { id: 'T-nofile', parent: 'T-main-PRIVATE', group: 'Shop', title: 'No file left', natives: ['gone'], weight: 7, tool: 'newtool', model: 'brand-new-model-9' },
      { id: 'T-idle', parent: null, group: 'Shop', title: 'Nothing happened', natives: [] },
    ],
    links: [{ a: 'T-main-PRIVATE', b: 'T-codex-PRIVATE', n: 4 }, { a: 'T-main-PRIVATE', b: 'T-nofile', n: 2 }],
  };
  const d = manyTools().finish({ days: 30, now: NOW, overlay });
  const by = (label) => d.agents.find((a) => a.label === label);
  const lead = by('Lead thread'), codex = by('Codex helper'), nofile = by('No file left'), sub = by('Look at the form');
  assert.equal(d.agents.length, 5);                                // lead, codex, no-file, the Claude subagent, the Antigravity session
  assert.ok(!by('Nothing happened') && !by('Fix the login page'));  // the overlay thread stands in for its session file
  assert.equal(lead.weight, 2); assert.equal(codex.weight, 2); assert.equal(nofile.weight, 7);
  assert.equal(codex.parent, lead.id); assert.equal(sub.parent, lead.id);
  assert.equal(d.human.find((h) => h.to === lead.id).n, 5);         // the overlay's count, not the file's
  assert.ok(!d.human.some((h) => h.to === codex.id));
  assert.equal(d.links.reduce((s, l) => s + l.n, 0), 4 + 2 + 2);
  assert.equal(d.groups.find((g) => g.id === lead.group).name, 'Shop');
  // a thread whose files this tool cannot read still counts, under its own tool and model
  assert.equal(nofile.model, 'brand-new-model-9'); assert.ok(d.sources.some((s) => s.tool === 'Newtool' && s.agents === 1));
  assert.equal(lead.model, 'claude-opus-5-5'); assert.equal(codex.model, 'gpt-6.2-sol');   // what the files say ran
  assert.ok(!JSON.stringify(d).includes('PRIVATE'));
});

test('--t3 finds every account folder named in T3 Code settings', async () => {
  const { spawnSync } = await import('node:child_process');
  const os = await import('node:os'); const path = await import('node:path');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'swarm-test-'));
  const put = (rel, text) => { const f = path.join(tmp, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
  const now = new Date().toISOString();
  const session = (acct) => [
    JSON.stringify({ type: 'session-owner', accountUuid: acct, sessionId: 'x' }),
    JSON.stringify({ type: 'user', timestamp: now, cwd: '/work/app', message: { role: 'user', content: 'hi' } }),
    JSON.stringify({ type: 'assistant', timestamp: now, cwd: '/work/app', message: { role: 'assistant', content: [{ type: 'text', text: 'ok' }] } }),
  ].join('\n');
  put('.claude/projects/-work-app/11111111-1111-4111-8111-111111111111.jsonl', session('acct-one'));
  put('claude-work/projects/-work-app/22222222-2222-4222-8222-222222222222.jsonl', session('acct-two'));
  put('codex-second/sessions/2026/12/24/rollout-2026-12-24T00-00-00-33333333-3333-4333-8333-333333333333.jsonl', [
    JSON.stringify({ timestamp: now, type: 'session_meta', payload: { id: '33333333-3333-4333-8333-333333333333', cwd: '/work/app', creator_account_id: 'cx' } }),
    JSON.stringify({ timestamp: now, type: 'event_msg', payload: { type: 'task_started' } }),
    JSON.stringify({ timestamp: now, type: 'response_item', payload: { type: 'message', role: 'assistant' } }),
  ].join('\n'));
  put('.t3/userdata/providers/antigravity/h1/antigravity-acp/brain/b1/.system_generated/logs/transcript.jsonl',
    JSON.stringify({ step_index: 0, source: 'MODEL', type: 'GENERIC', status: 'DONE', created_at: now }));
  put('.t3/userdata/settings.json', JSON.stringify({ providerInstances: {
    work: { driver: 'claudeAgent', config: { homePath: '~/claude-work' } },
    second: { driver: 'codex', config: { homePath: '', shadowHomePath: '$HOME/codex-second' } } } }));
  const out = path.join(tmp, 'g.svg'), counts = path.join(tmp, 'counts.json');
  const env = Object.assign({}, process.env, { HOME: tmp, USERPROFILE: tmp }); delete env.CLAUDE_CONFIG_DIR; delete env.CODEX_HOME;
  const r = spawnSync(process.execPath, [new URL('../cli.mjs', import.meta.url).pathname, '--t3', '--days', '3', '--out', out, '--json', counts], { env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const d = JSON.parse(fs.readFileSync(counts, 'utf8'));
  assert.deepEqual(d.sources, [{ tool: 'Antigravity', agents: 1, accounts: 1 }, { tool: 'Claude Code', agents: 2, accounts: 2 }, { tool: 'Codex', agents: 1, accounts: 1 }]);
  assert.equal(d.agents.length, 4);
  assert.ok(!JSON.stringify(d).includes('acct-'));
  fs.rmSync(tmp, { recursive: true, force: true });
});

/* ---------- the totals for each day, and the charts drawn from them ---------- */
test('the reader\'s totals for each day add up to the totals on the map', () => {
  // catches: a day counted twice or dropped, a subagent's task counted as a prompt a person typed, days outside the period
  const d = fixture().finish({ days: 30, now: NOW }), stats = Swarm.render(d, {}).stats;
  assert.equal(d.daily.length, 30); assert.equal(d.daily[29].day, '2026-12-24'); assert.equal(d.daily[0].day, '2026-11-25');
  const sum = (k) => d.daily.reduce((p, x) => p + x[k], 0);
  assert.equal(sum('human'), stats.human, 'prompts typed'); assert.equal(sum('agent'), stats.a2a, 'messages between agents');
  assert.equal(sum('turns'), d.agents.reduce((p, a) => p + a.weight, 0), 'turns');
  const day = d.daily.find((x) => x.day === '2026-12-20');
  assert.equal(day.agents, 2, 'both agents worked on the 20th'); assert.equal(d.daily.filter((x) => x.agents).length, 1, 'and on no other day');
  assert.equal(fixture().finish({ days: 3, now: NOW }).daily.length, 0, 'nothing happened in the last 3 days, so there is nothing to list');
});

test('a saved copy keeps the totals for each day as plain numbers and nothing else', () => {
  // catches: text riding along in the per-day totals into a saved file or a published graph
  const dirty = Object.assign({}, sample, { daily: [{ day: '2026-12-01', agents: '3', turns: 'SECRET-MARKER', human: -4, agent: 1e12, auto: 2.4, note: 'SECRET-MARKER' },
    { day: 'SECRET-MARKER', agents: 1 }, null, 'SECRET-MARKER'].concat(Array.from({ length: 500 }, (_, k) => ({ day: '2027-01-01', agents: k }))) });
  const kept = Swarm.clean(dirty, { names: true }).daily;
  assert.ok(!JSON.stringify(kept).includes('SECRET-MARKER'));
  assert.equal(kept.length, 370, 'no more than a year and a little');
  for (const row of kept) { assert.deepEqual(Object.keys(row), ['day', 'agents', 'turns', 'human', 'agent', 'auto']); for (const k of Object.keys(row)) if (k !== 'day') assert.ok(Number.isInteger(row[k]) && row[k] >= 0 && row[k] < 1e9); }
  assert.deepEqual(Swarm.clean({ agents: [{ id: 'a' }] }).daily, [], 'data with no days still cleans');
});

test('the charts show counts and model names, never a project name or a thread title', () => {
  // catches: a name leaking into a chart, which is shown and published even when names are hidden
  const charts = Swarm.charts(sample);
  assert.deepEqual(charts.map((c) => c.id), ['daily', 'steering', 'models', 'fanout']);
  for (const c of charts) {
    assert.ok(c.svg.startsWith('<svg') && c.svg.endsWith('</svg>') && c.width === 1200 && c.height > 300 && c.title, c.id);
    assert.ok(!/NaN|undefined|Infinity/.test(c.svg), c.id + ' has a number that did not work out');
    for (const g of sample.groups) assert.ok(!c.svg.includes(g.name), c.id + ' shows project ' + g.name);
    for (const a of sample.agents) if (a.label) assert.ok(!c.svg.includes(a.label), c.id + ' shows label ' + a.label);
  }
  assert.equal(Swarm.charts(sample)[0].svg, charts[0].svg, 'the same data draws the same chart');
  // data without days gets the two charts that need none; with models hidden, no chart by model
  const noDays = Object.assign({}, sample); delete noDays.daily;
  assert.deepEqual(Swarm.charts(noDays).map((c) => c.id), ['models', 'fanout']);
  assert.deepEqual(Swarm.charts(noDays, { models: false }).map((c) => c.id), ['fanout']);
  // odd data draws something sensible or nothing, and never throws
  for (const odd of [{}, { agents: [] }, { agents: [{ id: 'a' }], daily: [{ day: '2026-12-01' }] }, { agents: [{ id: 'a', model: '<script>' }], daily: 'no' },
    { agents: [{ id: 'a', parent: 'a' }], daily: Array.from({ length: 200 }, (_, k) => ({ day: new Date(Date.UTC(2026, 0, 1 + k)).toISOString().slice(0, 10), agents: k, turns: k, human: 1, agent: k, auto: 0 })) }]) {
    for (const c of Swarm.charts(odd)) assert.ok(!/NaN|undefined|Infinity|<script/.test(c.svg), JSON.stringify(odd).slice(0, 60));
  }
  assert.ok(Swarm.charts({ agents: [{ id: 'a' }], daily: Array.from({ length: 200 }, (_, k) => ({ day: new Date(Date.UTC(2026, 0, 1 + k)).toISOString().slice(0, 10), agents: 1, turns: 1, human: 1, agent: 1, auto: 0 })) })[0].svg.includes('each week'), 'many days are drawn as weeks');
});

test('the made-up sample\'s days add up to its totals', () => {
  // catches: a sample whose charts disagree with its map
  const stats = Swarm.render(sample, {}).stats, sum = (k) => sample.daily.reduce((p, x) => p + x[k], 0);
  assert.equal(sum('human'), stats.human); assert.equal(sum('agent'), stats.a2a); assert.equal(sum('auto'), stats.auto);
});

test('codenames typed on the page are what is drawn, saved and announced', () => {
  // catches: the picture showing a codename while the saved file or a published graph carries the real name
  const app = read('app.js'), draw = app.slice(app.indexOf('  function draw() {'), app.indexOf('  /* read one file as lines'));
  const at = (text) => { const k = draw.indexOf(text); assert.ok(k > 0, 'draw() no longer has: ' + text); return k; };
  assert.ok(at('data = named(data);') < at('Swarm.render(data,'), 'names are swapped before drawing');
  assert.ok(at('data = named(data);') < at('current = {') && at('data = named(data);') < at('announce({ data: data'), 'and before the data is kept for saving or announced');
  assert.ok(app.includes("if (sampleMode || !state.names) return data;"), 'with names hidden nothing is renamed, because nothing is shown');
});

test('the prompt for an agent is the same on the page and in the README, and the guide it names only uses real options', () => {
  // catches: a prompt that points at a file that is gone, two prompts drifting apart, a guide telling an agent to run an option the tool does not have
  const prompt = /<pre id="agent-prompt">([\s\S]*?)<\/pre>/.exec(read('index.html'))[1];
  assert.ok(read('README.md').includes('```\n' + prompt + '\n```'), 'the README shows the same prompt');
  assert.ok(prompt.includes('MAKE-MY-GRAPH.md') && prompt.includes('github.com/BaiqnBaiqn/agent-swarm-graph') && /Send nothing anywhere/.test(prompt) && /names hidden/.test(prompt));
  const guide = read('MAKE-MY-GRAPH.md'), cli = read('cli.mjs');
  const used = new Set([...guide.matchAll(/(?:^|[\s`])(--[a-z0-9-]+)/g)].map((m) => m[1]));
  assert.ok(used.size >= 8, 'the guide names its options');
  for (const flag of used) if (flag !== '--depth' && flag !== '--version') assert.ok(cli.includes("'" + flag.slice(2) + "'") , 'the tool has no option ' + flag);
  for (const rule of ['Send nothing anywhere', 'Leave names hidden', 'Only read']) assert.ok(guide.includes(rule), rule);
  assert.ok(read('app.js').includes("$('agent-prompt').textContent"), 'the copy button copies the prompt that is on the page');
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
