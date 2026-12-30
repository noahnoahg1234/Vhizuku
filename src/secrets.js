// Memory can be shared between users, so credentials and card numbers must never reach it.
const TOKENS = [
  String.raw`\b(?:sk|pk|rk)[-_][A-Za-z0-9_-]{16,}`,
  String.raw`\bhzk_[A-Za-z0-9_-]{16,}`,
  String.raw`\bgh[pousr]_[A-Za-z0-9]{20,}`,
  String.raw`\bgithub_pat_[A-Za-z0-9_]{20,}`,
  String.raw`\bhf_[A-Za-z0-9]{20,}`,
  String.raw`\bxox[a-z]-[A-Za-z0-9-]{10,}`,
  String.raw`\bAKIA[A-Z0-9]{16}\b`,
  String.raw`\bAIza[A-Za-z0-9_-]{30,}`,
  String.raw`-----BEGIN [A-Z ]*PRIVATE KEY-----`,
];
const PATTERN = new RegExp(
  [
    ...TOKENS,
    String.raw`\b[Pp]ass(?:word|code|wd)\b\s*(?:is|=|:)\s*\S+`,
    String.raw`\b\d{3}-\d{2}-\d{4}\b`,
  ].join('|'),
);
// In code, "password = input()" is fine: only quoted values count.
const CODE_SECRET = new RegExp(
  [
    ...TOKENS,
    String.raw`(?:passw(?:or)?d|passwd|secret|token|api_?key)['"]?\s*[:=]+\s*['"\x60][^'"\x60\s]{6,}['"\x60]`,
  ].join('|'),
  'i',
);
const HIDDEN = '[line hidden: it looked like a secret]';
const CARD = /\b\d(?:[ -]?\d){12,18}\b/g;

function passesLuhn(digits) {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1 && (d *= 2) > 9) d -= 9;
    sum += d;
  }
  return sum % 10 === 0;
}

export function redactCodeSecrets(text) {
  let inKey = false;
  // Most files have nothing to hide, so test the whole text before going line by line.
  if (!CODE_SECRET.test(text)) return text;
  return text
    .split('\n')
    .map((line) => {
      if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(line)) inKey = true;
      const hide = inKey || CODE_SECRET.test(line);
      if (/-----END [A-Z ]*PRIVATE KEY-----/.test(line)) inKey = false;
      return hide ? HIDDEN : line;
    })
    .join('\n');
}

export function containsSecret(text) {
  if (PATTERN.test(text)) return true;
  return (text.match(CARD) ?? []).some((m) => passesLuhn(m.replace(/\D/g, '')));
}
