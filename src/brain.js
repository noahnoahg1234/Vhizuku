import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { LlamaChatSession, LlamaLogLevel, getLlama, resolveModelFile } from 'node-llama-cpp';

const MAX_REPLY_TOKENS = 4096;

const LEARN_TOKENS = 1200;

const LEARN_PROMPT = `You pick out facts worth remembering from one chat message. Output JSON.
- Only take facts the message itself states. Never answer it, guess, or add knowledge of your own.
- Questions, requests, orders, greetings, thanks, jokes and passing moods have no facts: output an empty list.
- Write each fact as a full sentence that makes sense alone. Call the writer "The user", or by name if the message gives it.
- personal is true for anything about the writer or a private person: names, family, pets, health, home, work, money, tastes, plans. It is false for general knowledge, games, groups and projects.`;

const LEARN_EXAMPLES = [
  ['my sister Ana moved to Oslo, can you suggest a gift?', [{ fact: "The user's sister Ana moved to Oslo.", personal: true }]],
  ['The Redstone server restarts every day at 6am.', [{ fact: 'The Redstone server restarts every day at 6am.', personal: false }]],
  ['write me a python script that sorts a list', []],
  ['when did rome fall?', []],
];

const LEARN_SCHEMA = {
  type: 'object',
  properties: {
    facts: {
      type: 'array',
      maxItems: 10,
      items: { type: 'object', properties: { fact: { type: 'string' }, personal: { type: 'boolean' } } },
    },
  },
};

export class MessageTooLong extends Error {}

/** Runs the language model inside this process. Nothing is sent to an AI company. */
export class Brain {
  static async load({ model, directory, contextSize }) {
    mkdirSync(directory, { recursive: true });
    const modelPath = await resolveModelFile(model, { directory: resolve(directory) });
    // Prebuilt binaries only: never compile from source on the user's machine.
    const llama = await getLlama({ build: 'never', logLevel: LlamaLogLevel.error });
    const loaded = await llama.loadModel({ modelPath });
    const context = await loaded.createContext({ contextSize: { max: contextSize } });
    // A small second context, so learning does not push the chat out of the first one's cache.
    const learnContext = await loaded.createContext({ contextSize: 3072 });
    const grammar = await llama.createGrammarForJsonSchema(LEARN_SCHEMA);
    return new Brain(llama, loaded, context, learnContext, grammar);
  }

  constructor(llama, model, context, learnContext, grammar) {
    Object.assign(this, { llama, model, context, grammar });
    this.sequence = context.getSequence();
    this.learnSequence = learnContext.getSequence();
    this.queue = Promise.resolve();
    this.waiting = 0;
  }

  canRevise(text) {
    return this.model.tokenize(text).length <= this.context.contextSize / 5;
  }

  /** Replies one at a time; other callers wait their turn. */
  async reply(options) {
    if (this.waiting > 0) options.onQueued?.();
    return this.enqueue(() => this.generate(options));
  }

  /** Lists the facts a message states, as {fact, personal}. The output format is enforced, not just asked for. */
  async extractFacts(text, { signal, onUsage } = {}) {
    return this.enqueue(async () => {
      signal?.throwIfAborted();
      const message = this.model.detokenize(this.model.tokenize(text).slice(0, LEARN_TOKENS));
      const session = new LlamaChatSession({ contextSequence: this.learnSequence, systemPrompt: LEARN_PROMPT });
      const before = this.learnSequence.tokenMeter.getState();
      try {
        session.setChatHistory([
          ...session.getChatHistory(),
          ...LEARN_EXAMPLES.flatMap(([user, facts]) => [
            { type: 'user', text: `Message: ${user}` },
            { type: 'model', response: [JSON.stringify({ facts })] },
          ]),
        ]);
        const { responseText, stopReason } = await session.promptWithMeta(`Message: ${message}`, {
          grammar: this.grammar,
          signal,
          maxTokens: 700,
        });
        return stopReason === 'maxTokens' ? [] : this.grammar.parse(responseText).facts;
      } finally {
        const used = this.learnSequence.tokenMeter.diff(before);
        onUsage?.(used.usedInputTokens + used.usedOutputTokens);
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

  async generate({ system, history, prompt, functions, signal, onText, onUsage }) {
    signal?.throwIfAborted();
    if (this.model.tokenize(prompt).length > this.context.contextSize / 2) throw new MessageTooLong();

    const session = new LlamaChatSession({ contextSequence: this.sequence, systemPrompt: system });
    const before = this.sequence.tokenMeter.getState();
    try {
      session.setChatHistory([
        ...session.getChatHistory(),
        ...history.map((m) => (m.role === 'user' ? { type: 'user', text: m.text } : { type: 'model', response: [m.text] })),
      ]);
      const { responseText, stopReason } = await session.promptWithMeta(prompt, {
        functions,
        signal,
        onTextChunk: onText,
        maxTokens: Math.min(MAX_REPLY_TOKENS, Math.floor(this.context.contextSize / 2)),
        temperature: 0.7,
        topP: 0.8,
        topK: 20,
      });
      return { text: responseText, cutOff: stopReason === 'maxTokens' };
    } finally {
      const used = this.sequence.tokenMeter.diff(before);
      onUsage?.(used.usedInputTokens + used.usedOutputTokens);
      session.dispose({ disposeSequence: false });
    }
  }

  async dispose() {
    await this.llama.dispose();
  }
}
