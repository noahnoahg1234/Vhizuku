const LONG = 300;
const MAX = 1000;

/** Splits text into single things to learn: short lines whole, long ones by sentence. Headings and scraps are dropped. */
export function splitThings(text, prefix = '') {
  const things = [];
  const add = (t) => {
    const thing = t.trim();
    if (thing.length < 3 || !/[\p{L}\p{N}]/u.test(thing) || /^=+[^=]*=+$/.test(thing)) return;
    things.push(prefix + thing);
  };
  for (const line of text.split(/\r?\n/)) {
    if (line.length <= LONG) {
      add(line);
      continue;
    }
    for (const sentence of line.split(/(?<=[.!?]["')]?)\s+(?=["'(]?[\p{Lu}\p{N}])/u)) {
      if (sentence.length <= MAX) add(sentence);
      else for (let i = 0; i < sentence.length; i += MAX) add(sentence.slice(i, i + MAX));
    }
  }
  return things;
}
