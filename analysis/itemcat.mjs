// itemcat.mjs — build a clean item-id catalog and mark owned ones
// inputs: itemids.txt (from live memory dump: "<addr> item_xyz")
//         live_save_list.txt (from jkq_edit.mjs list: "item_xyz\t<amount>")
import { readFileSync, writeFileSync } from 'node:fs';

const raw = [];
for (const line of readFileSync(process.argv[2] ?? 'itemids.txt', 'utf8').split(/\r?\n/)) {
  const m = line.match(/\b(item_[a-z0-9_]+)\s*$/);
  if (m) raw.push(m[1]);
}

const owned = new Map();
for (const line of readFileSync(process.argv[3] ?? 'live_save_list.txt', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^(item_\S+)\t(\d+)$/);
  if (m) owned.set(m[1], Number(m[2]));
}

const isLocKey = (id) =>
  /_(name|description|desc|title|tooltip|flavour|flavor|plural)$/.test(id) ||
  id === 'item_';

const ids = [...new Set(raw)].filter((id) => !isLocKey(id)).sort();

// ids present in the save but missing from the capture (should be none)
const missingFromCapture = [...owned.keys()].filter((id) => !ids.includes(id));

const line = (id) => `${id}${owned.has(id) ? `\towned=${owned.get(id)}` : ''}`;
const text = [
  '# Jump King Quest item ids (captured from the running game, 2026-12-07)',
  `# ${ids.length} ids; ${owned.size} present in this save`,
  '# usage: node jkq_edit.mjs set "<save>.dat" <item_id> <0..255>',
  '#',
  ...ids.map(line),
].join('\n');
writeFileSync('item_ids.txt', text + '\n');

console.log(`raw strings=${raw.length} unique=${new Set(raw).size} catalog=${ids.length} owned=${owned.size}`);
console.log(`owned ids missing from capture: ${missingFromCapture.length}${missingFromCapture.length ? ' -> ' + missingFromCapture.join(', ') : ''}`);
const groups = { helmet: 0, legs: 0, torso: 0, hands: 0, weapon: 0, other: 0 };
for (const id of ids) {
  if (/helmet|hat|cap|crown|hood/.test(id)) groups.helmet++;
  else if (/legs|boots|greaves/.test(id)) groups.legs++;
  else if (/torso|chest|armor|robe/.test(id)) groups.torso++;
  else if (/hands|gloves|gauntlet/.test(id)) groups.hands++;
  else if (/sword|axe|mace|spear|bow|dagger|blade|hammer|flail|lance|staff|gun|stick|odachi|katana|halberd|scythe|shield/.test(id)) groups.weapon++;
  else groups.other++;
}
console.log('rough groups:', JSON.stringify(groups));
console.log('sample of consumable-ish ids:');
for (const id of ids.filter((i) => /frog|coffee|cig|food|potion|meat|ale|drink|slop|oil|berry|mushroom|herb/.test(i)).slice(0, 25)) {
  console.log('  ' + line(id));
}