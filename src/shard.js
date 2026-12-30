// One storage worker. Each owns a database file, so several CPU cores can learn and search at the same time.
import { parentPort, workerData } from 'node:worker_threads';
import { Store } from './db.js';
import { splitThings } from './learn.js';

const { index, count, path } = workerData;
const store = new Store(path, { cacheMb: 16 });

/** The same text always goes to the same worker, which is how duplicates are still caught. */
function isMine(text) {
  let h = 0;
  const lower = text.toLowerCase();
  for (let i = 0; i < lower.length; i++) h = (Math.imul(h, 31) + lower.charCodeAt(i)) | 0;
  return (h >>> 0) % count === index;
}

const actions = {
  learn: (text, prefix, options) => store.learn(splitThings(text, prefix).filter(isMine), options),
  recall: (query, who, limit) => store.recall(query, who, limit),
  recent: (who, limit) => store.recentFacts(who, limit),
  count: (who) => store.countFacts(who),
  forget: (id, key) => store.forget(id, key),
  close: () => store.close(),
};

parentPort.on('message', ({ id, action, args }) => {
  try {
    parentPort.postMessage({ id, result: actions[action](...args) });
  } catch (error) {
    parentPort.postMessage({ id, error: error.message });
  }
});
