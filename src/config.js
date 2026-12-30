import { DEFAULT_TOKEN_LIMIT } from './db.js';

const env = process.env;

export const config = {
  db: env.HIZUKU_DB || 'data/hizuku.db',
  model: env.HIZUKU_MODEL || 'claude-opus-5-6',
  effort: env.HIZUKU_EFFORT || 'medium',
  tokenLimit: Number(env.HIZUKU_TOKEN_LIMIT || DEFAULT_TOKEN_LIMIT),
  host: env.HOST || '127.0.0.1',
  port: Number(env.PORT || 3000),
};

if (!Number.isSafeInteger(config.tokenLimit) || config.tokenLimit < 0) {
  throw new Error('HIZUKU_TOKEN_LIMIT must be a whole number.');
}
