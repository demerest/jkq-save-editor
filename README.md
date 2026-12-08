# jkq-save-editor

Offline editor for **Jump King Quest** save files. Read every item stack in a save, change the
counts, or add items the save doesn't have yet — with the game closed, without memory scanning
and without Cheat Engine.

JKQ saves are **obfuscated, not encrypted**: the payload is scrambled by a reversible byte
permutation and carries a plain MD5 of its own plaintext. That checksum is recomputable, so a
rewritten save is a valid save. This repo is the working set of tools that reverse-engineered
that layout and the record framing, plus the live-memory harness used to verify them.

## Quick start

```bat
:: 1. close the game
:: 2. look at what you have
node jkq_edit.mjs list "C:\Users\<you>\AppData\LocalLow\Nexile\JKQ\Saves\<steamid64>\<guid>.dat"

:: 3. change a quantity
node jkq_edit.mjs set "<save>" item_coffeewithsugar 99

:: 4. add an item that isn't in the save (clone a record, fresh instance id)
node jkq_edit.mjs add "<save>" item_stonecoldt6 item_stoneperfectt1 99

:: 5. load the game, check the inventory
```

Every write copies the original to `<file>.bak` first, re-scrambles the payload and recomputes
the MD5. Requires Node.js (tested on 26.x); no dependencies.

## Where the save is

```
%USERPROFILE%\AppData\LocalLow\Nexile\JKQ\Saves\<steamid64>\<guid>.dat
```

`<guid>.dat` is the run save — that's where the inventory lives. `progress.dat` in the same
folder uses the same container but only holds summary data.

## Commands

| Command | Purpose |
|---|---|
| `node jkq_edit.mjs list <save> [--names]` | every item id and stack amount, optionally with display names |
| `node jkq_edit.mjs map <save>` | id, stored numeric index, amount |
| `node jkq_edit.mjs parse <save>` | framing diagnostics (list offset, count, zero stacks) |
| `node jkq_edit.mjs set <save> <id> <n> [...]` | change stack amounts (0-255) |
| `node jkq_edit.mjs convert <save> <old> <new> [n]` | retarget an existing record to another item |
| `node jkq_edit.mjs add <save> <donor> <new> [n]` | append a cloned record as a new item |
| `node jkq_save.mjs decode <in> <out.bin>` | write the plaintext payload for inspection |
| `node jkq_save.mjs strings <in>` | printable runs in the payload |
| `node jkq_save.mjs find <in> <ascii>` | hexdump around every occurrence of a string |

`set` accepts pairs, so one call can set many items:

```bat
node jkq_edit.mjs set "<save>" item_coffeewithsugar 99 item_cookedfrog 40 item_cigarettepack 60
```

Item ids include everything from `item_*` consumables to equipment, weapons and developer test
items. `data/item_ids.txt` lists 766 ids harvested from the running game, with 247 marked as
present in the reference save; `node jkq_edit.mjs list "<save>"` is the authoritative list for
*your* save.

## Display names

The save stores ids (`item_coffeewithsugar`), not the text the game prints. Those strings live in
the game's localization table, which can be dumped from a running game:

```bat
:: 1. dump the localization table (game running, save loaded)
tasklist /fi "imagename eq JKQ.exe"
powershell -ExecutionPolicy Bypass -File live\jkqmem.ps1 -Action locdump -ProcId <pid> > data\localization.tsv

:: 2. join it onto the id catalog
node analysis\namecat.mjs

:: 3. use it
node jkq_edit.mjs list "<save>" --names
```

Reference run (2026-12-08): **247/247 owned items named**, 739/766 catalog ids named, 733 with
descriptions. Names keep the game's own markup — `***Perfect Humorstone +1***`, `<i>`,
`<gradient=Gradient_Attribute_Phlegmatic>` — strip it if you render them.

Most keys match after dropping `item_`, the `_name`/`_description` suffix and every underscore
(`item_stone_perfect_t1_name` -> `item_stoneperfectt1`). A handful of ids need an explicit alias
because the table uses different words: `item_coffeewithsugar` is keyed `item_coffee_name`
("Coffee with Sugar"), `item_bow` is `item_starterbow`, and the crown ids drop a `_hat` suffix.
Those aliases and the reasoning behind each are in `analysis/namecat.mjs`.

## GUI (Windows, single exe)

`gui/JkqSaveEditor` is a WinForms front end that reads the format directly — no Node, no runtime
install. The item-name table is embedded, so one file is the whole tool. Download
`JkqSaveEditor.exe` from the [releases page](../../releases) or build it below.

- finds the newest save under `%USERPROFILE%\AppData\LocalLow\Nexile\JKQ\Saves` on startup
- item list with in-game names, editable amounts, search by name or id
- "Add item..." from the full 766-id catalog (clones a record with a fresh `InstanceId`)
- warns loudly while `JKQ.exe` is running, because the game rewrites the save on exit
- writes `<save>.bak`, then re-reads the file it just wrote and refuses to report success if the
  list no longer parses

```bat
dotnet publish gui\JkqSaveEditor\JkqSaveEditor.csproj -c Release -r win-x64 ^
  --self-contained true -p:PublishSingleFile=true ^
  -p:EnableCompressionInSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true -o gui\dist
```

The same binary has headless modes, which is how it is tested without clicking anything:

```bat
JkqSaveEditor.exe --selftest "<save>"                  :: must report roundtrip_identical=True
JkqSaveEditor.exe --uismoke "<save>"                   :: builds the window, loads rows, exits
JkqSaveEditor.exe --set  <in> <out> <item_id> <amount> :: byte-identical to jkq_edit.mjs set
JkqSaveEditor.exe --add  <in> <out> <item_id> <amount> :: same clone rule as jkq_edit.mjs add
```

## How it works

```
[u8 flag][u8 version][16-byte MD5(plaintext payload)][scrambled payload]
```

- Only the payload is scrambled; the header is in the clear.
- Scramble pairs byte `i` with byte `len-1-i`, offsets each by `i`, then interleaves them with
  `0xD4`/`0x2B` masks. Fully reversible.
- The item list is `[u16 count]` followed by contiguous variable-length records:
  `[u8 len][id][16-byte InstanceId][b0][amount][level][isWeapon]` + 9 or 16 trailing bytes.
- `AMOUNT` is the single byte at `idStart + len + 17`, hard-capped at 255.

Full write-up, including the two rules that were learned the hard way (a clone needs a **fresh
`InstanceId`**, and the stored item index is irrelevant), is in
[docs/SAVE-FORMAT.md](docs/SAVE-FORMAT.md).

## Repo layout

```
jkq_edit.mjs            main editor (list / map / parse / set / convert / add)
jkq_save.mjs            decode, encode, string search
gui/JkqSaveEditor/      WinForms front end (single-file exe, self-contained)
analysis/
  parse.mjs             walk the item list with framing diagnostics
  fit_records.mjs       derive per-record framing by lining a save up against a live dump
  validate_amounts.mjs  check a decode against the live inventory
  verify_save.mjs       header / hash / payload sanity check
  probe_save.mjs        format reconnaissance on an unknown save
  compare_lists.mjs     save list vs live list diff
  numid.mjs             id -> numeric index, hash-hypothesis tests
  itemcat.mjs           build data/item_ids.txt from a live dump + a save
  bundle_ids.mjs        scan asset bundles for item_* strings
  unityfs_ids.mjs       UnityFS (LZ4) bundle decoder that yielded nothing (see note)
live/
  jkqmem.ps1            PowerShell/C# live-memory harness (read/write the running process)
  gen_ct.mjs            build a Cheat Engine .CT from a live dump
mono/
  dump_il.mjs           minimal CIL method-body dumper
  dotnet_types.mjs      minimal ECMA-335 TypeDef/field reader
  dotnet_metadata_names.mjs  #Strings heap extractor
data/
  item_ids.txt          766 item ids, 247 marked owned in the reference save
  item_names.txt        ids joined to in-game names + descriptions (harvested 2026-12-08)
  localization.tsv      raw key -> text dump from the live localization table
  idxmap.txt            id / stored index / amount for a 267-record save
  jkq_consumables.CT    sample Cheat Engine table (one session's heap addresses)
legacy/
  jkq_scramble.mjs      first attempt - WRONG (scrambles the whole file). Kept as a record.
docs/
  SAVE-FORMAT.md        container, scramble, record layout, add/convert rules
  LIVE-MEMORY.md        Mono object model, live harness actions, session-address caveats
```

## Notes and limits

- **Close the game before editing.** It holds the save in memory and rewrites the file on
  save/exit, so an edit made while playing is silently lost.
- **Steam Cloud** can restore the old file. Either let Steam upload the edited save, or disable
  cloud sync for JKQ while testing.
- **The game clamps per item on load.** Setting coffee to 200 produced 180 in game; read values
  back after loading instead of assuming 255 sticks.
- Records are single bytes, so 0-255 is the format limit and 0..N is the practical one.
- Some ids are developer/test items that never spawn in normal play (`item_stoneperfectt1..t6`,
  the `+1` upgrade variants). They load and display, but may do nothing.
- `data/jkq_consumables.CT` holds addresses from one specific session. Heap addresses move on
  every launch, so regenerate it with `live/gen_ct.mjs` rather than trusting the checked-in copy.
- UnityFS bundles in this game are encrypted (`flags 0x243` includes
  `kArchiveUsesAssetBundleEncryption`), which is why item names had to be harvested from live
  memory. `analysis/bundle_ids.mjs` and `analysis/unityfs_ids.mjs` are the dead ends that proved it.

## Status

Verified against the 2026-12-08 save: all 247 decoded stack amounts matched the live inventory,
`add` was load-tested in game (`item_stoneperfectt1` at 99 appeared as "Perfect Humorstone
+1"), and `convert` was confirmed in game the same day — the retargeted record loaded and
showed up as the new item.

`set` had a two-byte-off bug until 2026-12-08: it wrote the `isWeapon` byte instead of the amount,
which silently broke the record walk. Fixed; `set` now writes the same byte `add` and `convert`
use, and its output is byte-identical to the GUI's `--set`.