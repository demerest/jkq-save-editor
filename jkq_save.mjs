// jkq_save.mjs — decode/inspect JKQ save files
// layout: [byte flag][byte version][16-byte MD5 of plaintext][scrambled payload]
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

export function transform(data, forward) {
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

export function decode(file) {
  const buf = readFileSync(file);
  const flag = buf[0], version = buf[1];
  const hash = buf.subarray(2, 18);
  const payload = Buffer.from(buf.subarray(18));
  transform(payload, false);
  const ok = createHash('md5').update(payload).digest().equals(hash);
  return { flag, version, hash, payload, ok };
}

export function encode(flag, version, payload) {
  const body = Buffer.from(payload);
  transform(body, true);
  const hash = createHash('md5').update(payload).digest();
  return Buffer.concat([Buffer.from([flag, version]), hash, body]);
}

const [cmd, file, out] = process.argv.slice(2);
if (cmd === 'decode') {
  const s = decode(file);
  console.log(`flag=${s.flag} version=0x${s.version.toString(16)} md5_ok=${s.ok} payload=${s.payload.length}`);
  writeFileSync(out, s.payload);
  console.log(`wrote ${out}`);
} else if (cmd === 'strings') {
  const s = decode(file);
  const runs = s.payload.toString('latin1').match(/[\x20-\x7e]{5,}/g) ?? [];
  console.log(`md5_ok=${s.ok} runs=${runs.length}`);
  for (const r of runs.slice(0, 40)) console.log('  ' + r);
} else if (cmd === 'find') {
  const s = decode(file);
  const needle = Buffer.from(process.argv[4], 'latin1');
  let from = 0, n = 0;
  for (;;) {
    const at = s.payload.indexOf(needle, from);
    if (at < 0 || n >= 6) break;
    console.log(`--- @0x${at.toString(16)} (lenbyte=0x${s.payload[at - 1].toString(16)})`);
    const lo = Math.max(0, at - 40), hi = Math.min(s.payload.length, at + 80);
    for (let o = lo; o < hi; o += 16) {
      const line = s.payload.subarray(o, Math.min(hi, o + 16));
      console.log(`  ${o.toString(16).padStart(6, '0')}  ${[...line].map((b) => b.toString(16).padStart(2, '0')).join(' ')}  ${[...line].map((b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : '.')).join('')}`);
    }
    n++; from = at + 1;
  }
} else {
  console.log('usage: decode <in> <out> | strings <in> | find <in> <ascii>');
}