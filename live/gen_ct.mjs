// gen_ct.mjs — build a Cheat Engine .CT from `live_items.txt`
// input lines: "<addr> idx=<n> id=<item_id> amount=<n>"
import { readFileSync, writeFileSync } from 'node:fs';

const src = process.argv[2] ?? 'live_items.txt';
const out = process.argv[3] ?? 'jkq_consumables.CT';

const items = [];
for (const line of readFileSync(src, 'utf8').split(/\r?\n/)) {
  const m = line.match(/^([0-9a-f]{12})\s+idx=(\d+)\s+id=(\S+)\s+amount=(-?\d+)$/);
  if (!m) continue;
  items.push({ addr: m[1], idx: Number(m[2]), id: m[3], amount: Number(m[4]) });
}

const pretty = (id) =>
  id.replace(/^item_/, '').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

// priority items first, then the rest alphabetically
const prio = ['item_coffeewithsugar', 'item_cookedfrog', 'item_cigarettepack', 'item_cigarette', 'item_mudoile'];
items.sort((a, b) => {
  const pa = prio.indexOf(a.id), pb = prio.indexOf(b.id);
  if (pa !== pb) return (pa < 0 ? 99 : pa) - (pb < 0 ? 99 : pb);
  return a.id.localeCompare(b.id);
});

let id = 1;
const entry = (it) => `      <CheatEntry>
        <ID>${id++}</ID>
        <Description>"${pretty(it.id)}  [${it.id}]"</Description>
        <VariableType>4 Bytes</VariableType>
        <Address>${it.addr.toUpperCase()}</Address>
      </CheatEntry>`;

const xml = `<?xml version="1.0" encoding="utf-8"?>
<CheatTable CheatEngineTableVersion="47">
  <CheatEntries>
    <CheatEntry>
      <ID>0</ID>
      <Description>"JKQ consumables (live SaveFile)"</Description>
      <Options moHideChildren="1"/>
      <LastState Value="" RealAddress="00000000"/>
      <GroupHeader>1</GroupHeader>
      <CheatEntries>
${items.map(entry).join('\n')}
      </CheatEntries>
    </CheatEntry>
  </CheatEntries>
</CheatTable>
`;

writeFileSync(out, xml);
console.log(`wrote ${out}: ${items.length} entries`);
for (const it of items.slice(0, 6)) console.log(`  ${pretty(it.id)} = ${it.amount} @ ${it.addr}`);