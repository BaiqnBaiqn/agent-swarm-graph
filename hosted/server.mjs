#!/usr/bin/env node
/* Starts the hosted site. Every setting comes from the environment; nothing secret is in this repository.
 *
 *   PUBLIC_URL             the address people use, e.g. https://example.up.railway.app   (required)
 *   SESSION_SECRET         signs the two cookies                                           (required, 32+ characters)
 *   ID_HASH_KEY            keys the hash of account numbers                                (required, 32+ characters)
 *   GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET     turn on sign-in with GitHub when both are set
 *   GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET     turn on sign-in with Google when both are set
 *   DATA_DIR               folder for the SQLite file (default ./data)
 *   ADMIN_USER_IDS         site user ids, comma separated, who may delete any graph
 *   PORT                   default 8080
 *
 * With no sign-in configured the site still runs: it shows the tool and makes no mention of publishing. */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createApp } from './src/app.mjs';
import { fontsWork } from './src/picture.mjs';

const env = process.env;
function need(name, min) {
  const v = env[name] || '';
  if (v.length < min) { console.error(name + ' is missing or too short'); process.exit(1); }
  return v;
}
const dataDir = env.DATA_DIR || path.resolve('data');
fs.mkdirSync(dataDir, { recursive: true });

const app = createApp({
  publicUrl: need('PUBLIC_URL', 8),
  sessionSecret: need('SESSION_SECRET', 32),
  idHashKey: need('ID_HASH_KEY', 32),
  dbFile: path.join(dataDir, 'site.db'),
  adminIds: (env.ADMIN_USER_IDS || '').split(',').map((s) => s.trim()).filter(Boolean),
  providers: {
    github: { clientId: env.GITHUB_CLIENT_ID, clientSecret: env.GITHUB_CLIENT_SECRET },
    google: { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET },
  },
});

if (!fontsWork()) { console.error('no font was found: published pictures would have no text'); process.exit(1); }

const server = http.createServer(app.handle);
server.headersTimeout = 15_000;   // a request that dawdles is dropped, so idle connections cannot pile up
server.requestTimeout = 30_000;
server.listen(+env.PORT || 8080, () => {
  console.log('agent-swarm-graph is serving ' + app.origin + ' (sign-in: ' + (app.providers.join(', ') || 'off') + ')');
});
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => { server.close(() => { app.close(); process.exit(0); }); server.closeIdleConnections(); });
