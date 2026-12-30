// Turns a web page into readable text. It reads the page once from start to end, so a hostile page cannot make it slow.
const RAW = new Set(['script', 'style', 'noscript', 'template', 'svg', 'iframe', 'textarea']);
const BLOCKS = new Set(['p', 'div', 'li', 'ul', 'ol', 'tr', 'table', 'br', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'section', 'article', 'main', 'header', 'footer', 'nav', 'aside', 'pre', 'blockquote', 'dt', 'dd', 'figcaption', 'form', 'option']);
const EXTRAS = new Set(['nav', 'footer', 'aside', 'form', 'button', 'select']);
const BODY = new Set(['main', 'article']);
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', copy: '©', reg: '®', trade: '™', hellip: '…', mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', bull: '•', middot: '·', euro: '€', pound: '£', yen: '¥', deg: '°', times: '×', eacute: 'é' };
const MAX_LINKS = 200;

export function decode(text) {
  return text.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z]{2,8}));/gi, (all, hex, dec, name) => {
    if (name) return NAMED[name] ?? NAMED[name.toLowerCase()] ?? all;
    const code = hex ? parseInt(hex, 16) : Number(dec);
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : '';
  });
}

/** Finds where a tag that starts at `from` ends. A "<" outside quotes means it was not a tag after all. */
function tagEnd(html, from) {
  let quote = '';
  for (let i = from; i < html.length; i++) {
    const c = html[i];
    if (quote) {
      if (c === quote) quote = '';
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '>') return { end: i, ok: true };
    else if (c === '<') return { end: i - 1, ok: false };
  }
  return { end: html.length - 1, ok: false };
}

export function readHtml(html, url) {
  // Three versions: everything, everything but menus and forms, and only the marked main part.
  const all = [];
  const clean = [];
  const main = [];
  const links = [];
  const seen = new Set([url]);
  const lower = html.toLowerCase();
  let title = null;
  let titled = false;
  let extras = 0;
  let body = 0;
  let link = null;

  const put = (text) => {
    if (titled) title += text;
    else {
      all.push(text);
      if (!extras) clean.push(text);
      if (body && !extras) main.push(text);
      if (link && link.text.length < 300) link.text += text;
    }
  };
  const endLink = () => {
    if (!link) return;
    const text = decode(link.text).replace(/\s+/g, ' ').trim().slice(0, 120);
    try {
      const target = new URL(decode(link.href), url);
      target.hash = '';
      if (text && /^https?:$/.test(target.protocol) && !seen.has(target.href) && links.length < MAX_LINKS) {
        seen.add(target.href);
        links.push({ text, url: target.href });
      }
    } catch { /* not a usable address */ }
    link = null;
  };

  for (let i = 0; i < html.length;) {
    const open = html.indexOf('<', i);
    if (open < 0) {
      put(html.slice(i));
      break;
    }
    if (open > i) put(html.slice(i, open));
    if (html.startsWith('<!--', open)) {
      const end = html.indexOf('-->', open + 4);
      i = end < 0 ? html.length : end + 3;
      continue;
    }
    const { end, ok } = tagEnd(html, open + 1);
    const tag = ok ? /^<(\/?)([a-z][a-z0-9]*)/i.exec(html.slice(open, open + 30)) : null;
    if (!ok) put(html.slice(open, end + 1));
    i = end + 1;
    if (!tag) continue;
    const closing = tag[1] === '/';
    const name = tag[2].toLowerCase();
    if (RAW.has(name) && !closing) {
      const close = lower.indexOf(`</${name}`, i);
      i = close < 0 ? html.length : close;
      continue;
    }
    if (name === 'title') {
      if (closing) titled = false;
      else if (title === null) {
        title = '';
        titled = true;
      }
    } else if (EXTRAS.has(name)) extras = Math.max(0, extras + (closing ? -1 : 1));
    else if (BODY.has(name)) body = Math.max(0, body + (closing ? -1 : 1));
    else if (name === 'a') {
      endLink();
      const href = closing ? null : /\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(html.slice(open, Math.min(end, open + 4000)));
      if (href) link = { href: (href[1] ?? href[2] ?? href[3]).trim(), text: '' };
    }
    if (BLOCKS.has(name)) put('\n');
  }
  endLink();
  const tidy = (parts) => decode(parts.join('')).replace(/[^\S\n]+/g, ' ').split('\n').map((l) => l.trim()).filter(Boolean).join('\n');
  let text = tidy(main);
  if (text.length < 200) text = tidy(clean);
  if (text.length < 200) text = tidy(all);
  return { title: decode(title ?? '').replace(/\s+/g, ' ').trim(), text, links };
}
