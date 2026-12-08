// unityfs_ids.mjs <bundle> ??? decode a UnityFS bundle (LZ4/LZ4HC) and extract item_* strings
import { readFileSync } from 'node:fs';

// ---- LZ4 block decompression (Unity uses raw block format) ----
function lz4Decode(src, dstLen) {
  const dst = Buffer.allocUnsafe(dstLen);
  let s = 0, d = 0;
  while (d < dstLen && s < src.length) {
    const token = src[s++];
    let litLen = token >> 4;
    if (litLen === 15) {
      let b;
      do { b = src[s++]; litLen += b; } while (b === 255);
    }
    if (litLen > 0) {
      if (s + litLen > src.length) litLen = src.length - s;
      src.copy(dst, d, s, s + litLen);
      s += litLen; d += litLen;
    }
    if (d >= dstLen) break;
    if (s + 2 > src.length) break;
    const offset = src[s] | (src[s + 1] << 8);
    s += 2;
    let matchLen = (token & 15) + 4;
    if ((token & 15) === 15) {
      let b;
      do { b = src[s++]; matchLen += b; } while (b === 255);
    }
    let m = d - offset;
    if (m < 0) break;
    const end = Math.min(d + matchLen, dstLen);
    while (d < end) dst[d++] = dst[m++];
  }
  return dst.subarray(0, d);
}

// ---- UnityFS header ----
function cstr(buf, p) {
  let e = p;
  while (buf[e] !== 0) e++;
  return { s: buf.toString('latin1', p, e), next: e + 1 };
}

const file = process.argv[2];
const buf = readFileSync(file);
let p = 0;
const sig = buf.toString('latin1', 0, 7);
if (sig !== 'UnityFS') throw new Error('not UnityFS: ' + sig);
p = 8;
const version = buf.readUInt32BE(p); p += 4;
const eng = cstr(buf, p); p = eng.next;
const rev = cstr(buf, p); p = rev.next;
const totalSize = Number(buf.readBigInt64BE(p)); p += 8;
const ciSize = buf.readUInt32BE(p); p += 4;
const uiSize = buf.readUInt32BE(p); p += 4;
const flags = buf.readUInt32BE(p); p += 4;
console.log(`ver=${version} eng=${eng.s} rev=${rev.s} size=${totalSize} blocksInfo ${ciSize}->${uiSize} flags=0x${flags.toString(16)}`);

const compType = flags & 0x3f;          // 0 none, 1 LZMA, 2/3 LZ4/LZ4HC
const infoCompressed = (flags & 0x40) !== 0;

let info;
if (infoCompressed) {
  const raw = buf.subarray(p, p + ciSize);
  info = compType === 0 ? Buffer.from(raw) : lz4Decode(raw, uiSize);
} else {
  info = buf.subarray(p, p + uiSize);
}
p += ciSize;

// ---- blocksInfo ----
console.log('info head: ' + info.subarray(0,48).toString('hex')); console.log('info len: ' + info.length); let q = 16; // skip hash
const blockCount = info.readUInt32BE(q); q += 4;
const blocks = [];
for (let i = 0; i < blockCount; i++) {
  const u = info.readUInt32BE(q); q += 4;
  const c = info.readUInt32BE(q); q += 4;
  const f = info.readUInt16BE(q); q += 2;
  blocks.push({ u, c, f });
}
const nodeCount = info.readUInt32BE(q); q += 4;
const nodes = [];
for (let i = 0; i < nodeCount; i++) {
  const off = Number(info.readBigInt64BE(q)); q += 8;
  const size = Number(info.readBigInt64BE(q)); q += 8;
  const fl = info.readUInt32BE(q); q += 4;
  const nm = cstr(info, q); q = nm.next;
  nodes.push({ off, size, fl, name: nm.s });
}
console.log(`blocks=${blockCount} nodes=${nodeCount}`);
for (const n of nodes) console.log(`  node ${n.name} size=${n.size}`);

// ---- decompress blocks and scan ----
const isId = (c) => (c >= 0x61 && c <= 0x7a) || (c >= 0x30 && c <= 0x39) || c === 0x5f;
const found = new Set();
const needle = Buffer.from('item_');
let scanned = 0;
for (const b of blocks) {
  const raw = buf.subarray(p, p + b.c); p += b.c;
  const data = b.f === 0 ? Buffer.from(raw) : lz4Decode(raw, b.u); // flag 0 = stored
  scanned += data.length;
  let at = 0;
  for (;;) {
    const i = data.indexOf(needle, at);
    if (i < 0) break;
    let j = i + 5;
    while (j < data.length && isId(data[j])) j++;
    if (j - i >= 6 && j - i <= 64) found.add(data.toString('latin1', i, j));
    at = i + 1;
  }
}
console.log(`scanned ${scanned} bytes, distinct item_* strings: ${found.size}`);
console.log([...found].sort().join('\n'));
