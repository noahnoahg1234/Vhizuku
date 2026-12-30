import { STYLES, describeTalk } from './talk.js';

export const MAX_INSTRUCTIONS = 2000;

const LENGTHS = {
  short: 'Keep answers to three sentences or fewer, unless the user asks for code or more detail.',
  normal: '',
  long: 'Give thorough, detailed answers with examples where they help.',
};

const flag = (v) => typeof v === 'boolean';
// Each setting: its default, and whether a new value is allowed.
const SETTINGS = {
  name: ['Hizuku', (v) => typeof v === 'string' && /^[\p{L}\p{N}][\p{L}\p{N} '.-]{0,29}$/u.test(v)],
  instructions: ['', (v) => typeof v === 'string' && v.length <= MAX_INSTRUCTIONS],
  style: ['friendly', (v) => typeof v === 'string' && Object.hasOwn(STYLES, v)],
  emojis: ['few', (v) => ['none', 'few', 'lots'].includes(v)],
  length: ['normal', (v) => typeof v === 'string' && Object.hasOwn(LENGTHS, v)],
  creativity: [0.7, (v) => typeof v === 'number' && v >= 0 && v <= 1.5],
  slow: [false, flag],
  revise: [true, flag],
  moods: [true, flag],
  lookups: [true, flag],
  browsing: [true, flag],
  mind: [true, flag],
  learning: [true, flag],
};

export const DEFAULTS = Object.fromEntries(Object.entries(SETTINGS).map(([k, [value]]) => [k, value]));

/** The name of the first setting in a change that is unknown or not allowed, or null when all are fine. */
export function badSetting(change) {
  return Object.keys(change).find((k) => !Object.hasOwn(SETTINGS, k) || !SETTINGS[k][1](change[k])) ?? null;
}

/** Fits the system prompt to one user's settings. */
export function applySettings(prompt, { name, length, instructions, style, emojis }) {
  const named = prompt.replace('You are Hizuku,', `You are ${name},`).replace('Your name is Hizuku.', `Your name is ${name}.`);
  return named + [
    describeTalk({ style, emojis }),
    LENGTHS[length],
    instructions && `This user's own instructions, to follow unless they conflict with the rules above:\n${instructions}`,
  ].filter(Boolean).map((t) => `\n\n${t}`).join('');
}
