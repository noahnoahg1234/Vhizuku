// Quick rules for how a message feels. What they cannot tell is left to the model.
const LOUD = /!{2,}|\b(so|very|really|extremely|worst|best|never|always|hate|love)\b/i;

const CLUES = [
  ['worried', /\b(kill(ing)? myself|suicid\w*|want to die|hurt(ing)? myself|can'?t breathe|on fire)\b/i],
  ['sad', /\b(died|passed away|funeral|broke up|dumped me|got dumped)\b/i],
  ['hurt', /\b(hate (you|u)|(you|u|ur|you'?re|youre)( are| r)?( a| so| such a)* ?(\w+ )?(useless|stupid|dumb|trash|garbage|idiot))\b/i],
  ['annoyed', /\b(shut up|shut your|stop talking)\b/i],
  ['excited', /\b(got the job|i won|we won|guess what)\b/i],
  ['proud', /\b(i passed|i finally|i finished|i built|i made it)\b/i],
  ['happy', /\b(thank(s| you)|love (you|u)|you'?re (the best|awesome|great)|ur the best|sorry)\b/i],
  ['amused', /\b(haha\w*|lol|lmao|rofl)\b/i],
  ['caring', /\b(so sad|lonely|stressed|anxious|depressed|bullied|feel(ing)? (bad|down|awful))\b/i],
];

const TASK = /^(please |now |ok(ay)? |and |can you |could you |would you )*(write|make|create|fix|set|change|add|remove|delete|open|save|read|find|show|give|list|explain|translate|summari[sz]e|convert|calculate|run|use|turn|put|move|rename|shorten|describe|compare|tell me (about|how|what|the))\b/i;
const FACT = /^(who|what|when|where|which|how|is|are|was|were|does|did|do|can|why)\b/i;
const PEOPLE = /\b(i|i'm|im|ive|me|my|mine|we|our|us|you|your|u|ur|youre|yourself|hizuku)\b/i;

/** What a message feels like from its words alone: a feeling when they are clear, calm for tasks and facts, else null. */
export function guessFeeling(text) {
  const clue = CLUES.find(([, words]) => words.test(text));
  if (clue) return clue[0];
  if (TASK.test(text) || (FACT.test(text) && !PEOPLE.test(text))) return 'calm';
  return null;
}

/** From 1 to 3. */
export function strengthOf(feeling, text) {
  if (feeling === 'calm') return 1;
  const shouting = text.length > 5 && text === text.toUpperCase() && /[A-Z]{3}/.test(text);
  return ['sad', 'worried'].includes(feeling) || shouting || LOUD.test(text) ? 3 : 2;
}
