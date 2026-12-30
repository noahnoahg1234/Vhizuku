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
  return current.strength > strength ? { ...current, at: now } : { feeling, strength, at: now };
}

export function describeMood({ feeling, strength }) {
  return feeling === 'calm' ? 'calm' : `${WORDS[Math.min(3, Math.max(1, Math.round(strength)))]} ${feeling}`;
}

export function showMood(mood) {
  const current = currentMood(mood);
  return { feeling: current.feeling, face: FEELINGS[current.feeling], text: describeMood(current) };
}
