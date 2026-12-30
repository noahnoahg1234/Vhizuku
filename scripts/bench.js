// Measures how fast Hizuku saves and searches facts, using a throwaway database on disk.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/db.js';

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
