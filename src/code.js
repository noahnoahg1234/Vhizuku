import { redactCodeSecrets } from './secrets.js';

const LINES_PER_CHUNK = 40;
const MAX_CHUNK = 2000;
const MAX_FILE = 1024 * 1024;

const SKIP_DIRS = /(^|\/)(node_modules|\.git|\.svn|\.venv|venv|__pycache__|dist|build|target|vendor|\.next|\.gradle|\.idea)\//;
const SKIP_FILES = /(^|\/)(\.env[^/]*|id_[a-z0-9]+|package-lock\.json|yarn\.lock|pnpm-lock\.yaml|[^/]+\.(pem|key|p12|pfx|jks|keystore|min\.js|min\.css|map|lock))$/i;

/** Normalizes a path, or returns null when the file should not be learned. */
export function usablePath(path) {
  if (typeof path !== 'string') return null;
  const clean = path.replaceAll('\\', '/').replace(/^\/+/, '').trim();
  if (!clean || clean.length > 500 || SKIP_DIRS.test(clean) || SKIP_FILES.test(clean)) return null;
  return clean;
}

export function usableText(text) {
  return typeof text === 'string' && text.length <= MAX_FILE && text.trim() !== '' && !text.includes('\0');
}

/** "getUserName HTTPServer" -> "get user name http server", so plain words find camelCase names. */
function splitNames(text) {
  const words = new Set();
  for (const [name] of text.matchAll(/[A-Za-z][a-z0-9]*[A-Z][A-Za-z0-9]*/g)) {
    for (const part of name.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z0-9]+/g) ?? []) words.add(part.toLowerCase());
  }
  return [...words].join(' ');
}

/** Splits a file into searchable pieces of whole lines, hiding lines that hold credentials. */
export function chunkCode(text) {
  const lines = redactCodeSecrets(text.replaceAll('\r\n', '\n')).split('\n');
  if (lines.at(-1) === '') lines.pop();
  const chunks = [];
  let start = 0;
  let size = 0;
  const flush = (end) => {
    const body = lines.slice(start, end).join('\n').slice(0, MAX_CHUNK);
    if (body.trim()) chunks.push({ line: start + 1, lines: end - start, text: body, words: splitNames(body) });
    start = end;
    size = 0;
  };
  for (let i = 0; i < lines.length; i++) {
    if (i > start && (i - start >= LINES_PER_CHUNK || size + lines[i].length > MAX_CHUNK)) flush(i);
    size += lines[i].length + 1;
  }
  flush(lines.length);
  return chunks;
}
