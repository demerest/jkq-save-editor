// fit_records.mjs <save.dat> <live_now.txt>
// Line the live item list up against the freshly written payload to derive the
// exact per-record framing: walk id-by-id using the known plaintext.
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

const raw = readFileSync(process.argv[2]);
const payload = transform(Buffer.from(raw.subarray(18)), false);
const md5ok = createHash('md5').update(payload).digest().equals(raw.subarray(2, 18));

const live = [];
for (const line of readFileSync(process.argv[3], 'utf8').split(/\r?\n/)) {
  const m = line.match(/idx=(\d+)\s+id=(\S+)\s+amount=(-?\d+)/);
  if (m) live.push({ idx: Number(m[1]), id: m[2], amount: Number(m[3]) });
}
live.sort((a, b) => a.idx - b.idx);
console.log(`payload=${payload.length} md5_ok=${md5ok} live=${live.length}`);
console.log(`first live id: ${live[0].id} (amount ${live[0].amount}), last: ${live[live.length - 1].id}`);

// locate first record: [len][id]
const lenByte = live[0].id.length;
let pos = -1;
for (let i = 1; i < payload.length; i++) {
  if (payload[i - 1] !== lenByte) continue;
  if (payload.toString('latin1', i, i + lenByte) === live[0].id) { pos = i - 1; break; }
}
if (pos < 0) { console.log('first record not found'); process.exit(1); }
console.log(`first record starts at 0x${pos.toString(16)}; u16 before = ${payload.readUInt16LE(pos - 2)}`);

// walk: record i occupies [start_i, start_{i+1})
const starts = [pos];
let cursor = pos;
for (let k = 1; k < live.length; k++) {
  const want = live[k].id;
  const L = want.length;
  let at = -1;
  for (let i = cursor + 4; i + L < payload.length; i++) {
    if (payload[i - 1] !== L) continue;
    if (payload.toString('latin1', i, i + L) === want) { at = i - 1; break; }
  }
  if (at < 0) { console.log(`stop: ${want} not found after 0x${cursor.toString(16)} (k=${k})`); break; }
  starts.push(at);
  cursor = at;
}
console.log(`records delimited: ${starts.length}`);

// tail size = distance from end of id+guid+? to next start; classify
const sizes = new Map();
for (let k = 0; k + 1 < starts.length; k++) {
  const s = starts[k];
  const idLen = live[k].id.length;
  const guidEnd = s + 1 + idLen + 16;        // [len][id][guid16]
  const tail = starts[k + 1] - guidEnd;
  sizes.set(tail, (sizes.get(tail) || 0) + 1);
  if (k < 6) {
    const bytes = [...payload.subarray(guidEnd, starts[k + 1])].map((b) => b.toString(16).padStart(2, '0')).join(' ');
    console.log(`  ${live[k].id} amt=${live[k].amount} guidEnd=0x${guidEnd.toString(16)} tail=${tail} [${bytes}]`);
  }
}
console.log('tail-size histogram:', [...sizes.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}:${v}`).join(' '));
console.log(`after last record: 0x${starts[starts.length - 1].toString(16)}`);