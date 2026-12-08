// namecat.mjs -- join harvested localization strings onto the save item-id catalog
//
//   node analysis/namecat.mjs
//
// inputs (default paths, relative to the repo root):
//   data/item_ids.txt    "<item_id>[\towned=N]"       -- the id catalog from live memory
//   data/_locdump.tsv    -> data/localization.tsv   "<loc_key>\t<text>"  (locdump output)
// output:
//   data/item_names.txt  "<item_id>\t<owned|->\t<name>\t<description>"
//
// Localization keys do not match save ids literally: the save stores `item_stoneperfectt1`
// while the table keys it `item_stone_perfect_t1_name`. Matching therefore strips the `item_`
// prefix, the `_name` / `_description` suffix and every underscore before comparing.
import { readFileSync, writeFileSync } from 'node:fs';

const IDS = 'data/item_ids.txt';
const LOC = 'data/localization.tsv';
const OUT = 'data/item_names.txt';

const norm = (k) =>
  k
    .replace(/^item_/, '')
    .replace(/_(name|description)$/, '')
    .replace(/_/g, '')
    .toLowerCase();

// Ids whose localization stem cannot be reached by normalization, because the save id and the
// table key use different words. Each entry is justified by the name/description text itself,
// e.g. `item_coffeewithsugar` -> `item_coffee_name` = "Coffee with Sugar", whose description
// ("a can of coffee, apparently sweetened with real sugar") identifies the same item.
const ALIAS = {
  coffeewithsugar: 'coffee',
  cigarettepack: 'cigpack',
  gunmachine: 'machinegun',
  judgegavel: 'judge_gavel_replica',
  bow: 'starterbow',
  krulkswordaxedual: 'krulk_swordaxe_dual_replica',
  arrowpremium: 'premium_arrow',
  boltpremium: 'premium_bolt',
  slugpremium: 'premium_slug',
  // the save appends `_hat` to crown ids, the localization key does not
  crownjumpkingpthat: 'crown_jumpkingPT',
  crownphantomkinghat: 'crown_phantomking',
  crowncursekinghat: 'crown_curseking',
  crownarmabogginlegendhat: 'crown_armabogginlegend',
  crownskeletonlordultrahat: 'crown_skeletonlordultra',
};

// --- id catalog -------------------------------------------------------------------------
const ids = [];
for (const line of readFileSync(IDS, 'utf8').split(/\r?\n/)) {
  const t = line.trim();
  if (!t || t.startsWith('#')) continue;
  const [id, owned] = t.split(/\s+/);
  ids.push({ id, owned: owned ? Number(owned.replace('owned=', '')) : null });
}

// --- localization pairs -----------------------------------------------------------------
const table = new Map();
const conflicts = [];
for (const line of readFileSync(LOC, 'utf8').split(/\r?\n/)) {
  if (!line || line.startsWith('#')) continue;
  const tab = line.indexOf('\t');
  if (tab < 0) continue;
  const key = line.slice(0, tab).trim();
  const text = line.slice(tab + 1);
  if (!/_((name)|(description))$/.test(key)) continue;
  const isName = key.endsWith('_name');
  const n = norm(key);
  const slot = table.get(n) ?? { name: '', desc: '' };
  const field = isName ? 'name' : 'desc';
  if (slot[field] && slot[field] !== text) conflicts.push(`${key}: ${slot[field]} != ${text}`);
  if (!slot[field]) slot[field] = text;
  table.set(n, slot);
}

// --- join -------------------------------------------------------------------------------
let named = 0;
let described = 0;
let ownedNamed = 0;
let ownedTotal = 0;
let aliased = 0;
const missing = [];
const rows = [];
for (const { id, owned } of ids) {
  const stem = norm(id);
  const hit = table.get(stem) ?? table.get(norm('item_' + (ALIAS[stem] ?? '')));
  if (hit && ALIAS[stem]) aliased++;
  const name = hit?.name ?? '';
  const desc = hit?.desc ?? '';
  if (name) named++;
  if (desc) described++;
  if (owned !== null) {
    ownedTotal++;
    if (name) ownedNamed++;
  } else if (!name) missing.push(id);
  rows.push(`${id}\t${owned ?? '-'}\t${name}\t${desc}`);
}

const header = [
  '# Jump King Quest item names, harvested from the running game (2026-12-08)',
  `# ${ids.length} ids, ${named} with a name, ${described} with a description`,
  `# ${ownedNamed}/${ownedTotal} owned ids named; ${missing.length} catalog ids have no name`,
  `# ${aliased} ids resolved through the alias table (id and localization key use different words)`,
  '# id\towned\tname\tdescription',
].join('\n');

writeFileSync(OUT, header + '\n' + rows.join('\n') + '\n');

console.log(`ids=${ids.length} named=${named} described=${described}`);
console.log(`owned=${ownedTotal} owned_named=${ownedNamed}`);
console.log(`unnamed_catalog_ids=${missing.length}`);
if (missing.length) console.log('  e.g. ' + missing.slice(0, 8).join(', '));
if (conflicts.length) console.log(`conflicts=${conflicts.length}\n  e.g. ${conflicts.slice(0, 3).join('\n  ')}`);
console.log(`wrote ${OUT}`);