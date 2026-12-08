# Jump King Quest save format (offline editing)

Measured 2026-12-07/08 against real saves and cross-checked against the live process
inventory (247/247 item quantities agreed).

## Where the saves live

```
%USERPROFILE%\AppData\LocalLow\Nexile\JKQ\Saves\<steamid64>\
```

- `<guid>.dat` — the run save; **this is where the inventory is**.
- `progress.dat` — summary/metadata save, same container.
- `steam_autocloud.vdf` — Steam Cloud bookkeeping; Steam may re-upload the old file over an edit.

## Container

```
[u8 flag][u8 version][16-byte MD5(plaintext payload)][scrambled payload]
```

- Both file types use this container.
- The MD5 is a plain checksum over the **plaintext** payload — recomputable, not a signature.
- Only the payload is scrambled. The 18-byte header is stored in the clear.

## Scrambling (Assembly-CSharp: `Nexile.JKQuest.Saving.SaveHelper`)

Verified from IL (`Scramble` rva 0xa338c, `Unscramble` rva 0xa33c4, `Mix` rva 0xa33fc):

```
Scramble(d):   for i < len/2: Mix(i, ref d[i], ref d[len-1-i], true)
Unscramble(d): for i < len/2: Mix(i, ref d[i], ref d[len-1-i], false)

Mix(i, x, y, f):
    if (f) { x += i; y -= i; }
    t0 = (x & 0xD4) | (y & 0x2B)
    t1 = (x & 0x2B) | (y & 0xD4)
    x = t0; y = t1
    if (!f) { x -= i; y += i; }
```

Both bytes wrap at 8 bits; the loop skips the middle byte of odd-length payloads.
Byte pairs are mirrored around the payload centre, so the transform is fully reversible.

## Item list inside the payload

`SaveFile` serialises `List<ItemToken>` as `[u16 count][record]...` — the count sits at
`listStart - 2` and the records are contiguous with no separators. Each record is written by
`ItemToken.Save` (rva 0xd6374) as:

```
[u8 len]["item_..."] [16-byte InstanceId guid]
  [u8 b0] [u8 AMOUNT] [u8 level] [u8 isWeapon]
  then either 9 bytes  (non-weapon: i32 itemIndex, u32 ?, u8 ?)
       or    16 bytes  (weapon: u8 quality, s8 qualityAttr, i32 blood,
                        u8 loaded, u32 acquisition, u32 used, u8 isNew)
```

- The item id is plain ASCII with a length prefix.
- **`AMOUNT` is one byte at `idStart + len + 17`** (0–255 hard cap). The four fixed bytes after the
  guid go `b0`, `amount`, `level`, `isWeapon` — in that order.
- **Being two bytes off lands on `isWeapon`, not on a harmless field.** A non-zero `isWeapon` makes
  the reader consume 16 trailing bytes instead of 9, so every later record desynchronises and the
  whole list stops parsing. This happened once (an `amountOffset` of `q-1` instead of `q-3` in a
  `set` implementation): the write looked fine and the file still had a valid MD5, but it no longer
  parsed. Verify an edit by re-reading the file, not by trusting the checksum.
- Ids are not restricted to `[a-z0-9_]` — `item_reinforced thread +1` contains a space and a
  `+`, so a narrow charset filter silently truncates the record walk. Printable ASCII is the
  correct test.

## Adding / converting items (load-tested 2026-12-08)

```bat
:: append a faithful clone of a donor record as a different item
node jkq_edit.mjs add "<save>" <donor_id> <new_id> [amount]

:: or retarget an existing record in place (donor is consumed)
node jkq_edit.mjs convert "<save>" <old_id> <new_id> [amount]
```

`add item_stonecoldt6 item_stoneperfectt1 99` loaded fine and the inventory showed
**"Perfect Humorstone +1" x 99**; the list went 267 -> 268 records.

`convert` was confirmed in game on the same day: the retargeted record loaded and appeared as the
new item, with the donor gone. Converting cannot hit the duplicate-identity trap below, because
the record is *replaced* rather than copied — the save still holds exactly one record per
`InstanceId`, so the donor's guid can be kept.

Two rules learned the hard way:

1. **The clone must get a fresh `InstanceId`.** Reusing the donor's 16-byte guid makes the game
   **hang on the loading screen** with no error. `add` generates a random guid for this reason.
   Re-parsing the file and a valid MD5 do **not** prove it will load.
2. **The stored item index does not matter.** `ItemToken.Load` resolves the item from the id
   string (`GetItemIndex(string)`), so a clone may keep the donor's index. An id that isn't in
   the item table throws inside that lookup, `Load` catches it and returns null, and the list
   walk skips the entry — a bad id loses the item, it does not break the load.

Note: some ids are developer/test items that never spawn normally (`item_stoneperfectt1..t6`,
plus the `+1`-style upgrade variants). Adding them is safe but they may have no use in play.

## Tools

```bat
:: list every item id + amount in a save
node jkq_edit.mjs list "<save>"

:: id / stored index / amount for every record
node jkq_edit.mjs map "<save>"

:: change values (writes <file>.bak first, re-scrambles, recomputes MD5)
node jkq_edit.mjs set "<save>" item_coffeewithsugar 180 item_cookedfrog 9

:: inspect / decode only
node jkq_save.mjs decode <in> <out.bin>
node jkq_save.mjs strings <in>
node jkq_save.mjs find <in> item_cookedfrog
```

## Caveats

1. **Close the game first.** It holds the save in memory and rewrites the file on save/exit.
2. **Steam Cloud** may restore the old file. Either let Steam upload the edited file, or disable
   cloud sync for JKQ while testing.
3. Amounts are a single byte, 0–255 — and the **game clamps per item on load**. Setting
   `item_coffeewithsugar` to 200 produced 180 in game and in the reloaded file, so the honest
   max for an item is whatever survives a save/reload round trip. Read the value back after
   loading rather than assuming 255 is accepted.
4. `progress.dat` is the summary/metadata save; the inventory lives in the run `<guid>.dat`.
5. Keep the `.bak` files until you have loaded the save once and confirmed the values.
6. Restore path: `jkq_edit.mjs` writes `<file>.bak` before every write, so a bad edit costs one
   copy-back.