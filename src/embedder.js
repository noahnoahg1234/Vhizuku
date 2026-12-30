import { resolve } from 'node:path';
import { resolveModelFile } from 'node-llama-cpp';

const MODEL = 'hf:nomic-ai/nomic-embed-text-v1.5-GGUF/nomic-embed-text-v1.5.f16.gguf';
const MAX_TOKENS = 500;

/** A tiny model that places texts by meaning: texts that mean similar things get similar numbers. */
export class Embedder {
  static async load(llama, directory, model = MODEL) {
    const loaded = await llama.loadModel({ modelPath: await resolveModelFile(model, { directory: resolve(directory), cli: false }) });
    return new Embedder(loaded, await loaded.createEmbeddingContext({ contextSize: 512 }));
  }

  constructor(model, context) {
    Object.assign(this, { model, context });
  }

  /** kind is 'document' for a fact and 'query' for a question. Returns whole numbers from -127 to 127. */
  async embed(text, kind) {
    const tokens = this.model.tokenize(`search_${kind}: ${text}`).slice(0, MAX_TOKENS);
    const { vector } = await this.context.getEmbeddingFor(tokens);
    const length = Math.hypot(...vector) || 1;
    return Int8Array.from(vector, (x) => Math.round((x / length) * 127));
  }
}
