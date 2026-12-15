// Lists UI strings that are missing (or no longer used) in each editor locale file.
// usage: node scripts/i18n-check.mjs
import fs from 'node:fs';
import path from 'node:path';

const src = path.resolve('packages/editor/src');
const files = fs.readdirSync(src, { recursive: true }).filter((f) => /\.(ts|tsx)$/.test(f) && !f.endsWith('i18n.ts'));
const used = new Set();
const re = /\bt\(\s*(['"])((?:(?!\1)[^\\]|\\.)*)\1/g;
for (const f of files) {
  for (const m of fs.readFileSync(path.join(src, f), 'utf8').matchAll(re)) used.add(m[2].replace(/\\(['"\\])/g, '$1'));
}
const dir = path.join(src, 'locales');
let problems = 0;
for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.json'))) {
  const dict = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  const missing = [...used].filter((k) => !dict[k]);
  const unused = Object.keys(dict).filter((k) => !k.startsWith('_') && !used.has(k));
  problems += missing.length;
  console.log(`\n${f} (${dict._name ?? '?'}): ${used.size - missing.length}/${used.size} translated`);
  for (const k of missing) console.log(`  missing: ${JSON.stringify(k)}`);
  for (const k of unused) console.log(`  unused:  ${JSON.stringify(k)}`);
}
process.exitCode = problems ? 1 : 0;
