import { createApp } from './app.js';
import { Bot } from './bot.js';
import { Brain } from './brain.js';
import { config } from './config.js';
import { Store } from './db.js';

console.log('Waking up Hizuku. The first start downloads its brain (about 2.5 GB).');
const brain = await Brain.load({ model: config.brain, directory: config.brainDir, contextSize: config.contextSize });
const store = new Store(config.db);

if (!store.hasAdmin()) {
  const { key } = store.createKey({ name: 'admin', admin: true, tokenLimit: config.tokenLimit });
  console.log(`\nYour Hizuku admin key (shown only once, save it):\n\n  ${key}\n`);
}

createApp({ store, bot: new Bot({ brain, store }), tokenLimit: config.tokenLimit }).listen(config.port, config.host, () => {
  console.log(`Hizuku is running at http://${config.host}:${config.port}`);
});
