/* Everything the hosted site keeps, in one SQLite file. The three CREATE TABLE statements below are the
 * whole of it: the privacy statement in the README is written from them, and a test compares the two. */
import { DatabaseSync } from 'node:sqlite';

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id           TEXT PRIMARY KEY,          -- random, made by this site
  provider     TEXT NOT NULL,             -- 'github' or 'google'
  account_hash TEXT NOT NULL UNIQUE,      -- keyed hash of the provider's account number; not reversible without the key
  created      TEXT NOT NULL              -- the day of the first sign-in
);
CREATE TABLE IF NOT EXISTS graphs (
  id       TEXT PRIMARY KEY,              -- random; it is the public link
  user_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created  TEXT NOT NULL,
  listed   INTEGER NOT NULL,              -- 1 if the owner asked for it to appear in the gallery
  names    INTEGER NOT NULL,              -- 1 if the owner published project names and thread titles
  options  TEXT NOT NULL,                 -- headline, layout seed and colouring, as JSON
  data     TEXT NOT NULL,                 -- the cleaned counts (Swarm.clean), as JSON
  headline TEXT NOT NULL,                 -- the three below are drawn from data and options at publish time
  summary  TEXT NOT NULL,
  svg      TEXT NOT NULL,
  png      BLOB NOT NULL,
  card     BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS study (
  id      TEXT PRIMARY KEY,              -- random; whoever added the numbers can remove them with it
  created TEXT NOT NULL,                 -- the day they were added
  digest  TEXT NOT NULL UNIQUE,          -- hash of data, so the same numbers added twice are kept once
  data    TEXT NOT NULL                  -- the cleaned counts with names always left out; no account, no link to a graph
);
CREATE INDEX IF NOT EXISTS graphs_by_listing ON graphs (listed, created);
CREATE INDEX IF NOT EXISTS graphs_by_user ON graphs (user_id, created);
`;

export function openStore(file) {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  const q = (sql) => db.prepare(sql);
  const sql = {
    userById: q('SELECT id, provider, created, account_hash FROM users WHERE id = ?'),
    userByHash: q('SELECT id, provider, created, account_hash FROM users WHERE account_hash = ?'),
    addUser: q('INSERT INTO users (id, provider, account_hash, created) VALUES (?, ?, ?, ?)'),
    dropUser: q('DELETE FROM users WHERE id = ?'),
    addGraph: q('INSERT INTO graphs (id, user_id, created, listed, names, options, data, headline, summary, svg, png, card) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    graph: q('SELECT id, user_id, created, listed, names, headline, summary, svg FROM graphs WHERE id = ?'),
    column: { png: q('SELECT png AS v FROM graphs WHERE id = ?'), card: q('SELECT card AS v FROM graphs WHERE id = ?'), svg: q('SELECT svg AS v FROM graphs WHERE id = ?') },
    counts: q('SELECT data, options, names, created FROM graphs WHERE id = ?'),
    dropGraph: q('DELETE FROM graphs WHERE id = ?'),
    listed: q('SELECT id, created, headline, summary FROM graphs WHERE listed = 1 ORDER BY created DESC, id LIMIT ? OFFSET ?'),
    byUser: q('SELECT id, created, listed, names, headline, summary FROM graphs WHERE user_id = ? ORDER BY created DESC, id'),
    countByUser: q('SELECT COUNT(*) AS n FROM graphs WHERE user_id = ?'),
    bytesByUser: q('SELECT COALESCE(SUM(LENGTH(data) + LENGTH(svg) + LENGTH(png) + LENGTH(card)), 0) AS n FROM graphs WHERE user_id = ?'),
    pages: q('PRAGMA page_count'), freePages: q('PRAGMA freelist_count'), pageSize: q('PRAGMA page_size'),
    countListed: q('SELECT COUNT(*) AS n FROM graphs WHERE listed = 1'),
    addStudy: q('INSERT OR IGNORE INTO study (id, created, digest, data) VALUES (?, ?, ?, ?)'),
    study: q('SELECT id, created FROM study WHERE id = ?'),
    dropStudy: q('DELETE FROM study WHERE id = ?'),
    studyOn: q('SELECT COUNT(*) AS n FROM study WHERE created = ?'),
    studyAll: q('SELECT id, created, data FROM study ORDER BY created, id'),
  };
  return {
    userById: (id) => sql.userById.get(id),
    userByHash: (hash) => sql.userByHash.get(hash),
    addUser: (u) => { sql.addUser.run(u.id, u.provider, u.accountHash, u.created); },
    /* deleting an account deletes its graphs with it (ON DELETE CASCADE) */
    dropUser: (id) => { sql.dropUser.run(id); },
    addGraph: (g) => { sql.addGraph.run(g.id, g.userId, g.created, g.listed ? 1 : 0, g.names ? 1 : 0, g.options, g.data, g.headline, g.summary, g.svg, g.png, g.card); },
    graph: (id) => sql.graph.get(id),
    column: (id, name) => { const row = sql.column[name].get(id); return row ? row.v : null; },
    counts: (id) => sql.counts.get(id),
    dropGraph: (id) => { sql.dropGraph.run(id); },
    listed: (limit, offset) => sql.listed.all(limit, offset),
    byUser: (userId) => sql.byUser.all(userId),
    countByUser: (userId) => sql.countByUser.get(userId).n,
    bytesByUser: (userId) => sql.bytesByUser.get(userId).n,
    bytesInUse: () => (sql.pages.get().page_count - sql.freePages.get().freelist_count) * sql.pageSize.get().page_size,
    countListed: () => sql.countListed.get().n,
    /* true if the numbers were new, false if the same numbers were already there */
    addStudy: (s) => sql.addStudy.run(s.id, s.created, s.digest, s.data).changes === 1,
    study: (id) => sql.study.get(id),
    dropStudy: (id) => { sql.dropStudy.run(id); },
    studyOn: (dayText) => sql.studyOn.get(dayText).n,
    studyAll: () => sql.studyAll.all(),
    close: () => db.close(),
    raw: db,
  };
}
