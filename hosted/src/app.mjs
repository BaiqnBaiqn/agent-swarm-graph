/* The hosted site: one request handler, no framework.
 *
 * The graph is made in the visitor's browser by ../../swarm.js, exactly as on the static page. This
 * server adds what a static page cannot do: sign-in, publishing a finished graph to a public link, and
 * taking a graph's numbers into a study when its maker offers them. It never receives session files.
 * Two requests carry data, POST /api/graphs and POST /api/study, each sent only when a button is pressed,
 * and what they carry is passed through Swarm.clean again before anything is stored. */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { openStore } from './store.mjs';
import { PROVIDERS, seal, unseal, readCookies, cookie, randomId, accountHash, begin, finish } from './auth.mjs';
import { toPng, cardSvg, count } from './picture.mjs';
import { draw, TooSlow } from './draw.mjs';
import * as pages from './pages.mjs';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const Swarm = require(path.join(ROOT, 'swarm.js'));
const SAMPLE = require(path.join(ROOT, 'sample/sample.js'));

export const LIMITS = {
  bodyBytes: 1_500_000,   // the counts of a 10,000-agent graph are about 1.1 MB
  maxAgents: 10_000,
  perUser: 20,
  perHour: 6,             // attempts, so deleting a graph does not buy another go
  bytesPerUser: 40_000_000,
  drawMs: 15_000,         // a graph that takes longer than this to draw is refused (the sample takes a tenth of a second)
  svgBytes: 5_000_000,
  atOnce: 2,              // graphs being drawn, or study numbers being read, at the same moment
  studyPerDay: 400,       // across everyone: the study takes no sign-in, so this is what stops a flood
  diskBytes: 800_000_000, // stop taking new graphs and numbers before the 1 GB disk fills; raise it with the disk
  labelChars: 80,
  titleChars: 120,
};
const SESSION_DAYS = 30, SIGNIN_MINUTES = 10, PAGE_SIZE = 24;

/* Sent with every response. connect-src 'self' is the hosted page's version of the static page's
 * connect-src 'none': the browser may talk to this site and to nothing else. */
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";
const HEADERS = {
  'content-security-policy': CSP,
  'referrer-policy': 'same-origin',   // other sites are told nothing about where a visitor came from
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'cross-origin-opener-policy': 'same-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), interest-cohort=()',
};

/* The files the browser may fetch, by address. Three of them are the static page's own files. */
const FILES = {
  '/swarm.js': ['swarm.js', 'text/javascript'],
  '/app.js': ['app.js', 'text/javascript'],
  '/style.css': ['style.css', 'text/css'],
  '/sample/sample.js': ['sample/sample.js', 'text/javascript'],
  '/publish.js': ['hosted/public/publish.js', 'text/javascript'],
  '/hosted.css': ['hosted/public/hosted.css', 'text/css'],
  '/favicon.svg': ['hosted/public/favicon.svg', 'image/svg+xml'],
  '/robots.txt': ['hosted/public/robots.txt', 'text/plain'],
};

class Refusal extends Error {
  constructor(status, text) { super(text); this.status = status; }
}

/* The tool's markup is cut out of the static page, so the two cannot drift apart. */
function cut(page, name) {
  const a = page.indexOf('<!-- ' + name + ':start'), b = page.indexOf('<!-- ' + name + ':end -->');
  if (a < 0 || b < a) throw new Error('index.html has lost its ' + name + ' markers');
  return page.slice(page.indexOf('-->', a) + 3, b).trim();
}

export function createApp(config) {
  const origin = new URL(config.publicUrl).origin, secure = origin.startsWith('https:');
  const limits = Object.assign({}, LIMITS, config.limits);
  const fetch = config.fetch || globalThis.fetch;
  const now = config.now || Date.now;
  const store = openStore(config.dbFile);
  const admins = new Set(config.adminIds || []);
  const providers = Object.keys(PROVIDERS).filter((p) => config.providers && config.providers[p] && config.providers[p].clientId && config.providers[p].clientSecret);
  const names = { session: (secure ? '__Host-' : '') + 'session', signin: (secure ? '__Host-' : '') + 'signin' };

  const files = new Map();
  for (const [url, [file, type]] of Object.entries(FILES)) {
    const body = fs.readFileSync(path.join(ROOT, file));
    files.set(url, { body, type: type + '; charset=utf-8', etag: '"' + crypto.createHash('sha256').update(body).digest('base64url').slice(0, 22) + '"' });
  }
  const staticPage = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const tool = cut(staticPage, 'tool'), counts = cut(staticPage, 'counts');
  const samplePic = Swarm.render(SAMPLE, {});
  let sampleCard = null;   // drawn on first request

  /* ---------- answers ---------- */
  function send(res, status, type, body, extra) {
    res.writeHead(status, Object.assign({ 'content-type': type, 'cache-control': 'no-store' }, HEADERS, secure ? { 'strict-transport-security': 'max-age=31536000' } : {}, extra));
    res.end(body);
  }
  const page = (res, status, body, extra) => send(res, status, 'text/html; charset=utf-8', body, extra);
  const json = (res, status, body) => send(res, status, 'application/json; charset=utf-8', JSON.stringify(body));
  const redirect = (res, to, cookies) => send(res, 303, 'text/plain; charset=utf-8', 'See ' + to, Object.assign({ location: to }, cookies ? { 'set-cookie': cookies } : {}));
  function cached(req, res, type, body, etag) {
    const headers = { 'cache-control': 'no-cache', etag };
    if (req.headers['if-none-match'] === etag) return send(res, 304, type, '', headers);
    send(res, 200, type, body, headers);
  }
  const notFound = (res, ctx) => page(res, 404, pages.message(ctx, { title: 'Nothing here', text: 'That page does not exist, or what it showed has been deleted.' }));

  /* ---------- who is asking ---------- */
  function context(req) {
    const jar = readCookies(req.headers.cookie);
    const session = unseal(config.sessionSecret, jar[names.session], now());
    const user = session && session.u ? store.userById(session.u) : null;   // a deleted account's cookie stops working
    return { origin, providers, user: user || null, isAdmin: !!user && admins.has(user.id), jar };
  }
  /* A request that changes something must come from this site's own pages. Browsers say where a POST
   * came from in Origin, or, for a form sent under a strict referrer policy, as "null" plus
   * Sec-Fetch-Site, which a page cannot set or forge. SameSite=Lax already keeps the session cookie
   * off cross-site POSTs; this is the second lock. */
  function sameOrigin(req) {
    const from = req.headers.origin;
    if (from && from !== 'null') return from === origin;
    return req.headers['sec-fetch-site'] === 'same-origin';
  }
  function readBody(req, max) {
    return new Promise((resolve, reject) => {
      if (+req.headers['content-length'] > max) { req.resume(); return reject(new Refusal(413, 'That graph is too large to publish.')); }
      const chunks = []; let size = 0;
      req.on('data', (c) => { size += c.length; if (size > max) { req.destroy(); reject(new Refusal(413, 'That graph is too large to publish.')); } else chunks.push(c); });
      req.on('end', () => resolve(Buffer.concat(chunks)));
      req.on('error', reject);
    });
  }

  /* ---------- sign-in ---------- */
  const callbackUrl = (p) => origin + '/auth/' + p + '/callback';
  function startSignIn(res, p, query) {
    const { url, pending } = begin(p, config.providers[p], callbackUrl(p));
    pending.next = query.get('next') === 'publish' ? '/#publish' : '/';
    redirect(res, url, cookie(names.signin, seal(config.sessionSecret, pending, SIGNIN_MINUTES * 60, now()), { maxAge: SIGNIN_MINUTES * 60, secure }));
  }
  async function finishSignIn(res, ctx, p, query) {
    const pending = unseal(config.sessionSecret, ctx.jar[names.signin], now());
    const clear = cookie(names.signin, '', { maxAge: 0, secure });
    let number;
    try { number = await finish(p, config.providers[p], callbackUrl(p), Object.fromEntries(query), pending, { fetch, now: now() }); }
    catch (err) {
      // the reason only: these messages are fixed text from auth.mjs and carry nothing the visitor sent
      console.error('sign-in with ' + p + ' failed: ' + err.message);
      return page(res, 400, pages.message(ctx, { title: 'Sign-in did not finish', text: 'Nothing was stored. Please try again from the start.' }), { 'set-cookie': clear });
    }
    const hash = accountHash(config.idHashKey, p, number);
    let user = store.userByHash(hash);
    if (!user) {
      user = { id: 'u' + randomId(9), provider: p, accountHash: hash, created: new Date(now()).toISOString().slice(0, 10) };
      store.addUser(user);
    }
    const session = cookie(names.session, seal(config.sessionSecret, { u: user.id }, SESSION_DAYS * 86400, now()), { maxAge: SESSION_DAYS * 86400, secure });
    redirect(res, pending.next || '/', [session, clear]);
  }

  /* ---------- what a browser may send ---------- */
  async function readGraph(req) {
    if (diskUsed() >= limits.diskBytes) throw full();
    let body;
    try { body = JSON.parse((await readBody(req, limits.bodyBytes)).toString('utf8')); } catch (err) { throw err instanceof Refusal ? err : new Refusal(400, 'That was not a graph.'); }
    if (!body || typeof body !== 'object' || !body.data || typeof body.data !== 'object' || !Array.isArray(body.data.agents)) throw new Refusal(400, 'That was not a graph.');
    if (body.data.agents.length > limits.maxAgents) throw new Refusal(413, 'Graphs of more than ' + limits.maxAgents.toLocaleString('en-US') + ' agents are too large for this site. Try a shorter period.');
    return body;
  }
  /* Whatever the browser sent, only what Swarm.clean keeps goes any further: known fields, ids
   * renumbered, and no project names or thread titles unless names were asked for. */
  function cleaned(sent, showNames) {
    const data = Swarm.clean(sent, { names: showNames });
    if (!data.agents.length) throw new Refusal(400, 'That graph has no agents in it.');
    const cap = (n) => Math.min(1e7, Math.max(0, Math.round(+n) || 0));
    data.agents.forEach((a) => { a.label = a.label.slice(0, limits.labelChars); a.weight = Math.max(1, cap(a.weight)); });
    for (const list of [data.links, data.human, data.auto]) list.forEach((x) => { x.n = cap(x.n); });
    return data;
  }
  /* Bytes in use inside the database, not the size of its file: deleting a graph frees its pages for
   * the next one, though the file itself does not shrink. */
  const diskUsed = () => store.bytesInUse();
  const full = () => new Refusal(503, 'The site is full for now. Please try again another day.');
  /* Only a few heavy requests at a time, and the rest are told to come back, so that a burst cannot
   * pile up work or slip several requests past a limit that each of them checked before any had finished. */
  let working = 0;
  async function oneOfFew(job) {
    if (working >= limits.atOnce) throw new Refusal(503, 'The site is busy. Please try again in a moment.');
    working++;
    try { return await job(); } finally { working--; }
  }

  /* ---------- the study: numbers only, from anyone, tied to no one ---------- */
  async function addToStudy(req, res) {
    const today = new Date(now()).toISOString().slice(0, 10);
    const enough = () => { if (store.studyOn(today) >= limits.studyPerDay) throw new Refusal(429, 'The study has taken all it can for today. Please try again tomorrow.'); };
    enough();
    const sent = await oneOfFew(() => readGraph(req));
    const data = JSON.stringify(cleaned(sent.data, false));   // names are left out whatever was sent
    const id = randomId(12), digest = crypto.createHash('sha256').update(data).digest('hex');
    // nothing below waits, so the limits are checked and the row written as one step
    enough();
    if (diskUsed() + data.length >= limits.diskBytes) throw full();
    const added = store.addStudy({ id, created: today, digest, data });
    json(res, added ? 201 : 200, added ? { added: true, remove: origin + '/study/' + id } : { added: false });
  }

  /* ---------- publishing ---------- */
  const attempts = new Map();   // user id -> times of this hour's attempts; kept in memory, never written down
  const publishing = new Set();   // user ids with a graph being drawn right now
  function allowed(userId) {
    if (store.countByUser(userId) >= limits.perUser) throw new Refusal(409, 'You have reached the limit of ' + limits.perUser + ' graphs. Delete one to publish another.');
    if (store.bytesByUser(userId) >= limits.bytesPerUser) throw new Refusal(409, 'Your graphs have used the space each account gets. Delete one to publish another.');
  }
  async function publish(req, res, ctx) {
    if (!ctx.user) throw new Refusal(401, 'Sign in to publish.');
    const userId = ctx.user.id, hourAgo = now() - 3600_000;
    allowed(userId);
    const recent = (attempts.get(userId) || []).filter((t) => t > hourAgo);
    if (recent.length >= limits.perHour) throw new Refusal(429, 'That is a lot of graphs in one hour. Try again later.');
    if (publishing.has(userId)) throw new Refusal(429, 'Your last graph is still being published. Wait for it to finish.');
    attempts.set(userId, recent.concat(now()));
    for (const [id, times] of attempts) if (!times.some((t) => t > hourAgo)) attempts.delete(id);
    publishing.add(userId);
    try {
      const graph = await oneOfFew(async () => {
        const body = await readGraph(req);
        const showNames = body.names === true, data = cleaned(body.data, showNames);
        const options = {
          title: String(body.title == null ? '' : body.title).replace(/\s+/g, ' ').trim().slice(0, limits.titleChars),
          seed: Math.min(1e6, Math.max(1, Math.round(+body.seed) || 7)),
          colorBy: body.colorBy === 'model' ? 'model' : null,
        };
        let pic;
        try { pic = await draw(data, { anonymize: !showNames, title: options.title || undefined, seed: options.seed, colorBy: options.colorBy || undefined }, limits.drawMs); }
        catch (err) { if (err instanceof TooSlow) throw new Refusal(422, 'That graph takes too long to draw here. Try a shorter period.'); throw err; }
        if (pic.svg.length > limits.svgBytes) throw new Refusal(413, 'That graph makes too large a picture for this site. Try a shorter period.');
        const s = pic.stats;
        return {
          id: randomId(8), userId, created: new Date(now()).toISOString(), listed: body.listed === true, names: showNames,
          options: JSON.stringify(options), data: JSON.stringify(data), headline: pic.title,
          summary: count(s.agents, 'agent') + ', ' + count(s.a2a, 'message') + ' between agents, ' + count(s.human, 'prompt') + ' typed' + (s.models ? ', ' + count(s.models, 'model') : ''),
          svg: pic.svg, png: await toPng(pic.svg, 2400), card: await toPng(cardSvg(pic, new URL(origin).host), 1200),
        };
      });
      // nothing below waits, so the limits are checked again and the row written as one step
      if (!store.userById(userId)) throw new Refusal(401, 'Sign in to publish.');
      allowed(userId);
      if (diskUsed() + graph.data.length + graph.svg.length + graph.png.length + graph.card.length >= limits.diskBytes) throw full();
      store.addGraph(graph);
      json(res, 201, { id: graph.id, url: origin + '/g/' + graph.id });
    } finally { publishing.delete(userId); }
  }

  function removeGraph(res, ctx, id) {
    const g = store.graph(id);
    if (!g) return notFound(res, ctx);
    if (!ctx.user || (g.user_id !== ctx.user.id && !ctx.isAdmin)) throw new Refusal(403, 'Only the person who published a graph can delete it.');
    store.dropGraph(id);
    redirect(res, '/me');
  }

  /* ---------- routes ---------- */
  async function route(req, res) {
    const url = new URL(req.url, origin), where = url.pathname, ctx = context(req);
    let m;

    if (req.method === 'GET' || req.method === 'HEAD') {
      const file = files.get(where);
      if (file) return cached(req, res, file.type, file.body, file.etag);
      if (where === '/') return page(res, 200, pages.home(ctx, { sampleSvg: samplePic.svg, tool, counts }));
      if (where === '/healthz') return send(res, 200, 'text/plain; charset=utf-8', 'ok');
      if (where === '/privacy') return page(res, 200, pages.privacy(ctx, { limits }));
      if (where === '/card.png') {
        sampleCard = sampleCard || await toPng(cardSvg(Object.assign({}, samplePic, { title: 'A picture of your AI agents\' work' }), new URL(origin).host), 1200);
        return cached(req, res, 'image/png', sampleCard, '"sample-' + Swarm.version + '"');
      }
      if (where === '/gallery') {
        const total = store.countListed(), last = Math.max(1, Math.ceil(total / PAGE_SIZE));
        const n = Math.min(last, Math.max(1, parseInt(url.searchParams.get('page'), 10) || 1));
        return page(res, 200, pages.gallery(ctx, { list: store.listed(PAGE_SIZE, (n - 1) * PAGE_SIZE), page: n, pages: last }));
      }
      if (where === '/me') return ctx.user ? page(res, 200, pages.account(ctx, { list: store.byUser(ctx.user.id), limit: limits.perUser })) : redirect(res, '/');
      if ((m = /^\/auth\/(github|google)$/.exec(where)) && providers.includes(m[1])) return startSignIn(res, m[1], url.searchParams);
      if ((m = /^\/auth\/(github|google)\/callback$/.exec(where)) && providers.includes(m[1])) return finishSignIn(res, ctx, m[1], url.searchParams);
      if ((m = /^\/study\/([\w-]{12,24})$/.exec(where))) return store.study(m[1]) ? page(res, 200, pages.studyEntry(ctx, store.study(m[1]))) : notFound(res, ctx);
      if (where === '/admin/study.jsonl') {
        if (!ctx.isAdmin) return notFound(res, ctx);
        return send(res, 200, 'application/x-ndjson; charset=utf-8', store.studyAll().map((r) => '{"id":' + JSON.stringify(r.id) + ',"added":"' + r.created + '","data":' + r.data + '}\n').join(''));
      }
      if ((m = /^\/g\/([\w-]{6,24})$/.exec(where))) {
        const g = store.graph(m[1]);
        return g ? page(res, 200, pages.graphPage(ctx, g)) : notFound(res, ctx);
      }
      if ((m = /^\/g\/([\w-]{6,24})\/(graph\.png|card\.png|graph\.svg|counts\.json)$/.exec(where))) {
        const id = m[1], etag = '"' + id + '"';   // a graph never changes after it is published
        if (m[2] === 'counts.json') {
          const row = store.counts(id);
          if (!row) return notFound(res, ctx);
          return cached(req, res, 'application/json; charset=utf-8', row.data, etag);
        }
        const body = store.column(id, m[2] === 'graph.png' ? 'png' : m[2] === 'card.png' ? 'card' : 'svg');
        if (!body) return notFound(res, ctx);
        return cached(req, res, m[2].endsWith('.svg') ? 'image/svg+xml; charset=utf-8' : 'image/png', body, etag);
      }
      return notFound(res, ctx);
    }

    if (req.method === 'POST') {
      if (!sameOrigin(req)) throw new Refusal(403, 'That request did not come from this site.');
      if (where === '/api/graphs') return publish(req, res, ctx);
      if (where === '/api/study') return addToStudy(req, res);
      if ((m = /^\/study\/([\w-]{12,24})\/delete$/.exec(where))) {
        store.dropStudy(m[1]);
        return page(res, 200, pages.message(ctx, { title: 'Removed', text: 'Those numbers are no longer in the study.' }));
      }
      if (where === '/auth/signout') return redirect(res, '/', cookie(names.session, '', { maxAge: 0, secure }));
      if ((m = /^\/g\/([\w-]{6,24})\/delete$/.exec(where))) return removeGraph(res, ctx, m[1]);
      if (where === '/me/delete') {
        if (ctx.user) store.dropUser(ctx.user.id);
        return redirect(res, '/', cookie(names.session, '', { maxAge: 0, secure }));
      }
      return notFound(res, ctx);
    }
    send(res, 405, 'text/plain; charset=utf-8', 'Method not allowed', { allow: 'GET, HEAD, POST' });
  }

  async function handle(req, res) {
    try { await route(req, res); }
    catch (err) {
      const refusal = err instanceof Refusal;
      if (!refusal) console.error('request failed: ' + (err && err.stack || err));
      if (res.headersSent) return res.end();
      const status = refusal ? err.status : 500, text = refusal ? err.message : 'Something went wrong on the server.';
      if ((req.url || '').startsWith('/api/')) return json(res, status, { error: text });
      page(res, status, pages.message({ origin, providers, user: null, isAdmin: false }, { title: 'That did not work', text }));
    }
  }

  return { handle, store, providers, origin, limits, close: () => store.close() };
}
