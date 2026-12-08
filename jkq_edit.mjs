// jkq_edit.mjs -- offline editor for Jump King Quest saves
//   list    <file> [--names]                show every item record (with display names)
//   parse   <file>                          framing diagnostics
//   set     <file> <id> <value> [...]       change stack amounts (0-255)
//   convert <file> <old_id> <new_id> [amt]  retarget a record to another item
//   add     <file> <donor_id> <new_id> [amt] append a cloned record
//
// container: [u8 flag][u8 version][16-byte MD5(plaintext)][scrambled payload]
// list:      [u16 count][record ...]        (layout measured 2026-12-08)
import { readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';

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

function decode(file) {
  const buf = readFileSync(file);
  const payload = Buffer.from(buf.subarray(18));
  transform(payload, false);
  const ok = createHash('md5').update(payload).digest().equals(buf.subarray(2, 18));
  return { flag: buf[0], version: buf[1], payload, ok };
}

function encode(flag, version, payload) {
  const body = Buffer.from(payload);
  transform(body, true);
  const md5 = createHash('md5').update(payload).digest();
  return Buffer.concat([Buffer.from([flag, version]), md5, body]);
}

const printable = (c) => c >= 0x20 && c <= 0x7e;

// record: [len][id][guid16][b0][amount][level][isWeapon] + extras
//   isWeapon: [u8 quality][s8 qualityAttr][i32 blood][u8 loaded][u32 acq][u32 used][u8 isNew]
//   else    : [i32 itemIndex][u32 ?][u8 ?]
function readRecord(p, o) {
  const len = p[o];
  if (len < 5 || len > 60) return null;
  for (let i = 0; i < len; i++) if (!printable(p[o + 1 + i])) return null;
  const id = p.toString('latin1', o + 1, o + 1 + len);
  if (!id.startsWith('item_')) return null;
  let q = o + 1 + len + 16;
  if (q + 4 > p.length) return null;
  const b0 = p[q++], amount = p[q++], level = p[q++], isWeapon = p[q++];
  const amountOffset = q - 3;                                  // idStart + len + 17
  const indexOffset = q + (isWeapon ? 2 : 0);
  const index = p.readInt32LE(indexOffset);
  q += isWeapon ? 2 + 4 + 1 + 4 + 4 + 1 : 4 + 4 + 1;
  if (q > p.length) return null;
  return { id, amount, level, isWeapon, b0, amountOffset, indexOffset, index, start: o, end: q };
}

function findList(p) {
  for (let i = 1; i < p.length - 8; i++) {
    const r = readRecord(p, i);
    if (!r) continue;
    const count = p.readUInt16LE(i - 2);
    if (count < 1 || count > 4000) continue;
    const recs = [];
    let o = i;
    for (let k = 0; k < count; k++) {
      const rr = readRecord(p, o);
      if (!rr) break;
      recs.push(rr);
      o = rr.end;
    }
    if (recs.length === count) return { start: i, end: o, count, countOffset: i - 2, recs };
  }
  return null;
}

const [cmd, file, ...rest] = process.argv.slice(2);
const fail = (m) => { console.error(m); process.exit(1); };

// optional display names harvested from the game (see analysis/namecat.mjs)
function loadNames() {
  try {
    const map = new Map();
    for (const line of readFileSync(new URL('./data/item_names.txt', import.meta.url), 'utf8').split(/\r?\n/)) {
      if (!line || line.startsWith('#')) continue;
      const [id, , name] = line.split('\t');
      if (id && name) map.set(id, name);
    }
    return map;
  } catch {
    return null;
  }
}

if (cmd === 'list') {
  const names = process.argv.includes('--names') ? loadNames() : null;
  if (process.argv.includes('--names') && !names) fail('--names: data/item_names.txt not found');
  const s = decode(file);
  const L = findList(s.payload);
  if (!L) fail('item list not found');
  console.log(`md5_ok=${s.ok} payload=${s.payload.length} count=${L.count} parsed=${L.recs.length}`);
  for (const r of L.recs) {
    console.log(`${r.id}\t${r.amount}${r.isWeapon ? '\tweapon' : ''}${names ? '\t' + (names.get(r.id) ?? '') : ''}`);
  }
} else if (cmd === 'map') {
  const s = decode(file);
  const L = findList(s.payload);
  if (!L) fail('item list not found');
  for (const r of L.recs) console.log(`${r.id}\t${r.index}\t${r.amount}`);
} else if (cmd === 'parse') {
  const s = decode(file);
  const L = findList(s.payload);
  if (!L) fail('item list not found');
  const zeros = L.recs.filter((r) => r.amount === 0).length;
  console.log(`md5_ok=${s.ok} payload=${s.payload.length}`);
  console.log(`list@0x${L.start.toString(16)} end=0x${L.end.toString(16)} count=${L.count} parsed=${L.recs.length} zero_amount=${zeros}`);
  console.log(`bytes after list: ${[...s.payload.subarray(L.end, L.end + 16)].map((b) => b.toString(16).padStart(2, '0')).join(' ')}`);
} else if (cmd === 'set') {
  const s = decode(file);
  if (!s.ok) fail('header MD5 does not match payload - refusing');
  const L = findList(s.payload);
  if (!L) fail('item list not found');
  const want = new Map();
  for (let i = 0; i < rest.length; i += 2) want.set(rest[i], Number(rest[i + 1]));
  const done = new Set();
  for (const r of L.recs) {
    if (!want.has(r.id)) continue;
    const v = want.get(r.id);
    if (!(v >= 0 && v <= 255)) { console.error(`${r.id}: ${v} out of 0..255`); continue; }
    console.log(`${r.id}: ${r.amount} -> ${v}`);
    s.payload[r.amountOffset] = v;
    done.add(r.id);
  }
  for (const id of want.keys()) if (!done.has(id)) console.log(`${id}: NOT FOUND in this save`);
  copyFileSync(file, file + '.bak');
  writeFileSync(file, encode(s.flag, s.version, s.payload));
  const check = decode(file);
  console.log(`wrote ${file} (backup ${file}.bak)  md5_ok=${check.ok}`);
} else if (cmd === 'convert' || cmd === 'add') {
  const s = decode(file);
  if (!s.ok) fail('header MD5 does not match payload - refusing');
  const L = findList(s.payload);
  if (!L) fail('item list not found');
  const [donorId, newId, amountArg] = rest;
  if (!donorId || !newId) fail(`usage: ${cmd} <file> <donor_id> <new_id> [amount]`);
  const donor = L.recs.find((r) => r.id === donorId);
  if (!donor) fail(`${donorId}: NOT FOUND in this save`);
  const amount = amountArg === undefined ? donor.amount : Number(amountArg);
  if (!(amount >= 0 && amount <= 255)) fail(`amount ${amount} out of 0..255`);

  const block = Buffer.from(s.payload.subarray(donor.start, donor.end));
  const tail = block.subarray(1 + donorId.length);            // guid + fields
  const rec = Buffer.concat([Buffer.from([newId.length]), Buffer.from(newId, 'latin1'), tail]);
  rec[1 + newId.length + 16 + 1] = amount;                    // amount byte
  if (cmd === 'add') randomBytes(16).copy(rec, 1 + newId.length); // fresh InstanceId

  if (cmd === 'convert') {
    s.payload = Buffer.concat([s.payload.subarray(0, donor.start), rec, s.payload.subarray(donor.end)]);
    console.log(`${donorId} -> ${newId} (amount ${amount})`);
  } else {
    const out = Buffer.concat([s.payload.subarray(0, L.end), rec, s.payload.subarray(L.end)]);
    out.writeUInt16LE(L.count + 1, L.countOffset);
    s.payload = out;
    console.log(`appended ${newId} (amount ${amount}) cloned from ${donorId}; count ${L.count} -> ${L.count + 1}`);
  }

  copyFileSync(file, file + '.bak');
  writeFileSync(file, encode(s.flag, s.version, s.payload));
  const check = decode(file);
  const L2 = findList(check.payload);
  console.log(`wrote ${file} (backup ${file}.bak)  md5_ok=${check.ok}  reparsed=${L2 ? L2.recs.length + '/' + L2.count : 'FAILED'}`);
} else {
  console.log('usage: list|parse|set|convert|add <file> ...');
}
