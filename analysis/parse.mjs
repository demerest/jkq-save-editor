// parse.mjs <save.dat> [live_now.txt] ??? walk the Items list using the measured layout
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
const p = transform(Buffer.from(raw.subarray(18)), false);
const md5ok = createHash('md5').update(p).digest().equals(raw.subarray(2, 18));
const isId = (c) => c >= 0x20 && c <= 0x7e;

function readRecord(p, o) {
  const len = p[o];
  if (len < 5 || len > 60) return null;
  for (let i = 0; i < len; i++) if (!isId(p[o + 1 + i])) return null;
  const id = p.toString('latin1', o + 1, o + 1 + len);
  let q = o + 1 + len + 16;         // skip guid
  const b0 = p[q++];
  const amount = p[q++];
  const level = p[q++];
  const isWeapon = p[q++];
  let extra = 0;
  if (isWeapon) {
    extra += 2;   // quality u8, qualityAttr s8
    extra += 4;   // blood i32
    extra += 1;   // loaded u8
    extra += 4;   // acquisition u32
    extra += 4;   // used u32
    extra += 1;   // isNew
  } else {
    extra += 4;   // id i32
    extra += 4;   // ?
    extra += 1;   // bool
  }
  q += extra;
  return { id, amount, level, isWeapon, b0, start: o, end: q };
}

// find the first record that parses and whose preceding u16 looks like a count
let start = -1, countField = 0;
for (let i = 1; i < p.length - 8; i++) {
  const r = readRecord(p, i);
  if (!r || !r.id.startsWith('item_')) continue;
  const c = p.readUInt16LE(i - 2);
  if (c < 1 || c > 4000) continue;
  start = i; countField = c; break;
}
if (start < 0) { console.log('no list found'); process.exit(1); }

console.log(`payload=${p.length} md5_ok=${md5ok} list@0x${start.toString(16)} count_field=${countField}`);

let o = start;
const recs = [];
for (let i = 0; i < countField + 8; i++) {
  const r = readRecord(p, o);
  if (!r || !r.id.startsWith('item_')) { console.log(`  stop at record ${i}, offset 0x${o.toString(16)}`); break; }
  recs.push(r);
  o = r.end;
}
console.log(`parsed ${recs.length} records, end 0x${o.toString(16)}`);
console.log(`  first: ${recs[0].id} amt=${recs[0].amount} weapon=${recs[0].isWeapon}`);
console.log(`  last : ${recs[recs.length - 1].id} amt=${recs[recs.length - 1].amount}`);
const zeros = recs.filter((r) => r.amount === 0).length;
console.log(`  zero-amount records: ${zeros}`);

// compare with live list
if (process.argv[3]) {
  const live = [];
  for (const line of readFileSync(process.argv[3], 'utf8').split(/\r?\n/)) {
    const m = line.match(/idx=(\d+)\s+id=(\S+)\s+amount=(-?\d+)/);
    if (m) live.push({ id: m[2], amount: Number(m[3]) });
  }
  let same = 0, diff = 0;
  for (let i = 0; i < Math.min(live.length, recs.length); i++) {
    if (live[i].id === recs[i].id && live[i].amount === recs[i].amount) same++;
    else { diff++; if (diff <= 5) console.log(`  mismatch @${i}: file ${recs[i].id}/${recs[i].amount} live ${live[i].id}/${live[i].amount}`); }
  }
  console.log(`  vs live: ${same} match, ${diff} differ (live=${live.length}, file=${recs.length})`);
}
const bytesAfter = [...p.subarray(o, o + 24)].map((b) => b.toString(16).padStart(2, '0')).join(' ');
console.log(`  bytes after list: ${bytesAfter}`);

