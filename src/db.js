import { DatabaseSync } from 'node:sqlite';
import { hash, randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { containsSecret } from './secrets.js';

export const DEFAULT_TOKEN_LIMIT = 5_000_000_000;
export const MAX_FACT_LENGTH = 2000;

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;
PRAGMA cache_size = -64000;
CREATE TABLE IF NOT EXISTS keys (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  hash TEXT NOT NULL UNIQUE,
  admin INTEGER NOT NULL DEFAULT 0,
  token_limit INTEGER NOT NULL,
  tokens_used INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  revoked_at INTEGER
);
-- private_to is '' for facts every user can recall, else the owning key id.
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
  constructor(path = ':memory:') {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(SCHEMA);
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

  createKey({ name, admin = false, tokenLimit = DEFAULT_TOKEN_LIMIT }) {
    const id = randomUUID();
    const secret = `hzk_${randomBytes(32).toString('base64url')}`;
    this.db
      .prepare('INSERT INTO keys (id, name, hash, admin, token_limit, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, name, sha(secret), admin ? 1 : 0, tokenLimit, Date.now());
    return { id, name, admin, token_limit: tokenLimit, key: secret };
  }

  findKey(secret) {
    return this.db.prepare('SELECT * FROM keys WHERE hash = ? AND revoked_at IS NULL').get(sha(secret));
  }

  hasAdmin() {
    return !!this.db.prepare('SELECT 1 FROM keys WHERE admin = 1 AND revoked_at IS NULL').get();
  }

  listKeys() {
    return this.db
      .prepare('SELECT id, name, admin, token_limit, tokens_used, created_at, revoked_at FROM keys ORDER BY created_at')
      .all();
  }

  revokeKey(id) {
    return this.db.prepare('UPDATE keys SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL').run(Date.now(), id)
      .changes > 0;
  }

  addUsage(keyId, tokens) {
    this.db.prepare('UPDATE keys SET tokens_used = tokens_used + ? WHERE id = ?').run(tokens, keyId);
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

  recall(query, keyId, limit = 12) {
    const match = toFtsQuery(query);
    if (!match) return [];
    return this.db
      .prepare(
        `SELECT f.id, f.text, f.private_to <> '' AS private, f.created_at
         FROM facts_fts JOIN facts f ON f.id = facts_fts.rowid
         WHERE facts_fts MATCH ? AND f.private_to IN ('', ?)
         ORDER BY facts_fts.rank LIMIT ?`,
      )
      .all(match, keyId, limit);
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

  // --- Conversations ------------------------------------------------------

  conversation(id, keyId) {
    return this.db.prepare('SELECT * FROM conversations WHERE id = ? AND key_id = ?').get(id, keyId);
  }

  listConversations(keyId) {
    return this.db
      .prepare('SELECT id, title, updated_at FROM conversations WHERE key_id = ? ORDER BY updated_at DESC LIMIT 200')
      .all(keyId);
  }

  /** Visible messages, oldest first, as {role, text}. */
  messages(conversationId) {
    return this.db
      .prepare('SELECT role, content FROM messages WHERE conversation_id = ? ORDER BY id')
      .all(conversationId)
      .map((m) => ({ role: m.role, text: m.content }));
  }

  /** Appends a finished turn, creating the conversation on its first turn. */
  saveTurn({ conversationId, keyId, title, messages }) {
    this.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO conversations (id, key_id, title, updated_at) VALUES (?, ?, ?, ?)
           ON CONFLICT (id) DO UPDATE SET updated_at = excluded.updated_at`,
        )
        .run(conversationId, keyId, title, Date.now());
      const insert = this.db.prepare('INSERT INTO messages (conversation_id, role, content) VALUES (?, ?, ?)');
      for (const m of messages) insert.run(conversationId, m.role, m.text);
    });
  }

  deleteConversation(id, keyId) {
    return this.db.prepare('DELETE FROM conversations WHERE id = ? AND key_id = ?').run(id, keyId).changes > 0;
  }
}
