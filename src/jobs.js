import { randomUUID } from 'node:crypto';

const KEEP = 10 * 60_000;
const MAX_WAITING = 200;

/** Answers that are collected later, for clients such as Roblox that cannot hold a request open for long. */
export class Jobs {
  constructor() {
    this.jobs = new Map();
  }

  /** Starts work and returns its id, or null when too much is already waiting for this one computer. */
  start(keyId, work, describeError) {
    let waiting = 0;
    for (const job of this.jobs.values()) if (job.result.status === 'working') waiting++;
    if (waiting >= MAX_WAITING) return null;
    const id = randomUUID();
    const job = { keyId, result: { status: 'working' } };
    job.finished = work()
      .then((r) => { job.result = { status: 'done', ...r }; })
      .catch((e) => { job.result = { status: 'error', error: describeError(e).message }; })
      .finally(() => { setTimeout(() => this.jobs.delete(id), KEEP).unref(); });
    this.jobs.set(id, job);
    return id;
  }

  /** The result, waiting up to `seconds` for it. Null for an unknown job or another key's. */
  async get(id, keyId, seconds = 0) {
    const job = this.jobs.get(id);
    if (!job || job.keyId !== keyId) return null;
    if (seconds > 0) {
      let timer;
      await Promise.race([job.finished, new Promise((r) => { timer = setTimeout(r, seconds * 1000); })]);
      clearTimeout(timer);
    }
    return job.result;
  }
}
