/* Sign-in: the OAuth 2 authorization-code flow for GitHub and Google, written out by hand so every
 * request the server makes on a visitor's behalf can be read here.
 *
 * What it asks for: GitHub with no scope (public profile, no repository access), Google with "openid"
 * alone. What it keeps: the provider's stable account number, passed straight through a keyed hash.
 * The access token and everything else in the provider's answer are dropped when the function returns. */
import crypto from 'node:crypto';

export const PROVIDERS = {
  github: {
    label: 'GitHub',
    scope: '',
    authorize: 'https://github.com/login/oauth/authorize',
    token: 'https://github.com/login/oauth/access_token',
    user: 'https://api.github.com/user',
  },
  google: {
    label: 'Google',
    scope: 'openid',
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    issuers: ['https://accounts.google.com', 'accounts.google.com'],
  },
};

const b64url = (buf) => Buffer.from(buf).toString('base64url');
export const randomId = (bytes = 9) => b64url(crypto.randomBytes(bytes));
const hmac = (key, text) => crypto.createHmac('sha256', key).update(text).digest('base64url');
function sameText(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/* A value the browser holds but cannot change: payload, expiry, and a signature over both. */
export function seal(secret, payload, ttlSeconds, now = Date.now()) {
  const body = b64url(JSON.stringify({ p: payload, e: Math.floor(now / 1000) + ttlSeconds }));
  return body + '.' + hmac(secret, body);
}
export function unseal(secret, value, now = Date.now()) {
  const [body, sig, extra] = String(value || '').split('.');
  if (!body || !sig || extra !== undefined || !sameText(sig, hmac(secret, body))) return null;
  try {
    const { p, e } = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    return typeof e === 'number' && e * 1000 > now ? p : null;
  } catch { return null; }
}

export function readCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const k = part.indexOf('=');
    if (k > 0) out[part.slice(0, k).trim()] = part.slice(k + 1).trim();
  }
  return out;
}
export function cookie(name, value, { maxAge, secure }) {
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
}

/* The only thing stored about who someone is. Without the key the hash cannot be turned back into an
 * account number, and account numbers cannot be tried one by one against a leaked copy of the database. */
export function accountHash(key, provider, accountNumber) {
  return crypto.createHmac('sha256', key).update(provider + ':' + accountNumber).digest('hex');
}

/* Step 1: where to send the visitor, and what to remember (in a sealed cookie) until they come back. */
export function begin(provider, conf, redirectUri) {
  const p = PROVIDERS[provider];
  const pending = { provider, state: randomId(16), verifier: randomId(32), nonce: randomId(16) };
  const url = new URL(conf.authorize || p.authorize);
  url.searchParams.set('client_id', conf.clientId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('state', pending.state);
  url.searchParams.set('code_challenge', b64url(crypto.createHash('sha256').update(pending.verifier).digest()));
  url.searchParams.set('code_challenge_method', 'S256');
  if (p.scope) url.searchParams.set('scope', p.scope);
  if (provider === 'google') url.searchParams.set('nonce', pending.nonce);
  return { url: url.toString(), pending };
}

/* Step 2: the visitor is back with a code. Returns the provider's account number, or throws. */
export async function finish(provider, conf, redirectUri, query, pending, { fetch, now = Date.now() }) {
  const p = PROVIDERS[provider];
  if (!pending || pending.provider !== provider) throw new Error('sign-in was not started in this browser');
  if (!query.state || !sameText(query.state, pending.state)) throw new Error('state does not match');
  if (!query.code) throw new Error(query.error ? 'the provider or the visitor declined' : 'no code');

  const tokenRes = await fetch(conf.token || p.token, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams({
      grant_type: 'authorization_code', code: String(query.code), redirect_uri: redirectUri,
      client_id: conf.clientId, client_secret: conf.clientSecret, code_verifier: pending.verifier,
    }),
  });
  const token = await tokenRes.json().catch(() => ({}));
  if (!tokenRes.ok || token.error) throw new Error('the code was not accepted');

  if (provider === 'github') {
    if (!token.access_token) throw new Error('no token');
    const userRes = await fetch(conf.user || p.user, {
      headers: { authorization: 'Bearer ' + token.access_token, accept: 'application/vnd.github+json', 'user-agent': 'agent-swarm-graph' },
    });
    const user = await userRes.json().catch(() => ({}));
    if (!userRes.ok || !Number.isSafeInteger(user.id)) throw new Error('no account number');
    return String(user.id);
  }

  /* Google answers with an ID token. It came straight from Google's token address over TLS, in reply to
   * this server's own secret, so its claims are checked but its signature is not (OpenID Connect Core
   * 3.1.3.7 allows exactly this). Only "sub", the account number, is used. */
  let claims;
  try { claims = JSON.parse(Buffer.from(String(token.id_token).split('.')[1], 'base64url').toString('utf8')); }
  catch { throw new Error('no ID token'); }
  if (!(conf.issuers || p.issuers).includes(claims.iss)) throw new Error('wrong issuer');
  if (claims.aud !== conf.clientId) throw new Error('token was made for another site');
  if (!(claims.exp * 1000 > now)) throw new Error('token has expired');
  if (!claims.nonce || !sameText(claims.nonce, pending.nonce)) throw new Error('nonce does not match');
  if (typeof claims.sub !== 'string' || !/^[\x21-\x7e]{1,255}$/.test(claims.sub)) throw new Error('no account number');
  return claims.sub;
}
