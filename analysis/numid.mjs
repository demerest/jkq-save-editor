// numid.mjs -- extract (item_id -> numeric Id) from a save and test hash hypotheses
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

const buf = readFileSync(process.argv[2]);
const payload = transform(Buffer.from(buf.subarray(18)), false);
const isIdChar = (c) => (c >= 0x61 && c <= 0x7a) || (c >= 0x30 && c <= 0x39) || c === 0x5f;

const pairs = [];
for (let i = 4; i + 8 < payload.length; i++) {
  if (!payload.subarray(i, i + 4).equals(Buffer.from('item'))) continue;
  const len = payload[i - 1];
  if (len < 5 || len > 60 || i + len + 24 >= payload.length) continue;
  let ok = true;
  for (let j = 0; j < len; j++) if (!isIdChar(payload[i + j])) { ok = false; break; }
  if (!ok) continue;
  if (payload[i - 2] !== 0 || payload[i - 3] !== 0 || payload[i - 4] !== 0) continue;
  const id = payload.toString('latin1', i, i + len);
  const amountOffset = i + len + 17;
  const numId = payload.readUInt16LE(amountOffset + 3);
  pairs.push({ id, amount: payload[amountOffset], numId });
}
console.log(`records=${pairs.length}`);
console.log(pairs.slice(0, 8).map((p) => `${p.id} amount=${p.amount} numId=${p.numId}`).join('\n'));

// ---- candidate hashes ----
const fnv1a = (s) => { let h = 0x811c9dc5 >>> 0; for (const ch of Buffer.from(s, 'latin1')) { h ^= ch; h = Math.imul(h, 0x01000193) >>> 0; } return h >>> 0; };
const fnv1 = (s) => { let h = 0x811c9dc5 >>> 0; for (const ch of Buffer.from(s, 'latin1')) { h = Math.imul(h, 0x01000193) >>> 0; h ^= ch; } return h >>> 0; };
const djb2 = (s) => { let h = 5381; for (const ch of Buffer.from(s, 'latin1')) h = ((h * 33) + ch) >>> 0; return h >>> 0; };
const sdbm = (s) => { let h = 0; for (const ch of Buffer.from(s, 'latin1')) h = (ch + (h << 6) + (h << 16) - h) >>> 0; return h >>> 0; };
const crc32 = (s) => {
  let c, crc = 0xffffffff;
  for (const b of Buffer.from(s, 'latin1')) {
    c = (crc ^ b) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
};
const unityStrToHash = (s) => crc32(s); // Animator.StringToHash lowercases + CRC32
const netFx = (s) => {
  let h1 = (5381 << 16) + 5381, h2 = h1;
  const chars = [...s].map((c) => c.charCodeAt(0));
  for (let i = 0; i < chars.length; i += 2) {
    h1 = (((h1 << 5) + h1) ^ chars[i]) | 0;
    if (i + 1 < chars.length) h2 = (((h2 << 5) + h2) ^ chars[i + 1]) | 0;
  }
  return (h1 + Math.imul(h2, 1566083941)) >>> 0;
};
const md5lo = (s) => createHash('md5').update(s).digest().readUInt32LE(0);

const cands = {
  fnv1a16: (s) => fnv1a(s) & 0xffff,
  fnv1a16hi: (s) => (fnv1a(s) >>> 16) & 0xffff,
  fnv1_16: (s) => fnv1(s) & 0xffff,
  djb2_16: (s) => djb2(s) & 0xffff,
  sdbm_16: (s) => sdbm(s) & 0xffff,
  crc32_16: (s) => crc32(s) & 0xffff,
  unity_16: (s) => unityStrToHash(s) & 0xffff,
  netfx_16: (s) => netFx(s) & 0xffff,
  md5_16: (s) => md5lo(s) & 0xffff,
  fnv1a_mod766: (s) => fnv1a(s) % 766,
};

for (const [name, fn] of Object.entries(cands)) {
  let hit = 0;
  for (const p of pairs) if (fn(p.id) === p.numId) hit++;
  if (hit > 0) console.log(`  ${name}: ${hit}/${pairs.length} match`);
}
console.log('numId range:', Math.min(...pairs.map((p) => p.numId)), '..', Math.max(...pairs.map((p) => p.numId)));
