import { createApp } from './app.js';
import { Bot, SYSTEM_PROMPT } from './bot.js';
import { DEFAULTS, applySettings } from './settings.js';
import { Brain } from './brain.js';
import { BRAINS } from './brains.js';
import { config } from './config.js';
import { Embedder } from './embedder.js';
import { Memory } from './memory.js';
import { Store } from './db.js';
import { Files } from './files.js';
import { LinuxFiles } from './vm.js';
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const store = new Store(config.db);
const picked = config.brain
  ? { name: config.brain, model: config.brain, think: config.think, contextSize: 8192 }
  : BRAINS[store.option('brain')] ?? BRAINS.fast;
console.log(`Waking up Hizuku with the ${picked.name} brain. The first start with a new brain downloads it, which can take a while.`);
const brain = await Brain.load({ ...picked, directory: config.brainDir, contextSize: config.contextSize ?? picked.contextSize });

if (!store.hasAdmin()) {
  const { key } = store.createKey({ name: 'admin', admin: true });
  console.log(`\nYour Hizuku admin key (shown only once, save it):\n\n  ${key}\n`);
}

const dataDir = dirname(resolve(config.db));

const memory = new Memory({ store, directory: join(dataDir, 'memory'), isBusy: () => brain.waiting > 0, takeTurn: (job) => brain.enqueue(job) });
if (config.meaning) {
  Embedder.load(brain.llama, config.brainDir).then(
    (embedder) => {
      memory.useEmbedder(embedder);
      console.log('Memory can now search by meaning.');
    },
    (error) => console.error(`Memory only matches words for now, because the meaning model did not load: ${error.message}`),
  );
}

const openFolder = (root) =>
  root && new Files({ root, blocked: [resolve(config.db), join(dataDir, 'memory'), join(dataDir, 'trash'), resolve('data')], trash: join(dataDir, 'trash') });

// The folder picked in Settings wins; null means an admin turned file access off.
let folder = store.option('folder');
if (folder === undefined) {
  folder = resolve(config.files);
  mkdirSync(folder, { recursive: true });
}
const bot = new Bot({ brain, store, memory, files: openFolder(folder) });
bot.warmUp();
const onFolder = (root) => {
  store.saveOption('folder', root);
  bot.files = openFolder(root);
};

createApp({
  store,
  bot,
  onFolder,
  customBrain: config.brain,
  linux: new LinuxFiles(join(dataDir, 'vm')),
}).listen(config.port, config.host, () => {
  console.log(`Hizuku is running at http://${config.host}:${config.port}`);
  // With the default settings, the first message then only has to read what is new.
  brain.preload(applySettings(SYSTEM_PROMPT, DEFAULTS)).then(() => brain.feel('hello there')).then(() => brain.reflect('hello there')).catch((error) => console.error('Warming up failed:', error.message));
});
