// Memory is shared between users, so credentials and card numbers must never reach it.
const PATTERN = new RegExp(
  [
    String.raw`\b(?:sk|pk|rk)[-_][A-Za-z0-9_-]{16,}`,
    String.raw`\bhzk_[A-Za-z0-9_-]{16,}`,
    String.raw`\bgh[pousr]_[A-Za-z0-9]{20,}`,
    String.raw`\bgithub_pat_[A-Za-z0-9_]{20,}`,
    String.raw`\bhf_[A-Za-z0-9]{20,}`,
    String.raw`\bxox[a-z]-[A-Za-z0-9-]{10,}`,
    String.raw`\bAKIA[A-Z0-9]{16}\b`,
    String.raw`\bAIza[A-Za-z0-9_-]{30,}`,
    String.raw`-----BEGIN [A-Z ]*PRIVATE KEY-----`,
    String.raw`\b[Pp]ass(?:word|code|wd)\b\s*(?:is|=|:)\s*\S+`,
    String.raw`\b\d{3}-\d{2}-\d{4}\b`,
  ].join('|'),
);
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

export function containsSecret(text) {
  if (PATTERN.test(text)) return true;
  return (text.match(CARD) ?? []).some((m) => passesLuhn(m.replace(/\D/g, '')));
}
