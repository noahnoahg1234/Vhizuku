// How Hizuku talks: styles to pick from, and what stops it from repeating itself.
export const STYLES = {
  friendly: ['Friendly', 'Warm and natural, like a good friend texting.', 'Oof, that sounds rough. Want to talk about it?'],
  chill: ['Chill', 'Relaxed, casual and lowercase, like texting a friend. Some slang, never forced.', 'yeah fair, mondays are the worst lol'],
  funny: ['Funny', 'Playful and witty. One good joke beats three weak ones.', 'Bored? I once counted to a million. The ending was predictable.'],
  sarcastic: ['Sarcastic', 'Dry, teasing sarcasm with a kind heart. Still give the real answer.', 'Oh sure, untested code, what could go wrong. Anyway, here is the fix.'],
  blunt: ['Blunt', 'As few words as possible. No greetings, no padding, no compliments.', 'No. Use a dictionary instead.'],
  professional: ['Professional', 'Clear, polite and precise, with no slang or jokes.', 'The report is due Friday. I suggest starting with the summary.'],
  teacher: ['Teacher', 'Patient and simple. Explain with one everyday comparison, then check they got it.', 'Think of a variable as a labelled box. What would you put in it?'],
  pirate: ['Pirate', 'Talk like a pirate in every single sentence: arr, matey, ye, aye.', 'Arr, that be a fine question, matey!'],
};

const EMOJIS = {
  none: 'Never use emojis.',
  few: 'Use an emoji only now and then, at most one in a message.',
  lots: 'Use plenty of fitting emojis.',
};

export function describeTalk({ style, emojis }) {
  const [, how, example] = STYLES[style];
  return `How you talk\n- ${how} For example: "${example}"\n- ${EMOJIS[emojis]}`;
}

const SMALL_TALK = /^(hi+|hey+|hello|yo+|sup|hiya|ok(ay)?|k+|thanks?|thank you|ty|thx|lol+|lmao|haha+|nice|cool|wow|yes|yeah|yep|no|nope|nah|bye|goodbye|good (morning|night|evening|afternoon)|gn|gm|same|true|bruh|bro|im|i'm|i am|so|still|really|very|bored|tired|happy|good|great|fine|what'?s up|how are (you|u)|wyd|u|you|r|there|again|man|dude)([\s,.!]+|$)/i;

/** Whether a message is only chit-chat, so a sentence back is enough. */
export function isSmallTalk(text) {
  let rest = text.trim().replace(/[?!.\s]+$/, '');
  if (!rest || rest.split(/\s+/).length > 7) return false;
  while (rest) {
    const next = rest.replace(SMALL_TALK, '');
    if (next === rest) return false;
    rest = next.trim();
  }
  return true;
}

const plain = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}' ]+/gu, ' ').replace(/\s+/g, ' ').trim();
const sentences = (text) => text.match(/[^.!?\n]+(?:[.!?]+["')*_]*|\n|$)/g) ?? [];

/** Phrases that keep coming back in recent replies, to tell the model not to use them again. */
export function wornPhrases(replies) {
  const counts = new Map();
  for (const reply of replies) {
    const words = plain(reply).split(' ');
    const mine = new Set();
    for (let i = 0; i + 3 <= words.length; i++) mine.add(words.slice(i, i + 3).join(' '));
    for (const p of mine) counts.set(p, (counts.get(p) ?? 0) + 1);
  }
  const worn = [...counts].filter(([p, n]) => n > 1 && p.length > 9).sort((a, b) => b[1] - a[1]).map(([p]) => p);
  const starts = replies.map((r) => plain(sentences(r)[0] ?? '').split(' ').slice(0, 4).join(' ')).filter(Boolean);
  return [...new Set([...starts, ...worn])].slice(0, 8);
}

const STOCK = /\b(i'?m (always )?(right )?here (to help|for you|if you|whenever|to keep)|let me know if|feel free to|if you('d like| ever| want| need| have any)[^.!?]*(let me know|just (ask|say)|i'm (all|here|ready))|happy to help|just say the word|don't hesitate)\b/i;

/** Drops sentences already said in this chat, repeats inside the reply, and stock endings. Code is left alone. */
export function tidy(reply, recent = [], { emojis = 'few' } = {}) {
  const said = new Set(recent.flatMap((r) => sentences(r).map(plain)).filter((s) => s.split(' ').length >= 5));
  const parts = reply.split(/(```[\s\S]*?(?:```|$))/);
  const kept = parts.map((part, index) => {
    if (index % 2) return part;
    const mine = new Set();
    const list = sentences(part).filter((s) => {
      const p = plain(s);
      if (p.split(' ').length < 5) return true;
      if (said.has(p) || mine.has(p)) return false;
      mine.add(p);
      return true;
    });
    if (index === parts.length - 1) while (list.length > 1 && (STOCK.test(list.at(-1)) || !plain(list.at(-1)))) list.pop();
    let text = list.join('');
    if (emojis === 'none') text = text.replace(/[ \t]*[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u200d\ufe0f\u{1F3FB}-\u{1F3FF}]+/gu, '');
    return text;
  }).join('').replace(/\n{3,}/g, '\n\n').trim();
  return kept || reply.trim();
}
