const ENOUGH_NEW = 4;
const LOOK_AT = 25;

/** Hizuku's mind: when nobody is talking, it thinks over what a user has told it and keeps the thoughts. */
export class Mind {
  constructor({ brain, store, memory }) {
    Object.assign(this, { brain, store, memory });
  }

  /** Whether a user has taught enough since the last time to be worth thinking about. */
  isReady(keyId) {
    return this.store.factsBy(keyId, this.store.option(`mind:${keyId}`) ?? 0, ENOUGH_NEW).length >= ENOUGH_NEW;
  }

  /** Thinks once and returns how many thoughts are new. */
  async think(keyId, { signal } = {}) {
    const facts = this.store.factsBy(keyId, 0, LOOK_AT);
    if (facts.length < 2) return 0;
    const thoughts = await this.brain.think(facts.map((f) => f.text), { signal });
    this.store.saveOption(`mind:${keyId}`, facts[0].id);
    const known = new Set(facts.map((f) => f.text.toLowerCase()));
    return this.store.addThoughts(keyId, thoughts
      .map((t) => ({ kind: t.kind, text: t.text.trim().slice(0, 300) }))
      .filter((t) => t.text.length > 10 && !known.has(t.text.toLowerCase())));
  }

  /** Thoughts that fit a message. */
  async relevant(keyId, text) {
    const thoughts = this.store.thoughts(keyId).filter((t) => t.kind !== 'question').map((t) => t.text);
    return this.memory.closest(text, thoughts, 2);
  }

  /** The question to start a new chat with, or null. */
  opener(keyId) {
    const question = this.store.thoughts(keyId).find((t) => t.kind === 'question' && !t.used);
    return question ? { id: question.id, text: question.text } : null;
  }

  openWith(keyId, id) {
    const question = this.store.thoughts(keyId).find((t) => t.id === id && t.kind === 'question');
    if (question) this.store.useThought(id);
    return question?.text ?? null;
  }

  /** Something it has been wanting to ask, each only once. */
  nextQuestion(keyId) {
    const question = this.store.thoughts(keyId).find((t) => t.kind === 'question' && !t.used);
    if (question) this.store.useThought(question.id);
    return question?.text ?? null;
  }
}
