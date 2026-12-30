// Usage: npm run key -- create <name> [--admin] | list | revoke <id>
import { config } from '../src/config.js';
import { Store } from '../src/db.js';

const [command, value, flag] = process.argv.slice(2);
const store = new Store(config.db);

if (command === 'create' && value) {
  const { id, key } = store.createKey({ name: value, admin: flag === '--admin', tokenLimit: config.tokenLimit });
  console.log(`id:  ${id}\nkey: ${key}\n(The key is shown only once.)`);
} else if (command === 'list') {
  console.table(store.listKeys());
} else if (command === 'revoke' && value) {
  console.log(store.revokeKey(value) ? 'Revoked.' : 'Key not found.');
} else {
  console.log('Usage: npm run key -- create <name> [--admin] | list | revoke <id>');
  process.exitCode = 1;
}
store.close();
