// bundle_ids.mjs — scan asset bundles for ASCII "item_*" strings (LZ4 blocks are often stored raw)
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2];
const files = [];
(function walk(p) {
  for (const n of readdirSync(p)) {
    const f = join(p, n);
    const s = statSync(f);
    if (s.isDirectory()) walk(f);
    else files.push(f);
  }
})(root);

const isId = (c) => (c >= 0x61 && c <= 0x7a) || (c >= 0x30 && c <= 0x39) || c === 0x5f;
const found = new Set();
const needle = Buffer.from('item_');

for (const f of files) {
  const buf = readFileSync(f);
  let at = 0;
  for (;;) {
    const i = buf.indexOf(needle, at);
    if (i < 0) break;
    let j = i + 5;
    while (j < buf.length && isId(buf[j])) j++;
    if (j - i >= 6 && j - i <= 64) found.add(buf.toString('latin1', i, j));
    at = i + 1;
  }
  console.log(`  ${f.split('\\').pop()}: total ${found.size}`);
}
console.log(`distinct ids in bundles: ${found.size}`);
console.log([...found].sort().slice(0, 10));