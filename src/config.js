const env = process.env;

export const config = {
  db: env.HIZUKU_DB || 'data/hizuku.db',
  // Set only to use a model other than the ones offered in Settings.
  brain: env.HIZUKU_BRAIN || null,
  think: env.HIZUKU_THINK === '1',
  brainDir: env.HIZUKU_BRAIN_DIR || 'data/models',
  meaning: env.HIZUKU_MEANING !== '0',
  files: env.HIZUKU_FILES || 'hizuku-files',
  contextSize: env.HIZUKU_CONTEXT ? Number(env.HIZUKU_CONTEXT) : null,
  host: env.HOST || '127.0.0.1',
  port: Number(env.PORT || 3000),
};

if (config.contextSize !== null && (!Number.isSafeInteger(config.contextSize) || config.contextSize < 4096)) {
  throw new Error('HIZUKU_CONTEXT must be a whole number of at least 4096.');
}
