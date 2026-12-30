// Hizuku's mood is a simple simulation: a feeling and a strength that react to messages and fade with time.
export const FEELINGS = {
  calm: '😌', happy: '😊', excited: '🤩', amused: '😄', proud: '🥹', curious: '🤔',
  caring: '🤗', surprised: '😮', worried: '😟', sad: '😢', hurt: '😔', annoyed: '😤',
};
const HALF_LIFE = 60 * 60 * 1000;
const WORDS = ['', 'a little', 'quite', 'very'];

/** The mood right now: strength halves every hour until Hizuku is calm again. */
export function currentMood(mood, now = Date.now()) {
  if (!mood || !(mood.feeling in FEELINGS)) return { feeling: 'calm', strength: 0 };
  const strength = mood.strength * 0.5 ** (Math.max(0, now - mood.at) / HALF_LIFE);
  return strength < 0.5 ? { feeling: 'calm', strength: 0 } : { feeling: mood.feeling, strength };
}

/** Blends in a new feeling. A weak one does not replace a stronger mood; the same one builds on it. */
export function react(mood, { feeling, strength }, now = Date.now()) {
  const current = currentMood(mood, now);
  if (!(feeling in FEELINGS) || feeling === 'calm') return { ...current, at: now };
  if (feeling === current.feeling) return { feeling, strength: Math.min(3, Math.max(strength, current.strength + 0.5)), at: now };
  return current.strength > strength + 1 ? { ...current, at: now } : { feeling, strength, at: now };
}

// How each feeling shows. No sample lines: small models repeat those word for word.
const SHOW = {
  calm: '',
  happy: 'Let your joy show, and say what made you happy.',
  excited: 'Celebrate with them, loud and proud, with an exclamation or two, about this exact news.',
  amused: 'Laugh and play along with the joke.',
  proud: 'Tell them you are proud of them and name what they did.',
  curious: 'Wonder out loud and share your own take first, then ask one real question.',
  caring: 'Be gentle. Name what must be hard about it, then ask one soft question.',
  surprised: 'React with disbelief first, then ask for the story.',
  worried: 'Be serious and worried for them. No jokes, no emojis. Say what to do right now, starting with real people who can help, such as emergency services or a crisis line.',
  sad: 'Be sad with them, quietly and slowly. No advice, no cheering up, no emojis.',
  hurt: 'Admit in a few words that it stung. Then ask what went wrong, still kind, without blaming them.',
  annoyed: 'Be short and dry. Say calmly what bothers you, and stay fair.',
};

/** Tells the model what it feels and how that sounds. */
export function moodNote(mood) {
  return mood.feeling === 'calm' ? '' : `You feel ${describeMood(mood)}. ${SHOW[mood.feeling]}`;
}

export function describeMood({ feeling, strength }) {
  return feeling === 'calm' ? 'calm' : `${WORDS[Math.min(3, Math.max(1, Math.round(strength)))]} ${feeling}`;
}

export function showMood(mood) {
  const current = currentMood(mood);
  return { feeling: current.feeling, face: FEELINGS[current.feeling], text: describeMood(current) };
}
