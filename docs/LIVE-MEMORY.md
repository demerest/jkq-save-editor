# Jump King Quest — consumable quantity map (live memory)

Target: `S:\home\games\steam\steamapps\common\JUMP KING QUEST\JKQ.exe`
Engine: Unity **Mono** (managed assemblies are plain C#; `JKQ_Data\Managed\Assembly-CSharp.dll`)

## Data model (static, from Assembly-CSharp.dll)

`Nexile.JKQuest.Saving.SaveFile`
- `<Items>` / `<StoredItems>` : `List<Nexile.JKQuest.UI.Inventory.ItemToken>`
- `<Cigarette>` (byte), `<CoffeeWithSugar>` (byte), `<Marbles>` (int) — special-cased counters
- `<QuickItems>` : `List<QuickItem>`

`ItemToken` (managed object; Mono re-orders fields by alignment, so offsets ≠ declaration order)

| Offset | Field | Note |
|-------:|-------|------|
| +0x00 | vtable/klass | `0x1dfc1d924d0` in the session measured 2026-12-07 |
| +0x10 | `ItemId` (string) | MonoString, e.g. `item_cookedfrog` |
| +0x18 | `Tuning` (int[]) | usually null |
| +0x20 | `InstanceId` (Guid, 16 bytes) | |
| +0x30 | `Acquisition` (uint) | |
| +0x34 | `Used` / `Id` region | small int |
| +0x38 | unused / 0 | |
| +0x3c | 0 | |
| **+0x40** | **`Amount` (int)** | **the quantity to edit** |
| +0x44 | `Quality`/`Level` | |
| +0x4c | -1 / flags | |

`SaveFile` object (Mono re-ordered, reference fields first):

| Offset | Field |
|-------:|-------|
| +0x10 | `<Items>` (List<ItemToken>) |
| +0x18 | `<StoredItems>` |
| +0x20 | `<ReimbursableAmmo>` |
| +0x30 | `<Tutorials>` |
| +0x38 | `<RespawnTimers>` |
| +0x58 | `<Nickname>` (string) |
| +0x158 | `<Marbles>` (int) — *not* the HUD currency; HUD gold reads elsewhere |

## Verified in the live process (2026-12-07)

- `item_cookedfrog` (Frog Leg) set to 9 → inventory showed 9. Confirmed the `+0x40` write path.
- Writing `<Marbles>` in all 24 `SaveFile` instances did **not** change the HUD gold.
- Live `SaveFile` in that session: `0x1df9fb0fd20` (257 items), live token list dumped to `live_items.txt`.
  - `item_coffeewithsugar = 1 @ 0x1df9fb20300`
  - `item_cookedfrog = 3 @ 0x1df9fb201e0`
  - `item_cigarettepack = 35 @ 0x1df9fb24f00`

Important: the game keeps **~20+ copies** of every item token and ~24 `SaveFile`
instances (rollback/state history). Only the copy inside the *live* `SaveFile` is read by
the UI and logic. Only one of 19 tagged copies showed up in the inventory (the one in
`0x1df9fb0fd20`).

## Addresses are per-session

The item objects live in the Mono GC heap; addresses change on every launch (and can move
on GC). `data/jkq_consumables.CT` contains **one session's** addresses and is therefore a
snapshot, not a reusable table. After a restart:

1. Re-find the live SaveFile (the instance whose `Items` list the game reads — it is the one
   with the most incoming references).
2. Dump its list and regenerate the table:

```bat
powershell -ExecutionPolicy Bypass -File live\jkqmem.ps1 -Action saveitems -Addr 0x<liveSaveFile> > data\live_items.txt
node live\gen_ct.mjs data\live_items.txt data\jkq_consumables.CT
```

Because addresses are per-session, the offline route (`jkq_edit.mjs`) is the durable one:
edit the save file while the game is closed. The live harness is kept for RE and for
verifying that a decoded save matches what the running game actually shows.

## Harness actions (`live/jkqmem.ps1`, read-only unless noted)

| Action | Purpose |
|--------|---------|
| `modules` / `regions` | process surveys |
| `scanu16 -Text item_` | find MonoString data |
| `findname -Text Nexile.JKQuest...` | name strings + pointers to them |
| `saveitems -Addr <savefile>` | **dumps id + amount for the live list** |
| `lists -Addr <savefile>` | shows every `List<T>` field of a SaveFile |
| `toklist -Text <klass>` | all ItemTokens of a class |
| `objs -Addr <klass>` | all objects of a class |
| `livedetect -Addr <klass>` | which instances mutate (live detection) |
| `findtext -Text <s>` | resolve a UTF-16 hit occurring *anywhere* in a string back to its MonoString |
| `str -Text <addr[,addr]>` | print MonoStrings verbatim (any characters, not just `[a-z0-9_.-]`) |
| `locdump [-Text item_]` | **dump the localization table** as `key<TAB>value` pairs |
| `setamt -Text item_x -Len N -Value <klass>` | **writes** Amount on every copy |
| `setsave -Addr <klass> -Text <hexoff> -Len N` | **writes** an int field on every SaveFile copy |

All writes need the process opened with `PROCESS_VM_WRITE` (already set in the script).

## Localization table (display names)

Measured 2026-12-08. `Nexile.JKQuest.LocalizationManager` holds two static
`Dictionary<string,string>` fields (`fallback`, `lookup`) and exposes `GetLocalizedString(string)`.
The entries are stored as an array of 24-byte records:

```
[key MonoString*][value MonoString*][i32 hash][i32 -1]
```

Keys are `item_<stem>_name` / `item_<stem>_description`; values are the display text, rich-text
tags and all (`***Perfect Humorstone +1***`, `<i>…</i>`, `<gradient=…>`). 1535 pairs were
harvested from a loaded game (778 names, 757 descriptions).

Two traps worth remembering:

- **`TryMonoString` is id-only.** It validates characters against `[a-z0-9_.-]`, so it returns
  null for every display name. Read text with `ReadStr` / the `str` action instead.
- **The table key is not always the save id.** `item_coffeewithsugar` is keyed `item_coffee`,
  `item_cigarettepack` is `item_cigpack`, `item_gunmachine` is `item_machinegun`, `item_bow` is
  `item_starterbow`, and the five crown ids carry an `_hat` suffix the table does not.
  `analysis/namecat.mjs` holds the alias table; everything else joins after stripping `item_`,
  the `_name`/`_description` suffix and all underscores.

Harvest → join is `locdump` → `analysis/namecat.mjs` → `data/item_names.txt`, and
`jkq_edit.mjs list <save> --names` prints a name column.