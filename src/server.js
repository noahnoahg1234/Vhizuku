import { createApp } from './app.js';
import { Bot } from './bot.js';
import { Brain } from './brain.js';
import { config } from './config.js';
import { Store } from './db.js';
import { Files } from './files.js';
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

console.log('Waking up Hizuku. The first start downloads its brain (about 2.5 GB).');
const brain = await Brain.load({ model: config.brain, directory: config.brainDir, contextSize: config.contextSize });
const store = new Store(config.db);

if (!store.hasAdmin()) {
  const { key } = store.createKey({ name: 'admin', admin: true, tokenLimit: config.tokenLimit });
  console.log(`\nYour Hizuku admin key (shown only once, save it):\n\n  ${key}\n`);
}

const dataDir = dirname(resolve(config.db));
const openFolder = (root) =>
  root && new Files({ root, blocked: [resolve(config.db), join(dataDir, 'trash'), resolve('data')], trash: join(dataDir, 'trash') });

// The folder picked in Settings wins; null means an admin turned file access off.
let folder = store.option('folder');
if (folder === undefined) {
  folder = resolve(config.files);
  mkdirSync(folder, { recursive: true });
}
const bot = new Bot({ brain, store, files: openFolder(folder) });
const onFolder = (root) => {
  store.saveOption('folder', root);
  bot.files = openFolder(root);
};

createApp({ store, bot, tokenLimit: config.tokenLimit, onFolder }).listen(config.port, config.host, () => {
  console.log(`Hizuku is running at http://${config.host}:${config.port}`);
});
