import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { splitThings } from './learn.js';

const SHARDS = 8;
// Smaller texts go in the main database, where they can also be found by meaning.
const BULK = 200_000;
const WINDOW = 20_000;
const CLOSE_ENOUGH = 0.55;

/** The storage workers. They start on the first big text, or when their files already exist. */
class Shards {
  constructor(directory) {
    this.directory = directory;
    this.workers = null;
    this.waiting = new Map();
    this.next = 0;
  }

  get used() {
    return !!this.workers || existsSync(join(this.directory, 'shard-0.db'));
  }

  start() {
    if (this.workers) return;
    mkdirSync(this.directory, { recursive: true });
    this.workers = Array.from({ length: SHARDS }, (_, index) => {
      const worker = new Worker(new URL('./shard.js', import.meta.url), {
        workerData: { index, count: SHARDS, path: join(this.directory, `shard-${index}.db`) },
      });
      worker.on('message', ({ id, result, error }) => {
        const { resolve, reject } = this.waiting.get(id);
        this.waiting.delete(id);
        if (error) reject(new Error(error));
        else resolve(result);
      });
      worker.on('error', (error) => {
        for (const { reject } of this.waiting.values()) reject(error);
        this.waiting.clear();
        this.workers = null;
      });
      worker.unref();
      return worker;
    });
  }

  ask(index, action, args) {
    this.start();
    return new Promise((resolve, reject) => {
      const id = this.next++;
      this.waiting.set(id, { resolve, reject });
      this.workers[index].ref();
      this.workers[index].postMessage({ id, action, args });
    }).finally(() => { if (!this.waiting.size) this.workers?.forEach((w) => w.unref()); });
  }

  all(action, ...args) {
    this.start();
    return Promise.all(this.workers.map((_, i) => this.ask(i, action, args)));
  }

  async close() {
    if (!this.workers) return;
    await this.all('close');
    await Promise.all(this.workers.map((w) => w.terminate()));
    this.workers = null;
  }
}

/**
 * Everything Hizuku has learned: recent facts in the main database, big texts spread over the storage workers.
 * embedder turns text into a list of numbers that is close for texts with close meanings. Without one, only words match.
 */
export class Memory {
  /** takeTurn runs a job when no other model is running: two at once fight over the CPU and both crawl. */
  constructor({ store, directory, embedder = null, isBusy = () => false, takeTurn = (job) => job() }) {
    Object.assign(this, { store, embedder: null, isBusy, takeTurn });
    this.shards = directory ? new Shards(directory) : null;
    this.vectors = new Map();
    this.working = null;
    this.closed = false;
    if (embedder) this.useEmbedder(embedder);
  }

  /** Turns on searching by meaning. The model can arrive later, so a slow download never holds up a start. */
  useEmbedder(embedder) {
    this.embedder = { embed: (text, kind) => this.takeTurn(() => embedder.embed(text, kind)) };
    this.vectors = new Map(this.store.loadVectors());
    this.wake();
  }

  /** Learns a text, sending big ones to every core. */
  async learnText(text, prefix, options) {
    const start = performance.now();
    let result;
    if (this.shards && text.length >= BULK) {
      const parts = await this.shards.all('learn', text, prefix, options);
      result = parts.reduce((a, b) => Object.fromEntries(Object.keys(a).map((k) => [k, a[k] + b[k]])));
    } else {
      result = this.store.learn(splitThings(text, prefix), options);
      this.wake();
    }
    return { ...result, ms: performance.now() - start };
  }

  /** The facts that best fit a query, by words and by meaning. */
  async recall(query, who, limit = 12) {
    const [main, bulk, meant] = await Promise.all([
      this.store.recall(query, who, limit),
      this.shards?.used ? this.shards.all('recall', query, who, limit) : [],
      this.byMeaning(query, who, limit),
    ]);
    const words = [...main, ...label(bulk)].sort((a, b) => a.rank - b.rank);
    // Each list votes by position, so a fact high in both comes first. Meaning breaks ties: it is right more often.
    const scores = new Map();
    const vote = (list, weight) => list.forEach((fact, i) => {
      const entry = scores.get(fact.text) ?? { fact, score: 0 };
      entry.score += weight / (10 + i);
      scores.set(fact.text, entry);
    });
    vote(meant, 1.2);
    vote(words, 1);
    return [...scores.values()].sort((a, b) => b.score - a.score).slice(0, limit).map(({ fact: { rank, ...fact } }) => fact);
  }

  async byMeaning(query, who, limit) {
    if (!this.embedder || !this.vectors.size) return [];
    try {
      const wanted = await this.embedder.embed(query, 'query');
      const near = [];
      for (const [id, vector] of this.vectors) {
        let dot = 0;
        for (let i = 0; i < vector.length; i++) dot += vector[i] * wanted[i];
        const closeness = dot / 127 / 127;
        if (closeness >= CLOSE_ENOUGH) near.push([closeness, id]);
      }
      near.sort((a, b) => b[0] - a[0]);
      // Private facts of other people are dropped here, by the same rule as word search.
      return this.store.factsById(near.slice(0, 200).map(([, id]) => id), who).slice(0, limit);
    } catch (error) {
      console.error('Searching by meaning failed:', error.message);
      return [];
    }
  }

  /** The texts that best fit a query: by meaning when possible, else by shared words. */
  async closest(query, texts, limit) {
    if (!texts.length) return [];
    const words = (t) => new Set((t.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? []));
    let score;
    try {
      if (!this.embedder) throw new Error('no embedder');
      const wanted = await this.embedder.embed(query, 'query');
      this.placed ??= new Map();
      for (const t of texts) if (!this.placed.has(t)) this.placed.set(t, await this.embedder.embed(t, 'document'));
      if (this.placed.size > 2000) this.placed.clear();
      score = (t) => (this.placed.get(t) ?? []).reduce((n, x, i) => n + x * wanted[i], 0) / 127 / 127 - CLOSE_ENOUGH;
    } catch {
      const wanted = words(query);
      score = (t) => [...words(t)].filter((w) => wanted.has(w)).length;
    }
    return texts.map((t) => [score(t), t]).filter(([n]) => n > 0).sort((a, b) => b[0] - a[0]).slice(0, limit).map(([, t]) => t);
  }

  async count(who) {
    const bulk = this.shards?.used ? await this.shards.all('count', who) : [];
    return bulk.reduce((a, b) => a + b, this.store.countFacts(who));
  }

  async recent(who, limit = 50) {
    const main = this.store.recentFacts(who, limit);
    if (main.length >= limit || !this.shards?.used) return main;
    return [...main, ...label(await this.shards.all('recent', who, limit))].slice(0, limit);
  }

  /** id is a number for the main database, or "s<shard>-<number>". */
  async forget(id, key) {
    const match = /^(?:s([0-7])-)?(\d{1,15})$/.exec(id);
    if (!match) return false;
    if (match[1] !== undefined) return !!this.shards?.used && this.shards.ask(Number(match[1]), 'forget', [Number(match[2]), { id: key.id, admin: key.admin }]);
    this.vectors.delete(Number(match[2]));
    const gone = this.store.forget(Number(match[2]), key);
    if (!gone) this.wake();
    return gone;
  }

  /** Works out the meaning of new facts in the background, pausing while someone is waiting for an answer. */
  wake() {
    if (!this.embedder || this.closed) return this.working;
    // Facts can arrive while the last round is finishing, so it always looks once more.
    this.again = !!this.working;
    this.working ??= this.index()
      .catch((error) => console.error('Working out meanings failed:', error.message))
      .then(() => {
        this.working = null;
        return this.again ? this.wake() : undefined;
      });
    return this.working;
  }

  async index() {
    for (const id of this.store.trimVectors(WINDOW)) this.vectors.delete(id);
    while (!this.closed) {
      const facts = this.store.factsWithoutVectors(WINDOW, 32);
      if (!facts.length) return;
      for (const { id, text } of facts) {
        while (this.isBusy() && !this.closed) await new Promise((r) => { setTimeout(r, 100).unref(); });
        if (this.closed) return;
        const vector = await this.embedder.embed(text, 'document');
        if (this.closed) return;
        // The fact can be forgotten while its meaning is being worked out.
        if (this.store.saveVector(id, vector)) this.vectors.set(id, vector);
      }
    }
  }

  async close() {
    this.closed = true;
    await this.working;
    await this.shards?.close();
  }
}

const label = (parts) => parts.flatMap((facts, shard) => facts.map((f) => ({ ...f, id: `s${shard}-${f.id}` })));
