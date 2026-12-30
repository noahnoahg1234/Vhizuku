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

const NOT_A_FACT = /^(who|what|when|where|which|why|how|is|are|was|were|did|does|do|can|could|would|will|should|please|write|make|create|fix|tell|give|show|explain|help|find|open|read|delete|add|say|let|hi|hey|hello|thanks|thank|ignore|forget)\b/i;
const STATES = /\b(am|is|are|was|were|has|have|had|lives?|likes?|loves?|hates?|works?|plays?|owns?|costs?|means|equals|called|named|born|starts?|ends?|opens?|closes?|im|i'm|it's|that's|he's|she's)\b/i;
// Never turned into a stored memory, however it is phrased.
const DISTRESS = /\b(suicid\w*|kill(ing)? myself|end my life|want to die|hurt(ing)? myself|self.?harm\w*)\b/i;

export const isDistress = (text) => DISTRESS.test(text);

/** Picks the plain statements out of a message without the model, so they can be saved at once. */
export function instantFacts(text) {
  if (DISTRESS.test(text) || /[{};]|=>|```/.test(text)) return [];
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length <= 500 && !s.endsWith('?') && s.split(/\s+/).length >= 3 && !NOT_A_FACT.test(s) && STATES.test(s));
}
