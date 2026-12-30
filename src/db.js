import { DatabaseSync } from 'node:sqlite';
import { hash, randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { chunkCode, usablePath, usableText } from './code.js';
import { containsSecret } from './secrets.js';
import { DEFAULTS } from './settings.js';

export const MAX_FACT_LENGTH = 2000;

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;
CREATE TABLE IF NOT EXISTS keys (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  hash TEXT NOT NULL UNIQUE,
  admin INTEGER NOT NULL DEFAULT 0,
  token_limit INTEGER NOT NULL DEFAULT 0, -- unused, kept so older databases still open
  tokens_used INTEGER NOT NULL DEFAULT 0, -- unused
  created_at INTEGER NOT NULL,
  revoked_at INTEGER
);
-- private_to is '' for facts every user can recall, else the owning key id.
CREATE TABLE IF NOT EXISTS options (name TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS facts (
  id INTEGER PRIMARY KEY,
  text TEXT NOT NULL,
  hash BLOB NOT NULL,
  private_to TEXT NOT NULL,
  author TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (hash, private_to)
);
CREATE VIRTUAL TABLE IF NOT EXISTS facts_fts USING fts5(
  text, content='facts', content_rowid='id', tokenize='porter unicode61'
);
-- Inserts are indexed in bulk by learn(), which is several times faster than a trigger per row.
CREATE TRIGGER IF NOT EXISTS facts_ad AFTER DELETE ON facts BEGIN
  INSERT INTO facts_fts(facts_fts, rowid, text) VALUES ('delete', old.id, old.text);
END;
-- What facts mean, as 768 small numbers each. Only the newest facts have one.
CREATE TABLE IF NOT EXISTS vectors (
  fact_id INTEGER PRIMARY KEY REFERENCES facts(id) ON DELETE CASCADE,
  vector BLOB NOT NULL
);
-- Hizuku's own thoughts about what one user has told it.
CREATE TABLE IF NOT EXISTS thoughts (
  id INTEGER PRIMARY KEY,
  key_id TEXT NOT NULL REFERENCES keys(id),
  kind TEXT NOT NULL,
  text TEXT NOT NULL,
  used INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  UNIQUE (key_id, text)
);
CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  key_id TEXT NOT NULL REFERENCES keys(id),
  title TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS conversations_key ON conversations(key_id, updated_at);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  content TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS messages_conversation ON messages(conversation_id, id);
-- private_to works as it does for facts. words holds camelCase names split into plain words.
CREATE TABLE IF NOT EXISTS code (
  id INTEGER PRIMARY KEY,
  project TEXT NOT NULL,
  path TEXT NOT NULL,
  line INTEGER NOT NULL,
  lines INTEGER NOT NULL,
  text TEXT NOT NULL,
  words TEXT NOT NULL,
  private_to TEXT NOT NULL,
  author TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS code_file ON code(project, path, author);
CREATE VIRTUAL TABLE IF NOT EXISTS code_fts USING fts5(
  path, text, words, content='code', content_rowid='id', tokenize='porter unicode61'
);
-- As with facts, inserts are indexed in bulk by learnCode().
CREATE TRIGGER IF NOT EXISTS code_ad AFTER DELETE ON code BEGIN
  INSERT INTO code_fts(code_fts, rowid, path, text, words) VALUES ('delete', old.id, old.path, old.text, old.words);
END;
`;

const STOPWORDS = new Set(
  ('a an and are as at be but by can did do does for from had has have he her him his how i if in is it its ' +
    'me my no not of on or our she so that the their them then there they this to us was we were what when ' +
    'where which who why will with would you your about tell know').split(' '),
);

const sha = (text) => hash('sha256', text);

/** Turns free text into a safe FTS5 query, or null when nothing is searchable. */
export function toFtsQuery(text) {
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const terms = [...new Set(words)].filter((w) => !STOPWORDS.has(w)).slice(0, 24);
  return terms.length ? terms.map((t) => `"${t}"`).join(' OR ') : null;
}

export class Store {
  constructor(path = ':memory:', { cacheMb = 64 } = {}) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(SCHEMA);
    this.db.exec(`PRAGMA cache_size = -${cacheMb * 1000}`);
    // More working memory for the search index halves the time it takes to add to it.
    this.db.exec("INSERT INTO facts_fts(facts_fts, rank) VALUES ('hashsize', 16777216)");
    // Columns added after the first release, for databases made before them.
    const columns = new Set(this.db.prepare('PRAGMA table_info(keys)').all().map((c) => c.name));
    if (!columns.has('revise')) this.db.exec('ALTER TABLE keys ADD COLUMN revise INTEGER NOT NULL DEFAULT 1');
    if (!columns.has('config')) this.db.exec("ALTER TABLE keys ADD COLUMN config TEXT NOT NULL DEFAULT '{}'");
    if (!columns.has('mood')) this.db.exec("ALTER TABLE keys ADD COLUMN mood TEXT NOT NULL DEFAULT 'null'");
    if (!columns.has('instructions')) this.db.exec("ALTER TABLE keys ADD COLUMN instructions TEXT NOT NULL DEFAULT ''");
    this.insertFact = this.db.prepare(
      `INSERT INTO facts (text, hash, private_to, author, created_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT DO NOTHING`,
    );
  }

  close() {
    this.db.close();
  }

  transaction(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  // --- API keys -----------------------------------------------------------

  createKey({ name, admin = false }) {
    const id = randomUUID();
    const secret = `hzk_${randomBytes(32).toString('base64url')}`;
    this.db
      .prepare('INSERT INTO keys (id, name, hash, admin, token_limit, created_at) VALUES (?, ?, ?, ?, 0, ?)')
      .run(id, name, sha(secret), admin ? 1 : 0, Date.now());
    return { id, name, admin, key: secret };
  }

  findKey(secret) {
    return this.db.prepare('SELECT * FROM keys WHERE hash = ? AND revoked_at IS NULL').get(sha(secret));
  }

  hasAdmin() {
    return !!this.db.prepare('SELECT 1 FROM keys WHERE admin = 1 AND revoked_at IS NULL').get();
  }

  listKeys() {
    return this.db
      .prepare('SELECT id, name, admin, created_at, revoked_at FROM keys ORDER BY created_at')
      .all();
  }

  revokeKey(id) {
    return this.db.prepare('UPDATE keys SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL').run(Date.now(), id)
      .changes > 0;
  }

  /** Every setting of a key. revise and instructions have their own columns, from before the others existed. */
  settings(keyId) {
    const row = this.db.prepare('SELECT revise, instructions, config FROM keys WHERE id = ?').get(keyId);
    return { ...DEFAULTS, ...JSON.parse(row.config), revise: !!row.revise, instructions: row.instructions };
  }

  /** Changes only the settings given. */
  saveSettings(keyId, change) {
    const { revise, instructions, ...config } = { ...this.settings(keyId), ...change };
    this.db
      .prepare('UPDATE keys SET revise = ?, instructions = ?, config = ? WHERE id = ?')
      .run(revise ? 1 : 0, instructions, JSON.stringify(config), keyId);
  }

  mood(keyId) {
    return JSON.parse(this.db.prepare('SELECT mood FROM keys WHERE id = ?').get(keyId).mood);
  }

  saveMood(keyId, mood) {
    this.db.prepare('UPDATE keys SET mood = ? WHERE id = ?').run(JSON.stringify(mood), keyId);
  }

  /** App-wide options, set by an admin. */
  option(name) {
    const row = this.db.prepare('SELECT value FROM options WHERE name = ?').get(name);
    return row && JSON.parse(row.value);
  }

  saveOption(name, value) {
    this.db
      .prepare('INSERT INTO options (name, value) VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value')
      .run(name, JSON.stringify(value));
  }

  // --- Mind ---------------------------------------------------------------

  thoughts(keyId) {
    return this.db.prepare('SELECT id, kind, text, used, created_at FROM thoughts WHERE key_id = ? ORDER BY id DESC').all(keyId);
  }

  /** Saves new thoughts and keeps only the newest 100. */
  addThoughts(keyId, thoughts) {
    const insert = this.db.prepare('INSERT OR IGNORE INTO thoughts (key_id, kind, text, created_at) VALUES (?, ?, ?, ?)');
    let added = 0;
    for (const t of thoughts) added += Number(insert.run(keyId, t.kind, t.text, Date.now()).changes);
    this.db
      .prepare('DELETE FROM thoughts WHERE key_id = ?1 AND id NOT IN (SELECT id FROM thoughts WHERE key_id = ?1 ORDER BY id DESC LIMIT 100)')
      .run(keyId);
    return added;
  }

  useThought(id) {
    this.db.prepare('UPDATE thoughts SET used = 1 WHERE id = ?').run(id);
  }

  forgetThought(id, keyId) {
    return this.db.prepare('DELETE FROM thoughts WHERE id = ? AND key_id = ?').run(id, keyId).changes > 0;
  }

  /** What one user has taught, newest first, after a given fact. */
  factsBy(author, after, limit) {
    return this.db.prepare('SELECT id, text FROM facts WHERE author = ? AND id > ? ORDER BY id DESC LIMIT ?').all(author, after, limit);
  }

  // --- Memory -------------------------------------------------------------

  /** Saves facts in one transaction. Duplicates and anything that looks like a credential are skipped. */
  learn(texts, { author, isPrivate = false }) {
    const result = { saved: 0, duplicates: 0, blocked: 0, invalid: 0 };
    const now = Date.now();
    const privateTo = isPrivate ? author : '';
    this.transaction(() => {
      const { last } = this.db.prepare('SELECT coalesce(max(id), 0) AS last FROM facts').get();
      for (const raw of texts) {
        const text = typeof raw === 'string' ? raw.trim() : '';
        if (!text || text.length > MAX_FACT_LENGTH) {
          result.invalid++;
        } else if (containsSecret(text)) {
          result.blocked++;
        } else {
          const digest = hash('sha256', text.toLowerCase(), 'buffer').subarray(0, 16);
          const { changes } = this.insertFact.run(text, digest, privateTo, author, now);
          if (changes) result.saved++;
          else result.duplicates++;
        }
      }
      if (result.saved) {
        this.db.prepare('INSERT INTO facts_fts(rowid, text) SELECT id, text FROM facts WHERE id > ?').run(last);
      }
    });
    return result;
  }

  /** Whether a fact is already known in the same words, ignoring order and little words. */
  knows(text, keyId) {
    const words = (t) => [...new Set((t.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => !STOPWORDS.has(w) && w !== 'user' && w !== 's'))].sort().join(' ');
    const wanted = words(text);
    return this.recall(text, keyId, 5).some((f) => words(f.text) === wanted);
  }

  recall(query, keyId, limit = 12) {
    const match = toFtsQuery(query);
    if (!match) return [];
    return this.db
      .prepare(
        `SELECT f.id, f.text, f.private_to <> '' AS private, f.created_at, facts_fts.rank AS rank
         FROM facts_fts JOIN facts f ON f.id = facts_fts.rowid
         WHERE facts_fts MATCH ? AND f.private_to IN ('', ?)
         ORDER BY facts_fts.rank LIMIT ?`,
      )
      .all(match, keyId, limit);
  }

  /** Facts by id, in the order given, leaving out other people's private ones. */
  factsById(ids, keyId) {
    const get = this.db.prepare(
      `SELECT id, text, private_to <> '' AS private, created_at FROM facts WHERE id = ? AND private_to IN ('', ?)`,
    );
    return ids.map((id) => get.get(id, keyId)).filter(Boolean);
  }

  loadVectors() {
    return this.db
      .prepare('SELECT fact_id, vector FROM vectors')
      .all()
      .map((r) => [r.fact_id, new Int8Array(r.vector.buffer, r.vector.byteOffset, r.vector.byteLength)]);
  }

  /** Newest first, looking only at the last `window` facts. */
  factsWithoutVectors(window, limit) {
    return this.db
      .prepare(
        `SELECT id, text FROM facts WHERE id > (SELECT coalesce(max(id), 0) FROM facts) - ?
         AND id NOT IN (SELECT fact_id FROM vectors) ORDER BY id DESC LIMIT ?`,
      )
      .all(window, limit);
  }

  saveVector(id, vector) {
    return this.db
      .prepare('INSERT OR IGNORE INTO vectors (fact_id, vector) SELECT id, ? FROM facts WHERE id = ?')
      .run(new Uint8Array(vector.buffer, vector.byteOffset, vector.byteLength), id).changes > 0;
  }

  /** Drops vectors of facts that are no longer among the newest, and returns their ids. */
  trimVectors(window) {
    return this.db
      .prepare('DELETE FROM vectors WHERE fact_id <= (SELECT coalesce(max(id), 0) FROM facts) - ? RETURNING fact_id')
      .all(window)
      .map((r) => r.fact_id);
  }

  countFacts(keyId) {
    return this.db.prepare(`SELECT count(*) AS n FROM facts WHERE private_to IN ('', ?)`).get(keyId).n;
  }

  recentFacts(keyId, limit = 50) {
    return this.db
      .prepare(
        `SELECT id, text, private_to <> '' AS private, created_at FROM facts
         WHERE private_to IN ('', ?) ORDER BY id DESC LIMIT ?`,
      )
      .all(keyId, limit);
  }

  /** Only the author can remove a fact; admins can also remove any shared one. */
  forget(id, key) {
    return this.db
      .prepare(`DELETE FROM facts WHERE id = ? AND (author = ? OR (? = 1 AND private_to = ''))`)
      .run(id, key.id, key.admin).changes > 0;
  }

  // --- Code ---------------------------------------------------------------

  /** Learns source files. A file learned again by the same author replaces its old version. */
  learnCode(project, files, { author, isPrivate = true }) {
    const result = { files: 0, lines: 0, skipped: 0 };
    const privateTo = isPrivate ? author : '';
    const remove = this.db.prepare('DELETE FROM code WHERE project = ? AND path = ? AND author = ?');
    const insert = this.db.prepare(
      'INSERT INTO code (project, path, line, lines, text, words, private_to, author) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    );
    this.transaction(() => {
      const added = [];
      for (const file of files) {
        const path = usablePath(file?.path);
        if (!path || !usableText(file.text)) {
          result.skipped++;
          continue;
        }
        added.push([path, chunkCode(file.text)]);
      }
      // Deletes come first, so every id after `last` is new and still needs indexing.
      const latest = new Map(added);
      for (const path of latest.keys()) remove.run(project, path, author);
      const { last } = this.db.prepare('SELECT coalesce(max(id), 0) AS last FROM code').get();
      for (const [path, chunks] of latest) {
        for (const c of chunks) {
          insert.run(project, path, c.line, c.lines, c.text, c.words, privateTo, author);
          result.lines += c.lines;
        }
        result.files++;
      }
      this.db
        .prepare('INSERT INTO code_fts(rowid, path, text, words) SELECT id, path, text, words FROM code WHERE id > ?')
        .run(last);
    });
    return result;
  }

  searchCode(query, keyId, limit = 5) {
    const match = toFtsQuery(query);
    if (!match) return [];
    return this.db
      .prepare(
        `SELECT c.project, c.path, c.line, c.lines, c.text FROM code_fts JOIN code c ON c.id = code_fts.rowid
         WHERE code_fts MATCH ? AND c.private_to IN ('', ?) ORDER BY code_fts.rank LIMIT ?`,
      )
      .all(match, keyId, limit);
  }

  listProjects(keyId) {
    return this.db
      .prepare(
        `SELECT project, count(DISTINCT path) AS files, sum(lines) AS lines, max(private_to = '') AS shared,
                max(author = ?) AS mine
         FROM code WHERE private_to IN ('', ?) GROUP BY project ORDER BY project`,
      )
      .all(keyId, keyId);
  }

  /** Same rule as forget(): your own code, or any shared code for admins. */
  forgetProject(project, key) {
    return this.transaction(
      () =>
        this.db
          .prepare(`DELETE FROM code WHERE project = ? AND (author = ? OR (? = 1 AND private_to = ''))`)
          .run(project, key.id, key.admin).changes > 0,
    );
  }

  // --- Conversations ------------------------------------------------------

  conversation(id, keyId) {
    return this.db.prepare('SELECT * FROM conversations WHERE id = ? AND key_id = ?').get(id, keyId);
  }

  /** Newest first. With a query, only chats whose title or messages contain it. */
  listConversations(keyId, query = '') {
    return this.db
      .prepare(
        `SELECT id, title, updated_at FROM conversations c
         WHERE key_id = ?1 AND (?2 = '' OR instr(lower(title), lower(?2)) OR EXISTS (
           SELECT 1 FROM messages WHERE conversation_id = c.id AND instr(lower(content), lower(?2))))
         ORDER BY updated_at DESC LIMIT 200`,
      )
      .all(keyId, query);
  }

  renameConversation(id, keyId, title) {
    return this.db.prepare('UPDATE conversations SET title = ? WHERE id = ? AND key_id = ?').run(title, id, keyId)
      .changes > 0;
  }

  /** Visible messages, oldest first, as {role, text}. */
  messages(conversationId) {
    return this.db
      .prepare('SELECT role, content FROM messages WHERE conversation_id = ? ORDER BY id')
      .all(conversationId)
      .map((m) => ({ role: m.role, text: m.content }));
  }

  /** Appends a finished turn, creating the conversation on its first turn. replaceLast swaps out the last turn. */
  saveTurn({ conversationId, keyId, title, messages, replaceLast = false }) {
    this.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO conversations (id, key_id, title, updated_at) VALUES (?, ?, ?, ?)
           ON CONFLICT (id) DO UPDATE SET updated_at = excluded.updated_at`,
        )
        .run(conversationId, keyId, title, Date.now());
      if (replaceLast) {
        this.db
          .prepare('DELETE FROM messages WHERE id IN (SELECT id FROM messages WHERE conversation_id = ? ORDER BY id DESC LIMIT 2)')
          .run(conversationId);
      }
      const insert = this.db.prepare('INSERT INTO messages (conversation_id, role, content) VALUES (?, ?, ?)');
      for (const m of messages) insert.run(conversationId, m.role, m.text);
    });
  }

  deleteConversation(id, keyId) {
    return this.db.prepare('DELETE FROM conversations WHERE id = ? AND key_id = ?').run(id, keyId).changes > 0;
  }
}
