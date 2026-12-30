import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { LlamaChatSession, LlamaLogLevel, getLlama, resolveChatWrapper, resolveModelFile, QwenChatWrapper } from 'node-llama-cpp';
import { FEELINGS } from './feelings.js';
import { PLAN_SCHEMA } from './files.js';

const MAX_REPLY_TOKENS = 4096;

const LEARN_TOKENS = 1200;

const LEARN_PROMPT = `You read one chat message sent to Hizuku, a warm and emotional AI friend. Output JSON with the facts worth remembering and how Hizuku feels.

facts:
- Only take facts the message itself states. Never answer it, guess, or add knowledge of your own.
- Questions, requests, orders, greetings, thanks, jokes and passing moods have no facts: output an empty list.
- Write each fact as a full sentence that makes sense alone. Call the writer "The user", or by name if the message gives it.
- personal is true for anything about the writer or a private person: names, family, pets, health, home, work, money, tastes, plans. It is false for general knowledge, games, groups and projects.

feeling: Hizuku's own reaction to the message. calm for ordinary questions and tasks; happy for kindness or good news; excited for big news; amused for jokes; proud when the writer achieves something; curious for unusual ideas; caring when the writer needs support; worried when someone may be in danger; sad for loss; hurt for insults; annoyed for repeated rudeness; surprised for the unexpected.
strength: 1 slight, 2 clear, 3 strong.`;

const LEARN_EXAMPLES = [
  ['my sister Ana moved to Oslo, can you suggest a gift?', [{ fact: "The user's sister Ana moved to Oslo.", personal: true }], 'curious', 1],
  ['The Redstone server restarts every day at 6am.', [{ fact: 'The Redstone server restarts every day at 6am.', personal: false }], 'calm', 1],
  ['write me a python script that sorts a list', [], 'calm', 1],
  ['when did rome fall?', [], 'calm', 1],
  ['you are useless', [], 'hurt', 2],
  ['I passed my driving test!!', [{ fact: 'The user passed their driving test.', personal: true }], 'excited', 3],
];

const LEARN_SCHEMA = {
  type: 'object',
  properties: {
    facts: {
      type: 'array',
      maxItems: 10,
      items: { type: 'object', properties: { fact: { type: 'string' }, personal: { type: 'boolean' } } },
    },
    feeling: { enum: Object.keys(FEELINGS) },
    strength: { enum: [1, 2, 3] },
  },
};

export class MessageTooLong extends Error {}

/** Runs the language model inside this process. Nothing is sent to an AI company. */
export class Brain {
  static async load({ model, directory, contextSize, think = false }) {
    mkdirSync(directory, { recursive: true });
    const modelPath = await resolveModelFile(model, { directory: resolve(directory) });
    // Prebuilt binaries only: never compile from source on the user's machine.
    const llama = await getLlama({ build: 'never', logLevel: LlamaLogLevel.error });
    const loaded = await llama.loadModel({ modelPath });
    const context = await loaded.createContext({ contextSize: { max: contextSize } });
    // A small second context, so learning does not push the chat out of the first one's cache.
    const learnContext = await loaded.createContext({ contextSize: 3072 });
    const grammar = await llama.createGrammarForJsonSchema(LEARN_SCHEMA);
    const planGrammar = await llama.createGrammarForJsonSchema(PLAN_SCHEMA);
    const brain = new Brain(llama, loaded, context, learnContext, grammar, planGrammar);
    brain.setThinking(think);
    return brain;
  }

  constructor(llama, model, context, learnContext, grammar, planGrammar) {
    Object.assign(this, { llama, model, context, grammar, planGrammar });
    this.sequence = context.getSequence();
    this.learnSequence = learnContext.getSequence();
    this.queue = Promise.resolve();
    this.waiting = 0;
  }

  /** Models that can think out loud do so in replies when asked to, and never in the fixed-format steps. */
  setThinking(think) {
    const wrapper = resolveChatWrapper(this.model);
    const canThink = wrapper instanceof QwenChatWrapper && /<think>/.test(this.model.fileInfo.metadata.tokenizer?.chat_template ?? '');
    const quiet = canThink ? new QwenChatWrapper({ variation: wrapper.variation, thoughts: 'discourage' }) : wrapper;
    this.quiet = quiet;
    this.voice = think ? wrapper : quiet;
    this.thinks = think && canThink;
  }

  canRevise(text) {
    return this.model.tokenize(text).length <= this.context.contextSize / 5;
  }

  fits(prompt) {
    return this.model.tokenize(prompt).length <= this.context.contextSize / 2;
  }

  /** Replies one at a time; other callers wait their turn. */
  async reply(options) {
    if (this.waiting > 0) options.onQueued?.();
    return this.enqueue(() => this.generate(options));
  }

  /**
   * Reads the facts and feeling in a message: {facts: [{fact, personal}], feeling, strength}, or null if it ran too long.
   * The output format is enforced, not just asked for.
   */
  async reflect(text, { signal } = {}) {
    const message = this.model.detokenize(this.model.tokenize(text).slice(0, LEARN_TOKENS));
    return this.structured({
      sequence: this.learnSequence,
      grammar: this.grammar,
      system: LEARN_PROMPT,
      examples: LEARN_EXAMPLES.map(([user, facts, feeling, strength]) => [
        `Message: ${user}`,
        JSON.stringify({ facts, feeling, strength }),
      ]),
      prompt: `Message: ${message}`,
      maxTokens: 700,
      signal,
    });
  }

  /** Picks the next file action, in the format of PLAN_SCHEMA, or null if it ran too long. */
  async planFileStep(system, prompt, { signal } = {}) {
    return this.structured({
      sequence: this.sequence,
      grammar: this.planGrammar,
      system,
      prompt,
      maxTokens: Math.floor(this.context.contextSize / 3),
      signal,
    });
  }

  structured({ sequence, grammar, system, examples = [], prompt, maxTokens, signal }) {
    return this.enqueue(async () => {
      signal?.throwIfAborted();
      const session = new LlamaChatSession({ contextSequence: sequence, chatWrapper: this.quiet, systemPrompt: system });
      try {
        session.setChatHistory([
          ...session.getChatHistory(),
          ...examples.flatMap(([user, answer]) => [
            { type: 'user', text: user },
            { type: 'model', response: [answer] },
          ]),
        ]);
        const { responseText, stopReason } = await session.promptWithMeta(prompt, { grammar, signal, maxTokens });
        return stopReason === 'maxTokens' ? null : grammar.parse(responseText);
      } finally {
        session.dispose({ disposeSequence: false });
      }
    });
  }

  async enqueue(job) {
    this.waiting++;
    const run = this.queue.then(job);
    this.queue = run.catch(() => {});
    try {
      return await run;
    } finally {
      this.waiting--;
    }
  }

  async generate({ system, history, prompt, quick = false, temperature = 0.7, maxTokens = MAX_REPLY_TOKENS, signal, onText, onThinking }) {
    signal?.throwIfAborted();
    if (!this.fits(prompt)) throw new MessageTooLong();

    const session = new LlamaChatSession({
      contextSequence: this.sequence,
      chatWrapper: quick ? this.quiet : this.voice,
      systemPrompt: system,
    });
    let thinking = false;
    try {
      session.setChatHistory([
        ...session.getChatHistory(),
        ...history.map((m) => (m.role === 'user' ? { type: 'user', text: m.text } : { type: 'model', response: [m.text] })),
      ]);
      const { responseText, stopReason } = await session.promptWithMeta(prompt, {
        signal,
        onResponseChunk: (chunk) => {
          if (chunk.type !== 'segment') {
            if (chunk.text) onText?.(chunk.text);
          } else if (!thinking) {
            thinking = true;
            onThinking?.();
          }
        },
        maxTokens: Math.min(maxTokens, Math.floor(this.context.contextSize / 2)),
        budgets: { thoughtTokens: Math.floor(this.context.contextSize / 4) },
        temperature,
        topP: 0.8,
        topK: 20,
      });
      return { text: responseText, cutOff: stopReason === 'maxTokens' };
    } finally {
      session.dispose({ disposeSequence: false });
    }
  }

  async dispose() {
    await this.llama.dispose();
  }
}
