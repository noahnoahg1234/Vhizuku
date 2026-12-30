import { DEFAULT_TOKEN_LIMIT } from './db.js';

const env = process.env;

export const config = {
  db: env.HIZUKU_DB || 'data/hizuku.db',
  brain: env.HIZUKU_BRAIN || 'hf:unsloth/Qwen3-4B-Instruct-2507-GGUF/Qwen3-4B-Instruct-2507-Q4_K_M.gguf',
  brainDir: env.HIZUKU_BRAIN_DIR || 'data/models',
  files: env.HIZUKU_FILES || 'hizuku-files',
  contextSize: Number(env.HIZUKU_CONTEXT || 8192),
  tokenLimit: Number(env.HIZUKU_TOKEN_LIMIT || DEFAULT_TOKEN_LIMIT),
  host: env.HOST || '127.0.0.1',
  port: Number(env.PORT || 3000),
};

if (!Number.isSafeInteger(config.tokenLimit) || config.tokenLimit < 0) {
  throw new Error('HIZUKU_TOKEN_LIMIT must be a whole number.');
}
if (!Number.isSafeInteger(config.contextSize) || config.contextSize < 4096) {
  throw new Error('HIZUKU_CONTEXT must be a whole number of at least 4096.');
}
