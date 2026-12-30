// Measures how fast Hizuku saves and searches facts, using a throwaway database on disk.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/db.js';
import { Memory } from '../src/memory.js';

const total = Number(process.argv[2] || 500_000);
const batch = 50_000;
const dir = mkdtempSync(join(tmpdir(), 'hizuku-bench-'));
const store = new Store(join(dir, 'bench.db'));
try {
  let ms = 0;
  for (let start = 0; start < total; start += batch) {
    const facts = Array.from({ length: Math.min(batch, total - start) }, (_, i) => {
      const n = start + i;
      return `Planet ${n} orbits star ${n % 9973} and has ${n % 13} moons`;
    });
    const t = performance.now();
    store.learn(facts, { author: 'bench' });
    ms += performance.now() - t;
  }
  console.log(`Saved ${total} facts in ${Math.round(ms)} ms: ${(total / ms).toFixed(1)} per millisecond`);
  const text = Array.from({ length: total }, (_, n) => `Comet ${n} passes moon ${n % 9973} every ${n % 13} years`).join('\n');
  const memory = new Memory({ store, directory: join(dir, 'memory') });
  await memory.learnText('x\n'.repeat(100_000), '', { author: 'bench' });
  const bulk = await memory.learnText(text, '', { author: 'bench' });
  console.log(`Learned a file of ${bulk.saved} things on all cores in ${Math.round(bulk.ms)} ms: ${(bulk.saved / bulk.ms).toFixed(1)} per millisecond`);
  const r = performance.now();
  await memory.recall(`comet ${total - 1}`, 'bench', 1);
  console.log(`Recall from that file took ${(performance.now() - r).toFixed(1)} ms`);
  await memory.close();

  const t = performance.now();
  const hits = store.recall(`planet ${total - 1}`, 'bench', 1);
  console.log(`Recall took ${(performance.now() - t).toFixed(1)} ms: ${hits[0].text}`);

  const files = Array.from({ length: 2000 }, (_, f) => ({
    path: `src/module${f}.js`,
    text: Array.from({ length: 50 }, (_, i) =>
      `export function handleItem${f}_${i}(userName) {\n  const totalCount = userName.length + ${i};\n  return totalCount * ${f};\n}\n`).join('\n'),
  }));
  const c = performance.now();
  const { lines } = store.learnCode('bench', files, { author: 'bench' });
  const codeMs = performance.now() - c;
  console.log(`Learned ${lines} lines of code in ${Math.round(codeMs)} ms: ${(lines / codeMs).toFixed(1)} per millisecond`);
} finally {
  store.close();
  rmSync(dir, { recursive: true });
}
