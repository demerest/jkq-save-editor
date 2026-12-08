// validate_amounts.mjs <save.dat> <live_items.txt>
// hypothesis: record = [u16][u8][len][item_id][guid16][u8][amount u16][...]
import { readFileSync } from 'node:fs';
import { decode } from '../jkq_save.mjs';

const savePath = process.argv[2];
const livePath = process.argv[3];

const live = new Map();
for (const line of readFileSync(livePath, 'utf8').split(/\r?\n/)) {
  const m = line.match(/id=(\S+)\s+amount=(-?\d+)$/);
  if (m) live.set(m[1], Number(m[2]));
}

const { payload, ok } = decode(savePath);
console.log(`md5_ok=${ok} payload=${payload.length} liveItems=${live.size}`);

const isIdChar = (c) => (c >= 0x61 && c <= 0x7a) || (c >= 0x30 && c <= 0x39) || c === 0x5f;
let found = 0, match = 0, mismatch = 0, unknown = 0;
const rows = [];

for (let i = 1; i + 8 < payload.length; i++) {
  if (!payload.subarray(i, i + 4).equals(Buffer.from('item'))) continue;
  const len = payload[i - 1];
  if (len < 5 || len > 60 || i + len + 20 >= payload.length) continue;
  let okId = true;
  for (let j = 0; j < len; j++) if (!isIdChar(payload[i + j])) { okId = false; break; }
  if (!okId) continue;
  const id = payload.toString('latin1', i, i + len);
  if (!live.has(id)) continue;
  found++;
  const amountOffset = i + len + 16 + 1;
  const amount = payload[amountOffset];
  const expect = live.get(id);
  if (amount === expect) match++;
  else { mismatch++; if (rows.length < 12) rows.push(`${id}: file=${amount} live=${expect} @0x${amountOffset.toString(16)}`); }
  void unknown;
}

console.log(`records matched to live ids: ${found}`);
console.log(`  amount agrees: ${match}`);
console.log(`  disagrees   : ${mismatch}`);
for (const r of rows) console.log('   ' + r);
