import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { LlamaChatSession, LlamaLogLevel, getLlama, resolveModelFile } from 'node-llama-cpp';

const MAX_REPLY_TOKENS = 4096;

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
    return new Brain(llama, loaded, context);
  }

  constructor(llama, model, context) {
    Object.assign(this, { llama, model, context });
    this.sequence = context.getSequence();
    this.queue = Promise.resolve();
    this.waiting = 0;
  }

  /** Replies one at a time; other callers wait their turn. */
  async reply(options) {
    if (this.waiting > 0) options.onQueued?.();
    this.waiting++;
    const run = this.queue.then(() => this.generate(options));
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
