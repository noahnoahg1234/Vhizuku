// Small language models get long sums wrong, so arithmetic in a message is worked out exactly first.
const SUM = /(?<![\w.])[-(]*\d[\d,]*(?:\.\d+)?(?:\s*(?:[-+*/^%x×÷()]|\*\*)\s*[-(]*\d[\d,]*(?:\.\d+)?\)*)+(?![\w.]*\w)/g;
const LOOKS_LIKE_DATE = /^\d{1,4}([-/])\d{1,2}\1\d{1,4}$/;

/** Evaluates + - * / % ^ and brackets. Returns null when the text is not a valid sum. */
export function evaluate(text) {
  const tokens = text.replaceAll(',', '').replaceAll('**', '^').replace(/[x×]/g, '*').replaceAll('÷', '/').match(/\d+(?:\.\d+)?|[-+*/%^()]/g) ?? [];
  let i = 0;
  const primary = () => {
    const t = tokens[i++];
    if (t === '-') return -power();
    if (t === '(') {
      const value = sum();
      if (tokens[i++] !== ')') throw new Error('bracket');
      return value;
    }
    if (!/^\d/.test(t ?? '')) throw new Error('number');
    return Number(t);
  };
  const power = () => {
    const base = primary();
    if (tokens[i] !== '^') return base;
    i++;
    return base ** power();
  };
  const product = () => {
    let value = power();
    while ('*/%'.includes(tokens[i] ?? ' ')) {
      const op = tokens[i++];
      const right = power();
      value = op === '*' ? value * right : op === '/' ? value / right : value % right;
    }
    return value;
  };
  function sum() {
    let value = product();
    while (tokens[i] === '+' || tokens[i] === '-') value = tokens[i++] === '+' ? value + product() : value - product();
    return value;
  }
  try {
    const value = sum();
    return i === tokens.length && Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

/** Every sum found in a message, solved, as "12 * 3 = 36" lines. */
export function solveSums(text) {
  const lines = [];
  for (const [found, percent, of] of text.matchAll(/(\d+(?:\.\d+)?)\s*%\s*of\s*(\d[\d,]*(?:\.\d+)?)/gi)) {
    lines.push(`${found} = ${Number(((Number(percent) * Number(of.replaceAll(',', ''))) / 100).toPrecision(15))}`);
  }
  for (const [found] of text.matchAll(SUM)) {
    if (LOOKS_LIKE_DATE.test(found.trim())) continue;
    const value = evaluate(found);
    // Past this size JavaScript numbers stop being exact.
    if (value === null || Math.abs(value) > Number.MAX_SAFE_INTEGER) continue;
    lines.push(`${found.trim()} = ${Number(value.toPrecision(15))}`);
  }
  return lines.slice(0, 5);
}
