import Anthropic from '@anthropic-ai/sdk';
import { createApp } from './app.js';
import { Bot } from './bot.js';
import { config } from './config.js';
import { Store } from './db.js';

const store = new Store(config.db);
// An empty ANTHROPIC_API_KEY= line in .env should count as unset.
if (!process.env.ANTHROPIC_API_KEY) delete process.env.ANTHROPIC_API_KEY;
const bot = new Bot({ client: new Anthropic(), store, model: config.model, effort: config.effort });

if (!store.hasAdmin()) {
  const { key } = store.createKey({ name: 'admin', admin: true, tokenLimit: config.tokenLimit });
  console.log(`\nYour Hizuku admin key (shown only once, save it):\n\n  ${key}\n`);
}

createApp({ store, bot, tokenLimit: config.tokenLimit }).listen(config.port, config.host, () => {
  console.log(`Hizuku is running at http://${config.host}:${config.port}`);
});
