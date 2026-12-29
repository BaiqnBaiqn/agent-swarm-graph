/* Tests for the hosted site. Each one names the fault it would catch.
 * The site runs for real on a local port, with GitHub and Google replaced by a stand-in that answers
 * the same requests, so the whole sign-in round trip is exercised without the network. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { createApp } from '../src/app.mjs';
import { PROVIDERS, seal } from '../src/auth.mjs';
import { SCHEMA } from '../src/store.mjs';
import { fontsWork } from '../src/picture.mjs';
import { draw } from '../src/draw.mjs';

const require = createRequire(import.meta.url);
const Swarm = require('../../swarm.js');
const sample = require('../../sample/sample.js');
const repo = (f) => fs.readFileSync(new URL('../../' + f, import.meta.url), 'utf8');

const SECRETS = { sessionSecret: 'session-secret-'.padEnd(40, 's'), idHashKey: 'id-hash-key-'.padEnd(40, 'k'), github: 'gh-client-secret-HIDDEN', google: 'go-client-secret-HIDDEN' };

/* ---------- a stand-in for GitHub and Google ---------- */
function standIn() {
  const codes = new Map(), tokens = new Map(), asked = [];
  const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const pkceOk = (c, form) => crypto.createHash('sha256').update(form.get('code_verifier') || '').digest('base64url') === c.challenge;
  async function fetch(url, opts = {}) {
    url = String(url); asked.push(url);
    const form = new URLSearchParams(opts.body ? String(opts.body) : '');
    if (url === PROVIDERS.github.token || url === PROVIDERS.google.token) {
      const c = codes.get(form.get('code')), google = url === PROVIDERS.google.token;
      if (!c || c.provider !== (google ? 'google' : 'github') || form.get('client_secret') !== (google ? SECRETS.google : SECRETS.github) || form.get('redirect_uri') !== c.redirect || !pkceOk(c, form)) return reply(400, { error: 'invalid_grant' });
      codes.delete(form.get('code'));
      if (!google) { const t = 'token-HIDDEN-' + c.account; tokens.set(t, c.account); return reply(200, { access_token: t, token_type: 'bearer', scope: '' }); }
      const claims = Object.assign({ iss: 'https://accounts.google.com', aud: 'go-client-id', sub: c.account, exp: Math.floor(Date.now() / 1000) + 600, nonce: c.nonce, email: 'alice@HIDDEN.example', name: 'Alice HIDDEN' }, c.claims);
      return reply(200, { access_token: 'token-HIDDEN', id_token: 'e30.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.sig' });
    }
    if (url === PROVIDERS.github.user) {
      const account = tokens.get(String(opts.headers.authorization).replace('Bearer ', ''));
      return account ? reply(200, { id: +account, login: 'alice-HIDDEN', name: 'Alice HIDDEN', email: 'alice@HIDDEN.example' }) : reply(401, {});
    }
    return reply(404, {});
  }
  return { fetch, codes, asked };
}

/* ---------- the site on a local port, and a browser that keeps cookies ---------- */
async function site(t, extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'swarm-hosted-'));
  const world = standIn(), clock = { ms: Date.now() };
  let app;
  const server = http.createServer((req, res) => app.handle(req, res));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const base = 'http://127.0.0.1:' + server.address().port;
  app = createApp(Object.assign({
    publicUrl: base, sessionSecret: SECRETS.sessionSecret, idHashKey: SECRETS.idHashKey, dbFile: path.join(dir, 'site.db'),
    fetch: world.fetch, now: () => clock.ms,
    providers: { github: { clientId: 'gh-client-id', clientSecret: SECRETS.github }, google: { clientId: 'go-client-id', clientSecret: SECRETS.google } },
  }, extra));
  t.after(() => { server.closeAllConnections(); server.close(); app.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const everythingStored = () => JSON.stringify(['users', 'graphs', 'study'].map((name) => app.store.raw.prepare('SELECT * FROM ' + name).all()
    .map((row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, v instanceof Uint8Array ? '(picture, ' + v.length + ' bytes)' : v])))));
  return { app, base, world, clock, everythingStored };
}
function browser(base) {
  const jar = new Map();
  async function go(where, { method = 'GET', body, origin = base, headers = {} } = {}) {
    const h = Object.assign({}, headers);
    if (jar.size) h.cookie = [...jar].map(([k, v]) => k + '=' + v).join('; ');
    if (method === 'POST' && origin) h.origin = origin;
    if (body !== undefined && typeof body !== 'string') { body = JSON.stringify(body); h['content-type'] = 'application/json'; }
    const res = await fetch(base + where, { method, headers: h, body, redirect: 'manual' });
    for (const c of res.headers.getSetCookie()) {
      const pair = c.split(';')[0], k = pair.slice(0, pair.indexOf('='));
      if (/Max-Age=0/.test(c)) jar.delete(k); else jar.set(k, pair.slice(pair.indexOf('=') + 1));
    }
    return res;
  }
  return { go, jar };
}
let codeCount = 0;
async function signIn(b, s, provider, account, { claims, tamperState } = {}) {
  const start = await b.go('/auth/' + provider);
  const to = new URL(start.headers.get('location')), code = 'code-' + (++codeCount);
  s.world.codes.set(code, { provider, account: String(account), challenge: to.searchParams.get('code_challenge'), nonce: to.searchParams.get('nonce'), redirect: to.searchParams.get('redirect_uri'), claims });
  const back = await b.go('/auth/' + provider + '/callback?code=' + code + '&state=' + (tamperState || to.searchParams.get('state')));
  return { start, to, back };
}
const publish = (b, body) => b.go('/api/graphs', { method: 'POST', body: Object.assign({ data: sample, names: false, seed: 7 }, body) });
const pngSize = (buf) => ({ png: buf.subarray(1, 4).toString() === 'PNG', width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) });

/* ---------- what a visitor sees ---------- */
test('a signed-out visitor gets the sample, the tool and the policy, and no cookie', async (t) => {
  const s = await site(t), res = await browser(s.base).go('/'), page = await res.text();
  assert.equal(res.status, 200);
  assert.ok(page.includes('<svg') && page.includes('528 agents worked for one person'), 'the sample graph is on the page');
  assert.ok(page.includes('id="folder"') && page.includes('Sign in with GitHub') && page.includes('Sign in with Google'));
  assert.deepEqual(res.headers.getSetCookie(), [], 'a visitor who does not sign in is given no cookie');
  const csp = res.headers.get('content-security-policy');
  assert.match(csp, /default-src 'none'/); assert.match(csp, /connect-src 'self'/); assert.match(csp, /script-src 'self'/);
  assert.ok(!/https?:|\*|unsafe/.test(csp), 'the policy names no other site and allows nothing inline');
});

test('a visitor who arrives by another name for the site is sent on to its one address', async (t) => {
  // catches: the site served under two names, where the second has no working cookies, Publish or study; and a redirect that can be aimed at another site
  const s = await site(t), port = new URL(s.base).port;
  const ask = (method, where, hostName) => new Promise((done, fail) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: where, headers: { host: hostName } }, (res) => { res.resume(); res.on('end', () => done(res)); });
    req.on('error', fail); req.end();
  });
  const moved = await ask('GET', '/gallery?page=2', 'old-name.example');
  assert.equal(moved.statusCode, 308); assert.equal(moved.headers.location, s.base + '/gallery?page=2');
  assert.equal((await ask('GET', '//evil.example/x', 'old-name.example')).headers.location.startsWith(s.base + '/'), true, 'the redirect always points at this site');
  assert.equal((await ask('GET', '/healthz', 'healthcheck.example')).statusCode, 200, 'the host\'s health check is answered under any name');
  assert.equal((await ask('GET', '/gallery', new URL(s.base).host.toUpperCase())).statusCode, 200, 'the site\'s own name, in any letter case, is served');
  assert.equal((await ask('POST', '/api/study', 'old-name.example')).statusCode, 403, 'nothing is accepted under the other name');
});

test('the hosted page has every control its scripts look up', async (t) => {
  // catches: a control added to the static page (or a moved marker) that the hosted page then lacks, so a script stops with an error
  const s = await site(t), b = browser(s.base);
  await signIn(b, s, 'github', 1001);
  const signedIn = await (await b.go('/')).text(), signedOut = await (await browser(s.base).go('/')).text();
  const ids = (src) => [...src.matchAll(/\$\('([\w-]+)'\)/g)].map((m) => m[1]);
  for (const id of ids(repo('app.js'))) assert.ok(signedOut.includes('id="' + id + '"'), 'app.js needs #' + id);
  for (const id of ids(repo('hosted/public/publish.js'))) assert.ok(signedIn.includes('id="' + id + '"'), 'publish.js needs #' + id);
  for (const f of ['/swarm.js', '/app.js', '/style.css', '/sample/sample.js']) assert.equal(await (await b.go(f)).text(), repo(f.slice(1)), f + ' is the static page\'s own file, unchanged');
});

test('with no sign-in configured the site makes no mention of publishing', async (t) => {
  // catches: the page promising a feature that is switched off
  const s = await site(t, { providers: {} }), page = await (await browser(s.base).go('/')).text();
  assert.ok(!/Sign in|Publish it|id="publish"/.test(page));
  assert.equal((await browser(s.base).go('/auth/github')).status, 404);
});

/* ---------- sign-in ---------- */
test('GitHub sign-in works end to end, asks for no permissions, and stores nothing that names the person', async (t) => {
  const s = await site(t), b = browser(s.base);
  const { to, back } = await signIn(b, s, 'github', 424242);
  assert.equal(to.origin + to.pathname, PROVIDERS.github.authorize);
  assert.equal(to.searchParams.get('scope'), null, 'no scope: public profile only, no repository access');
  assert.equal(to.searchParams.get('redirect_uri'), s.base + '/auth/github/callback');
  assert.equal(back.status, 303);
  const me = await b.go('/me');
  assert.equal(me.status, 200); assert.ok((await me.text()).includes('Signed in with GitHub'));
  const stored = s.everythingStored();
  for (const secret of ['424242', 'HIDDEN', 'alice', 'token-']) assert.ok(!stored.includes(secret), 'the database holds ' + secret);
  const [user] = s.app.store.raw.prepare('SELECT * FROM users').all();
  assert.deepEqual(Object.keys(user).sort(), ['account_hash', 'created', 'id', 'provider']);
  assert.match(user.created, /^\d{4}-\d\d-\d\d$/, 'the day only, not the time');
  for (const c of [...b.jar.keys()]) assert.ok(c === 'session', 'only the session cookie is left after sign-in, found ' + c);
});

test('Google sign-in asks for openid alone and uses only the account number', async (t) => {
  const s = await site(t), b = browser(s.base);
  const { to, back } = await signIn(b, s, 'google', 'google-sub-777');
  assert.equal(to.searchParams.get('scope'), 'openid');
  assert.ok(to.searchParams.get('nonce') && to.searchParams.get('code_challenge_method') === 'S256');
  assert.equal(back.status, 303);
  assert.ok((await (await b.go('/me')).text()).includes('Signed in with Google'));
  assert.ok(!/google-sub-777|HIDDEN|alice/.test(s.everythingStored()));
});

test('a sign-in answer that does not belong to this visit is refused', async (t) => {
  // catches: login CSRF (someone else's code), a token minted for another site, a replayed token, an expired sign-in
  const s = await site(t);
  const refused = async (provider, opts, prepare) => {
    const b = browser(s.base);
    if (prepare) await prepare(b);
    const { back } = await signIn(b, s, provider, 5, opts);
    assert.equal(back.status, 400, JSON.stringify(opts));
    assert.equal((await b.go('/me')).status, 303, 'nobody is signed in');
  };
  await refused('github', { tamperState: 'someone-elses-state' });
  await refused('google', { claims: { aud: 'another-site' } });
  await refused('google', { claims: { nonce: 'replayed' } });
  await refused('google', { claims: { iss: 'https://accounts.example.com' } });
  await refused('google', { claims: { exp: 1 } });
  // a callback with no sign-in started in this browser
  assert.equal((await browser(s.base).go('/auth/github/callback?code=x&state=y')).status, 400);
  // the ten minutes to finish signing in have passed
  const late = browser(s.base), start = await late.go('/auth/github'), to = new URL(start.headers.get('location'));
  s.world.codes.set('late', { provider: 'github', account: '5', challenge: to.searchParams.get('code_challenge'), redirect: to.searchParams.get('redirect_uri') });
  s.clock.ms += 11 * 60_000;
  assert.equal((await late.go('/auth/github/callback?code=late&state=' + to.searchParams.get('state'))).status, 400);
  assert.equal(s.app.store.raw.prepare('SELECT COUNT(*) AS n FROM users').get().n, 0);
});

test('one account is one user however often it signs in, and the two providers never collide', async (t) => {
  // catches: a second sign-in losing someone's graphs, or a Google account landing in a GitHub user's account
  const s = await site(t);
  await signIn(browser(s.base), s, 'github', 9); await signIn(browser(s.base), s, 'github', 9);
  await signIn(browser(s.base), s, 'google', '9');
  assert.deepEqual(s.app.store.raw.prepare('SELECT provider FROM users ORDER BY provider').all().map((u) => u.provider), ['github', 'google']);
});

test('a session cookie that was altered, forged or has expired signs nobody in', async (t) => {
  const s = await site(t), b = browser(s.base);
  await signIn(b, s, 'github', 77);
  const good = b.jar.get('session'), [user] = s.app.store.raw.prepare('SELECT id FROM users').all();
  const as = async (value) => { const x = browser(s.base); x.jar.set('session', value); return (await x.go('/me')).status; };
  assert.equal(await as(good), 200);
  assert.equal(await as(good.slice(0, -2) + (good.endsWith('AA') ? 'BB' : 'AA')), 303, 'altered signature');
  assert.equal(await as(seal('a-guessed-secret-'.padEnd(40, 'x'), { u: user.id }, 3600)), 303, 'signed with another key');
  assert.equal(await as(Buffer.from(JSON.stringify({ p: { u: user.id }, e: 9e9 })).toString('base64url') + '.'), 303, 'no signature');
  s.clock.ms += 31 * 86400_000;
  assert.equal(await as(good), 303, 'older than 30 days');
});

test('signing out ends the session', async (t) => {
  const s = await site(t), b = browser(s.base);
  await signIn(b, s, 'github', 12);
  assert.equal((await b.go('/auth/signout', { method: 'POST' })).status, 303);
  assert.equal(b.jar.size, 0); assert.equal((await b.go('/me')).status, 303);
});

/* ---------- publishing ---------- */
test('publishing needs a sign-in, and a request from another site is refused', async (t) => {
  // catches: anonymous publishing, and another site's page acting with a signed-in visitor's cookie
  const s = await site(t), b = browser(s.base);
  assert.equal((await publish(b, {})).status, 401);
  await signIn(b, s, 'github', 31);
  const id = (await (await publish(b, {})).json()).id;
  for (const where of ['/api/graphs', '/g/' + id + '/delete', '/me/delete', '/auth/signout', '/api/study']) {
    assert.equal((await b.go(where, { method: 'POST', origin: 'https://elsewhere.example', body: { data: sample } })).status, 403, where);
    assert.equal((await b.go(where, { method: 'POST', origin: null, body: { data: sample } })).status, 403, where + ' with no Origin');
  }
  assert.equal((await b.go('/g/' + id)).status, 200); assert.equal((await b.go('/me')).status, 200);
});

test('a form on the site\'s own pages works when the browser sends it with Origin: null', async (t) => {
  // catches: Delete and Sign out refused in a real browser, which hides where a form post came from under a strict referrer policy
  const s = await site(t), b = browser(s.base);
  await signIn(b, s, 'github', 32);
  const { id } = await (await publish(b, {})).json();
  const post = (site_) => b.go('/g/' + id + '/delete', { method: 'POST', origin: 'null', headers: site_ ? { 'sec-fetch-site': site_ } : {} });
  assert.equal((await post('cross-site')).status, 403); assert.equal((await post('same-site')).status, 403); assert.equal((await post()).status, 403);
  assert.equal((await post('same-origin')).status, 303);
  assert.equal((await b.go('/g/' + id)).status, 404);
  assert.equal((await b.go('/')).headers.get('referrer-policy'), 'same-origin');
});

test('a published graph opens for a visitor who is not signed in, with the picture the maker saw', async (t) => {
  const s = await site(t), b = browser(s.base);
  await signIn(b, s, 'google', 'maker');
  const res = await publish(b, { title: 'My December', seed: 12, colorBy: 'model', listed: true });
  assert.equal(res.status, 201);
  const { id, url } = await res.json();
  assert.equal(url, s.base + '/g/' + id);
  const visitor = browser(s.base), pageRes = await visitor.go('/g/' + id), page = await pageRes.text();
  assert.equal(pageRes.status, 200);
  assert.ok(page.includes('<meta property="og:image" content="' + s.base + '/g/' + id + '/card.png">') && page.includes('summary_large_image'));
  assert.ok(page.includes('My December') && !page.includes('Delete this graph'), 'a visitor is not offered the delete button');
  // the stored picture is exactly what the browser drew before Publish was pressed
  const seen = Swarm.render(sample, { anonymize: true, title: 'My December', seed: 12, colorBy: 'model' }).svg;
  assert.equal(await (await visitor.go('/g/' + id + '/graph.svg')).text(), seen);
  assert.deepEqual(pngSize(Buffer.from(await (await visitor.go('/g/' + id + '/card.png')).arrayBuffer())), { png: true, width: 1200, height: 630 });
  assert.equal(pngSize(Buffer.from(await (await visitor.go('/g/' + id + '/graph.png')).arrayBuffer())).width, 2000);
  const counts = await (await visitor.go('/g/' + id + '/counts.json')).json();
  assert.equal(Swarm.render(counts, {}).stats.agents, sample.agents.length, 'the counts file opens in the tool again');
  assert.ok((await (await visitor.go('/gallery')).text()).includes('/g/' + id));
});

test('pictures drawn on the server have their text', () => {
  // catches: no font found on the server, which leaves every published picture without a single word
  assert.ok(fontsWork());
});

test('names that were sent with names switched off never reach the database, the page or the pictures', async (t) => {
  // catches: a browser bug (or a hand-made request) leaking project names and thread titles into a public graph
  const s = await site(t), b = browser(s.base);
  await signIn(b, s, 'github', 55);
  const leaky = JSON.parse(JSON.stringify(sample));
  leaky.agents[0].note = 'UNLISTED-FIELD'; leaky.extra = 'UNLISTED-FIELD'; leaky.window.owner = 'UNLISTED-FIELD';
  const { id } = await (await publish(b, { data: leaky, names: false })).json();
  const everywhere = s.everythingStored() + await (await b.go('/g/' + id)).text() + await (await b.go('/g/' + id + '/counts.json')).text();
  for (const g of sample.groups) assert.ok(!everywhere.includes(g.name), 'project name stored: ' + g.name);
  for (const a of sample.agents) assert.ok(!everywhere.includes(a.label), 'thread title stored: ' + a.label);
  assert.ok(!everywhere.includes('UNLISTED-FIELD'));
  // and with names on they are kept, because the person asked for that
  const named = await (await publish(b, { names: true })).json();
  assert.ok((await (await b.go('/g/' + named.id + '/graph.svg')).text()).includes('Storefront'));
});

test('a hostile headline or label cannot put markup on a page', async (t) => {
  const s = await site(t, { limits: { perHour: 50 } }), b = browser(s.base);
  await signIn(b, s, 'github', 66);
  const bad = '"><script>alert(1)</script><img src=x onerror=alert(2)>';
  const data = { groups: [{ id: 'g', name: bad }], agents: [{ id: 'a', group: 'g', label: bad, weight: 900, model: bad }], links: [], human: [{ to: 'a', n: 2 }] };
  const { id } = await (await publish(b, { data, names: true, title: bad, listed: true })).json();
  for (const where of ['/g/' + id, '/gallery', '/me', '/g/' + id + '/graph.svg']) {
    const text = await (await b.go(where)).text();
    assert.ok(!/<script>alert|<img src=x/.test(text), where);
  }
});

test('only the person who published a graph can delete it, and then it is gone everywhere', async (t) => {
  const s = await site(t), owner = browser(s.base), other = browser(s.base);
  await signIn(owner, s, 'github', 1); await signIn(other, s, 'github', 2);
  const { id } = await (await publish(owner, { listed: true })).json();
  assert.equal((await other.go('/g/' + id + '/delete', { method: 'POST' })).status, 403);
  assert.equal((await browser(s.base).go('/g/' + id + '/delete', { method: 'POST' })).status, 403);
  assert.equal((await owner.go('/g/' + id)).status, 200);
  assert.ok((await (await owner.go('/g/' + id)).text()).includes('Delete this graph'));
  assert.equal((await owner.go('/g/' + id + '/delete', { method: 'POST' })).status, 303);
  for (const where of ['', '/card.png', '/graph.png', '/graph.svg', '/counts.json']) assert.equal((await owner.go('/g/' + id + where)).status, 404, where);
  assert.ok(!(await (await owner.go('/gallery')).text()).includes(id));
  assert.equal(s.app.store.raw.prepare('SELECT COUNT(*) AS n FROM graphs').get().n, 0);
});

test('an administrator can delete any graph; nobody else gets the study file', async (t) => {
  const s = await site(t, { adminIds: ['uADMIN'] }), maker = browser(s.base), admin = browser(s.base);
  await signIn(maker, s, 'github', 1); await signIn(admin, s, 'github', 2);
  // make the second user the administrator named in the settings
  s.app.store.raw.prepare("UPDATE users SET id = 'uADMIN' WHERE id = (SELECT id FROM users ORDER BY rowid DESC LIMIT 1)").run();
  admin.jar.set('session', seal(SECRETS.sessionSecret, { u: 'uADMIN' }, 3600, s.clock.ms));
  await maker.go('/api/study', { method: 'POST', body: { data: sample } });
  const { id } = await (await publish(maker, {})).json();
  assert.equal((await admin.go('/g/' + id + '/delete', { method: 'POST' })).status, 303);
  assert.equal((await maker.go('/g/' + id)).status, 404);
  const file = await admin.go('/admin/study.jsonl'), lines = (await file.text()).trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(file.status, 200); assert.equal(lines.length, 1); assert.equal(lines[0].data.agents.length, sample.agents.length);
  assert.equal((await maker.go('/admin/study.jsonl')).status, 404);
  assert.equal((await browser(s.base).go('/admin/study.jsonl')).status, 404);
});

test('deleting an account removes its graphs and ends every session it had', async (t) => {
  const s = await site(t), b = browser(s.base), elsewhere = browser(s.base);
  await signIn(b, s, 'github', 8); await signIn(elsewhere, s, 'github', 8);
  const { id } = await (await publish(b, {})).json();
  assert.equal((await b.go('/me/delete', { method: 'POST' })).status, 303);
  assert.equal((await b.go('/g/' + id)).status, 404);
  assert.equal((await elsewhere.go('/me')).status, 303, 'the same account signed in on another device is signed out too');
  assert.equal(s.everythingStored(), '[[],[],[]]');
});

test('the limits hold: graphs per account, per hour, agents in a graph, size of a request', async (t) => {
  // catches: one account filling the disk, or one huge request tying up the server
  const s = await site(t, { limits: { perUser: 3, perHour: 2, maxAgents: 600, bodyBytes: 200_000 } }), b = browser(s.base);
  await signIn(b, s, 'github', 3);
  assert.equal((await publish(b, {})).status, 201); assert.equal((await publish(b, {})).status, 201);
  assert.equal((await publish(b, {})).status, 429, 'third in an hour');
  s.clock.ms += 2 * 3600_000;
  assert.equal((await publish(b, {})).status, 201);
  s.clock.ms += 2 * 3600_000;
  assert.equal((await publish(b, {})).status, 409, 'fourth graph for the account');
  assert.equal(s.app.store.raw.prepare('SELECT COUNT(*) AS n FROM graphs').get().n, 3);
  const many = { agents: Array.from({ length: 601 }, (_, k) => ({ id: 'x' + k })) };
  const roomy = await site(t, { limits: { perHour: 50, maxAgents: 600, bodyBytes: 200_000 } }), c = browser(roomy.base);
  await signIn(c, roomy, 'github', 4);
  assert.equal((await publish(c, { data: many })).status, 413);
  assert.equal((await publish(c, { data: { agents: [{ id: 'a', label: 'x'.repeat(250_000) }] } })).status, 413);
  for (const junk of ['not json', '{"data":5}', '{"data":{"agents":[]}}', 'null']) assert.equal((await c.go('/api/graphs', { method: 'POST', body: junk })).status, 400, junk);
  assert.equal(roomy.app.store.raw.prepare('SELECT COUNT(*) AS n FROM graphs').get().n, 0);
});

test('a graph built to take minutes to draw is refused, and the site keeps answering meanwhile', async (t) => {
  // catches: one crafted request stalling every other visitor (a 10,000-agent chain takes minutes to lay out)
  const s = await site(t, { limits: { drawMs: 2500 } }), b = browser(s.base);
  await signIn(b, s, 'github', 41);
  const chain = { agents: Array.from({ length: 10_000 }, (_, k) => ({ id: 'c' + k, parent: k ? 'c' + (k - 1) : null, weight: 5 })) };
  const started = Date.now(), slow = publish(b, { data: chain });
  await new Promise((r) => setTimeout(r, 150));
  const ping = Date.now(); assert.equal((await browser(s.base).go('/healthz')).status, 200);
  assert.ok(Date.now() - ping < 300, 'another visitor was answered while the graph was being drawn');
  const res = await slow;
  assert.equal(res.status, 422); assert.ok(Date.now() - started < 8000);
  assert.equal(s.app.store.raw.prepare('SELECT COUNT(*) AS n FROM graphs').get().n, 0);
  assert.equal((await publish(b, {})).status, 201, 'and the next ordinary graph still publishes');
  // the same for a graph that is quick to lay out but slow to turn into a PNG, which is native code that only a kill stops
  const dense = { agents: Array.from({ length: 1200 }, (_, k) => ({ id: 'r' + k, weight: 1 + k % 500 })), human: Array.from({ length: 1200 }, (_, k) => ({ to: 'r' + k, n: 1e7 })) };
  const again = Date.now();
  assert.equal((await publish(b, { data: dense })).status, 422);
  assert.ok(Date.now() - again < 6000, 'stopped at the limit, not when the renderer felt like finishing');
});

test('if the drawing process cannot be started, the request fails at once and gives its place back', async () => {
  // catches: a failed start that never reports back, leaving one of the site's few drawing places taken for ever
  const started = Date.now();
  await assert.rejects(draw({ data: sample, options: {}, svgBytes: 5e6, site: 'x' }, 20_000, '/no/such/node'));
  assert.ok(Date.now() - started < 2000);
});

test('requests sent at the same moment cannot slip past a limit together', async (t) => {
  // catches: several requests each passing the limit check before any of them has been stored
  const s = await site(t, { limits: { perUser: 1, studyPerDay: 1, atOnce: 8 } }), b = browser(s.base);
  await signIn(b, s, 'github', 42);
  const published = await Promise.all([1, 2, 3, 4].map((k) => publish(b, { seed: k })));
  assert.equal(published.filter((r) => r.status === 201).length, 1, published.map((r) => r.status).join(' '));
  assert.equal(s.app.store.raw.prepare('SELECT COUNT(*) AS n FROM graphs').get().n, 1);
  const added = await Promise.all([1, 2, 3, 4].map((k) => b.go('/api/study', { method: 'POST', body: { data: { agents: [{ id: 'a', weight: k }] } } })));
  assert.equal(added.filter((r) => r.status === 201).length, 1, added.map((r) => r.status).join(' '));
  assert.equal(s.app.store.raw.prepare('SELECT COUNT(*) AS n FROM study').get().n, 1);
  // and a burst larger than the site takes on at once is turned away, not queued
  const few = await site(t, { limits: { atOnce: 1 } }), c = browser(few.base), d = browser(few.base);
  await signIn(c, few, 'github', 1); await signIn(d, few, 'github', 2);
  const both = await Promise.all([publish(c, {}), publish(d, {})]);
  assert.deepEqual(both.map((r) => r.status).sort(), [201, 503]);
});

test('deleting a graph does not buy another attempt this hour, but it does give its space back', async (t) => {
  // catches: publish-and-delete in a loop to keep the server drawing, and a disk limit that stays hit for ever once reached
  const s = await site(t, { limits: { perHour: 3 } }), b = browser(s.base);
  await signIn(b, s, 'github', 43);
  const userId = s.app.store.raw.prepare('SELECT id FROM users').get().id;
  let graphBytes = 0;
  for (let k = 0; k < 3; k++) {
    const { id } = await (await publish(b, {})).json();
    graphBytes = s.app.store.bytesByUser(userId);
    await b.go('/g/' + id + '/delete', { method: 'POST' });
  }
  assert.equal((await publish(b, {})).status, 429);
  // room for one graph and a half
  const tight = await site(t, { limits: { diskBytes: s.app.store.bytesInUse() + Math.round(graphBytes * 1.6), perHour: 50 } }), c = browser(tight.base);
  await signIn(c, tight, 'github', 44);
  const first = await publish(c, {}); assert.equal(first.status, 201);
  assert.equal((await publish(c, { seed: 2 })).status, 503, 'the second would go over the limit');
  await c.go('/g/' + (await first.json()).id + '/delete', { method: 'POST' });
  assert.equal((await publish(c, { seed: 3 })).status, 201, 'the space the deleted graph used is free again');
});

test('deleting an account and signing in again does not start a fresh hourly count', async (t) => {
  // catches: delete account, sign in, repeat, to keep the server drawing without limit
  const s = await site(t, { limits: { perHour: 2 } }), b = browser(s.base);
  await signIn(b, s, 'github', 46);
  assert.equal((await publish(b, {})).status, 201); assert.equal((await publish(b, {})).status, 201);
  await b.go('/me/delete', { method: 'POST' });
  await signIn(b, s, 'github', 46);
  assert.equal((await b.go('/me')).status, 200);
  assert.equal((await publish(b, {})).status, 429);
  assert.ok(!s.everythingStored().includes('attempt'), 'the count is kept in memory only');
});

test('an upload that dawdles is dropped and holds nobody else up', async (t) => {
  // catches: a few connections that send a byte and then stall, each holding one of the site's few places
  const s = await site(t, { limits: { uploadMs: 300, uploadsAtOnce: 2 } });
  const net = await import('node:net'), port = new URL(s.base).port;
  const stall = () => new Promise((resolve) => {
    const sock = net.connect(+port, '127.0.0.1', () => sock.write('POST /api/study HTTP/1.1\r\nHost: 127.0.0.1\r\nOrigin: ' + s.base + '\r\nContent-Type: application/json\r\nContent-Length: 5000\r\n\r\n{"data":'));
    let got = ''; const started = Date.now();
    sock.on('data', (d) => { got += d; }); sock.on('error', () => {});
    sock.on('close', () => resolve({ ms: Date.now() - started, status: got.slice(9, 12) }));
  });
  const stalled = [stall(), stall()];
  await new Promise((r) => setTimeout(r, 100));
  const add = (k) => browser(s.base).go('/api/study', { method: 'POST', body: { data: { agents: [{ id: 'a', weight: k }] } } });
  assert.equal((await add(1)).status, 503, 'while both places are taken, a third upload is turned away at once');
  for (const r of await Promise.all(stalled)) { assert.ok(r.ms < 2000, 'dropped after ' + r.ms + ' ms'); assert.equal(r.status, '408'); }
  assert.equal((await add(2)).status, 201, 'and the places are free again');
});

test('one account cannot use more than its share of space', async (t) => {
  const s = await site(t, { limits: { bytesPerUser: 500_000 } }), b = browser(s.base);
  await signIn(b, s, 'github', 45);
  assert.equal((await publish(b, {})).status, 201); assert.equal((await publish(b, {})).status, 409);
});

test('a graph that was not listed stays out of the gallery', async (t) => {
  const s = await site(t), b = browser(s.base);
  await signIn(b, s, 'github', 21);
  const { id } = await (await publish(b, { listed: false })).json();
  assert.ok(!(await (await b.go('/gallery')).text()).includes(id));
  assert.equal((await browser(s.base).go('/g/' + id)).status, 200, 'but the link works');
});

test('a published page shows the charts, drawn from the stored counts with no names in them', async (t) => {
  // catches: charts missing from a published page, or a published chart carrying a name the owner did not publish
  const s = await site(t), b = browser(s.base);
  await signIn(b, s, 'github', 606);
  const { id } = await (await publish(b, { names: false })).json();
  const page = await (await browser(s.base).go('/g/' + id)).text();
  for (const title of Swarm.charts(Swarm.clean(sample, { names: false })).map((c) => c.title)) assert.ok(page.includes(title.replace(/&/g, '&amp;')), 'missing chart: ' + title);
  assert.equal((page.match(/<svg /g) || []).length, 5, 'the map and four charts');
  for (const g of sample.groups) assert.ok(!page.includes(g.name), 'a hidden project name is on the page: ' + g.name);
  const stored = JSON.parse(s.app.store.raw.prepare('SELECT data FROM graphs').get().data);
  assert.equal(stored.daily.length, sample.daily.length, 'the totals for each day are stored with the graph');
});

/* ---------- the study ---------- */
test('the study takes numbers from anyone, keeps no names and nothing about who sent them', async (t) => {
  // catches: names reaching the study when names are on, a contribution tied to an account, the same numbers counted twice
  const s = await site(t), b = browser(s.base);
  await signIn(b, s, 'github', 90210);                         // signed in, and with names in the data
  const first = await b.go('/api/study', { method: 'POST', body: { data: sample, names: true } });
  assert.equal(first.status, 201);
  const { added, remove } = await first.json();
  assert.ok(added && remove.startsWith(s.base + '/study/'));
  const rows = s.app.store.raw.prepare('SELECT * FROM study').all();
  assert.equal(rows.length, 1);
  assert.deepEqual(Object.keys(rows[0]).sort(), ['created', 'data', 'digest', 'id'], 'no account column');
  assert.match(rows[0].created, /^\d{4}-\d\d-\d\d$/);
  for (const g of sample.groups) assert.ok(!rows[0].data.includes(g.name));
  for (const a of sample.agents) assert.ok(!rows[0].data.includes(a.label));
  const userId = s.app.store.raw.prepare('SELECT id FROM users').get().id;
  assert.ok(!JSON.stringify(rows).includes(userId) && !JSON.stringify(rows).includes('90210'));
  assert.equal(Swarm.render(JSON.parse(rows[0].data), {}).stats.agents, sample.agents.length, 'the numbers are complete enough to redraw the picture');
  assert.equal(Swarm.charts(JSON.parse(rows[0].data)).length, 4, 'and every chart');
  // a visitor with no account can add too, is given no cookie, and the same numbers are kept once
  const anon = browser(s.base), second = await anon.go('/api/study', { method: 'POST', body: { data: sample } });
  assert.equal(second.status, 200); assert.deepEqual(await second.json(), { added: false });
  assert.equal(anon.jar.size, 0);
  // the link removes it, for whoever holds the link
  const where = new URL(remove).pathname;
  assert.equal((await anon.go(where)).status, 200);
  assert.equal((await anon.go(where + '/delete', { method: 'POST' })).status, 200);
  assert.equal(s.app.store.raw.prepare('SELECT COUNT(*) AS n FROM study').get().n, 0);
  assert.equal((await anon.go(where)).status, 404);
});

test('a visitor must agree to the study before the page reads their files, and the page says what is stored', async (t) => {
  // catches: the folder buttons working before the box is ticked, the sample being sent, or the agreement text losing what it promises
  const s = await site(t), home = await (await browser(s.base).go('/')).text(), src = repo('hosted/public/publish.js');
  assert.ok(home.indexOf('id="agree"') > 0 && home.indexOf('id="agree"') < home.indexOf('id="folder"'), 'the box comes before the folder button');
  assert.ok(!/id="agree"[^>]*checked/.test(home), 'the box starts empty');
  for (const words of ['Sent and stored:', 'Never sent:', 'Not linked to you.', 'removes them again', 'Rather share nothing?']) assert.ok(home.includes(words), words);
  assert.ok(src.includes("$(id).disabled = !agree.checked"), 'the folder and file inputs are off until the box is ticked');
  assert.ok(src.includes("if (busy || !shown || shown.sample || !agree.checked) return;"), 'nothing goes to the study without the tick, and the sample never does');
  assert.ok(!home.includes('Add my numbers to the study'), 'the old optional button is gone, so the page does not describe a choice it no longer offers');
});

test('newer numbers replace the entry the same visitor sent before, and nothing else', async (t) => {
  // catches: one person counted once per period they tried; an entry lost when the same numbers are sent twice; "replaces" removing with a made-up id
  const s = await site(t), b = browser(s.base);
  const one = (k, replaces) => b.go('/api/study', { method: 'POST', body: { data: { agents: [{ id: 'a', weight: k }] }, replaces } });
  const ids = () => s.app.store.raw.prepare('SELECT id FROM study ORDER BY id').all().map((r) => r.id);
  const first = await (await one(1)).json(), other = await (await one(7)).json();
  const second = await (await one(2, first.id)).json();
  assert.ok(second.added && second.remove.endsWith('/study/' + second.id));
  assert.deepEqual(ids(), [other.id, second.id].sort(), 'the first entry is gone, the stranger\'s is untouched');
  // the same numbers again, naming their own entry: it must stay
  assert.deepEqual(await (await one(2, second.id)).json(), { added: false });
  assert.deepEqual(ids(), [other.id, second.id].sort());
  // an id that is not one is ignored
  for (const bad of ['', 'x', '../users', { id: second.id }, 'a'.repeat(40)]) assert.equal((await one(100 + ids().length + String(bad).length, bad)).status, 201);
  assert.ok(ids().includes(second.id) && ids().includes(other.id));
});

test('the study stops taking numbers at its daily limit and starts again the next day', async (t) => {
  // catches: a flood filling the disk, since the study needs no sign-in
  const s = await site(t, { limits: { studyPerDay: 2 } }), b = browser(s.base);
  const one = (k) => b.go('/api/study', { method: 'POST', body: { data: { agents: [{ id: 'a', weight: k }] } } });
  assert.equal((await one(1)).status, 201); assert.equal((await one(2)).status, 201); assert.equal((await one(3)).status, 429);
  s.clock.ms += 86400_000;
  assert.equal((await one(3)).status, 201);
});

/* ---------- the promises, checked against the code ---------- */
test('the only script that sends anything is publish.js, and only to this site\'s two addresses', () => {
  // catches: a network call added anywhere in the page, or one that points somewhere else
  const src = repo('hosted/public/publish.js');
  assert.equal((src.match(/fetch\(/g) || []).length, 1, 'one place where anything is sent');
  assert.deepEqual([...src.matchAll(/send\('([^']+)'/g)].map((m) => m[1]).sort(), ['/api/graphs', '/api/study']);
  assert.ok(src.includes("data: Swarm.clean(shown.data, { names: shown.names })") && src.includes("var data = Swarm.clean(shown.data, { names: false })"), 'what is sent comes out of Swarm.clean');
  for (const api of ['XMLHttpRequest', 'WebSocket', 'sendBeacon', 'EventSource', 'importScripts', 'import(', 'http://', 'https://', 'eval(', 'document.write', 'window.open', 'postMessage', '.src', 'location.']) assert.ok(!src.includes(api), 'publish.js contains ' + api);
  // the files that read session data are the static page's, which the main test file keeps free of network calls
  for (const f of ['swarm.js', 'app.js']) assert.ok(!repo(f).includes('fetch('), f);
});

test('the server never looks at a visitor\'s address and writes no request log', () => {
  for (const f of ['hosted/server.mjs', 'hosted/src/app.mjs', 'hosted/src/auth.mjs', 'hosted/src/store.mjs', 'hosted/src/pages.mjs', 'hosted/src/picture.mjs']) {
    const src = repo(f);
    for (const word of ['remoteAddress', 'x-forwarded-for', 'x-real-ip', 'user-agent\']', 'req.headers[\'referer']) assert.ok(!src.includes(word), f + ' reads ' + word);
    for (const line of src.split('\n').filter((l) => /console\.(log|error|warn)/.test(l))) assert.ok(!/req\.(url|headers)|cookie|token|query/.test(line), 'a log line could carry request data: ' + line.trim());
  }
});

test('what the README says is stored is what the database can hold', () => {
  // catches: a column added to the database without the privacy statement saying so
  const readme = repo('README.md'), section = readme.slice(readme.indexOf('## The hosted site'), readme.indexOf('## How it counts'));
  const tables = [...SCHEMA.matchAll(/CREATE TABLE IF NOT EXISTS (\w+) \(([\s\S]*?)\n\);/g)].map((m) => [m[1], [...m[2].matchAll(/^\s+(\w+)\s+(?:TEXT|INTEGER|BLOB)/gm)].map((c) => c[1])]);
  assert.deepEqual(tables.map((x) => x[0]), ['users', 'graphs', 'study']);
  for (const [table, columns] of tables) for (const c of columns) assert.ok(section.includes('`' + table + '.' + c + '`'), 'README does not mention ' + table + '.' + c);
  assert.equal(PROVIDERS.github.scope, ''); assert.equal(PROVIDERS.google.scope, 'openid');
  assert.ok(section.includes('no scope') && section.includes('`openid`'));
});

test('no secret appears in anything the site sends', async (t) => {
  const s = await site(t), b = browser(s.base);
  await signIn(b, s, 'github', 5);
  const { id } = await (await publish(b, {})).json();
  for (const where of ['/', '/me', '/privacy', '/gallery', '/g/' + id, '/publish.js']) {
    const res = await b.go(where), text = await res.text() + JSON.stringify([...res.headers]);
    for (const secret of Object.values(SECRETS)) assert.ok(!text.includes(secret), where);
  }
});
