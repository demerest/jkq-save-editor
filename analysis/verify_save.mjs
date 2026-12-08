// verify_save.mjs <file> — confirm header/hash/payload layout
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

function transform(data, forward) {
  const n = data.length;
  for (let i = 0; i < (n >> 1); i++) {
    const j = n - 1 - i;
    let x = data[i], y = data[j];
    if (forward) { x = (x + i) & 0xff; y = (y - i) & 0xff; }
    const t0 = ((x & 0xd4) | (y & 0x2b)) & 0xff;
    const t1 = ((x & 0x2b) | (y & 0xd4)) & 0xff;
    x = t0; y = t1;
    if (!forward) { x = (x - i) & 0xff; y = (y + i) & 0xff; }
    data[i] = x; data[j] = y;
  }
  return data;
}

const file = readFileSync(process.argv[2]);
console.log(`file ${file.length} bytes  head: ${[...file.subarray(0, 4)].map((b) => b.toString(16).padStart(2, '0')).join(' ')}`);

for (const hashLen of [20, 16, 32]) {
  for (const flagFirst of [true, false]) {
    const off = 2 + hashLen;
    if (file.length <= off) continue;
    const stored = file.subarray(2, 2 + hashLen);
    const payload = Buffer.from(file.subarray(off));
    transform(payload, false);
    for (const algo of ['sha1', 'md5', 'sha256']) {
      const h = createHash(algo).update(payload).digest();
      if (h.length !== hashLen) continue;
      if (h.equals(stored)) {
        console.log(`MATCH hash=${algo} hashLen=${hashLen} -> payload @${off}`);
        const s = payload.toString('latin1');
        const runs = s.match(/[\x20-\x7e]{5,}/g) ?? [];
        console.log('  plaintext ascii runs:', runs.slice(0, 10));
        process.exit(0);
      }
    }
  }
}
console.log('no hash match; dumping unscrambled payload at 22 for inspection');
const payload = Buffer.from(file.subarray(22));
transform(payload, false);
const s = payload.toString('latin1');
console.log('  runs:', (s.match(/[\x20-\x7e]{4,}/g) ?? []).slice(0, 12));
console.log('  first 48:', [...payload.subarray(0, 48)].map((b) => b.toString(16).padStart(2, '0')).join(' '));