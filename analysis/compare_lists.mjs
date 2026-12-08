// compare_lists.mjs <save_list.txt> <live_items.txt>
import { readFileSync } from 'node:fs';

const save = new Map();
for (const line of readFileSync(process.argv[2], 'utf8').split(/\r?\n/)) {
  const m = line.match(/^(item_\S+)\t(\d+)$/);
  if (m) save.set(m[1], Number(m[2]));
}
const live = new Map();
for (const line of readFileSync(process.argv[3], 'utf8').split(/\r?\n/)) {
  const m = line.match(/id=(\S+)\s+amount=(-?\d+)$/);
  if (m) live.set(m[1], Number(m[2]));
}

let both = 0, agree = 0;
const bad = [];
for (const [id, v] of save) {
  if (!live.has(id)) continue;
  both++;
  if (live.get(id) === v) agree++;
  else if (bad.length < 10) bad.push(`${id}: save=${v} live=${live.get(id)}`);
}
console.log(`save=${save.size} live=${live.size} overlap=${both} agree=${agree}`);
for (const b of bad) console.log('  ' + b);