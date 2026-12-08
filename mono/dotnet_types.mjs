// dotnet_types.mjs <assembly.dll> [typeNameRegex] [--fields] [--methods]
// Minimal ECMA-335 metadata reader: prints TypeDefs (with nesting), their
// declared fields in declaration order (runtime layout order), field
// signatures and any explicit ClassLayout/FieldLayout data.
import { readFileSync } from 'node:fs';

const path = process.argv[2];
const argRe = process.argv[3] && !process.argv[3].startsWith('--') ? new RegExp(process.argv[3], 'i') : null;
const wantFields = process.argv.includes('--fields') || true;
const wantMethods = process.argv.includes('--methods');
const buf = readFileSync(path);
const u8 = (o) => buf[o];
const u16 = (o) => buf.readUInt16LE(o);
const u32 = (o) => buf.readUInt32LE(o);

// ---------- PE ----------
const peOff = u32(0x3c);
const coff = peOff + 4;
const numSections = u16(coff + 2);
const optSize = u16(coff + 16);
const opt = coff + 20;
const magic = u16(opt);
const ddOff = opt + (magic === 0x20b ? 112 : 96);
const cliRva = u32(ddOff + 14 * 8);
const sections = [];
for (let i = 0; i < numSections; i++) {
  const s = opt + optSize + i * 40;
  sections.push({ vsize: u32(s + 8), vaddr: u32(s + 12), rsize: u32(s + 16), raddr: u32(s + 20) });
}
const rva2off = (rva) => {
  for (const s of sections) if (rva >= s.vaddr && rva < s.vaddr + Math.max(s.vsize, s.rsize)) return rva - s.vaddr + s.raddr;
  return null;
};
const cliOff = rva2off(cliRva);
const md = rva2off(u32(cliOff + 8));
const verLen = u32(md + 12);
let p = md + 16 + verLen;
p += (4 - (p % 4)) % 4;
p += 2;
const nStreams = u16(p); p += 2;
const streams = {};
for (let i = 0; i < nStreams; i++) {
  const off = u32(p); const size = u32(p + 4); p += 8;
  let e = p; while (buf[e] !== 0) e++;
  streams[buf.toString('latin1', p, e)] = { off: md + off, size };
  p = e + 1; p += (4 - (p % 4)) % 4;
}
const STR = streams['#Strings'];
const readStr = (idx) => {
  if (idx === 0) return '';
  const b = STR.off + idx;
  let e = b; const lim = Math.min(buf.length, b + 8192); while (e < lim && buf[e] !== 0) e++;
  return buf.toString('utf8', b, e);
};

// ---------- #~ tables ----------
const T = streams['#~'] || streams['#-'];
const heapSizes = u8(T.off + 6);
const valid = buf.readBigUInt64LE(T.off + 8);
const rows = new Array(64).fill(0);
let rp = T.off + 24;
for (let i = 0; i < 64; i++) if ((valid >> BigInt(i)) & 1n) { rows[i] = u32(rp); rp += 4; }
console.error('[dbg] heapSizes=0x' + heapSizes.toString(16) + ' rows=' + rows.map((v, i) => (v ? `${i.toString(16)}:${v}` : '')).filter(Boolean).join(' '));
const strIdx = heapSizes & 1 ? 4 : 2;
const guidIdx = heapSizes & 2 ? 4 : 2;
const blobIdx = heapSizes & 4 ? 4 : 2;

const c = (tagBits, tables) => ({ coded: true, tagBits, tables });
const S = { str: { s: 'str' }, guid: { s: 'guid' }, blob: { s: 'blob' } };
const I = (t) => ({ idx: t });
const U8 = { sz: 1 }, U16 = { sz: 2 }, U32 = { sz: 4 };
const schema = {
  0x00: [U16, S.str, S.guid, S.guid, S.guid],
  0x01: [c(2, [0, 1, 0x1a, 1]), S.str, S.str],
  0x02: [U32, S.str, S.str, c(2, [2, 1, 0x1b]), I(4), I(6)],
  0x03: [I(4)],
  0x04: [U16, S.str, S.blob],
  0x05: [I(6)],
  0x06: [U32, U16, U16, S.str, S.blob, I(8)],
  0x07: [I(8)],
  0x08: [U16, U16, S.str],
  0x09: [I(2), c(2, [2, 1, 0x1b])],
  0x0a: [c(3, [2, 1, 0x1a, 6, 0x1b]), S.str, S.blob],
  0x0b: [U8, U8, c(2, [4, 8, 0x17]), S.blob],
  0x0c: [c(5, [6, 4, 1, 2, 8, 9, 0x0a, 0x0e, 0x17, 0x14, 0x11, 0x1a, 0x1b, 0x20, 0x23, 0x26, 0x27, 0x28, 0x2a, 0x2c, 0x2b]), c(3, [6, 0x0a]), S.blob],
  0x0d: [c(1, [4, 8]), S.blob],
  0x0e: [U16, c(2, [2, 6, 0x20]), S.blob],
  0x0f: [U16, U32, I(2)],
  0x10: [U32, I(4)],
  0x11: [S.blob],
  0x12: [I(2), I(0x14)],
  0x13: [I(0x14)],
  0x14: [U16, S.str, c(2, [2, 1, 0x1b])],
  0x15: [I(2), I(0x17)],
  0x16: [I(0x17)],
  0x17: [U16, S.str, S.blob],
  0x18: [U16, I(6), c(1, [0x14, 0x17])],
  0x19: [I(2), c(1, [6, 0x0a]), c(1, [6, 0x0a])],
  0x1a: [S.str],
  0x1b: [S.blob],
  0x1c: [U16, c(1, [4, 6]), S.str, I(0x1a)],
  0x1d: [U32, I(4)],
  0x1e: [U32, U32],
  0x1f: [U32],
  0x20: [U32, U16, U16, U16, U16, U32, S.blob, S.str, S.str],
  0x21: [U32],
  0x22: [U32, U32, U32],
  0x23: [U16, U16, U16, U16, U32, S.blob, S.str, S.str, S.blob],
  0x24: [U32, I(0x23)],
  0x25: [U32, U32, U32, I(0x23)],
  0x26: [U32, S.str, S.blob],
  0x27: [U32, U32, S.str, S.str, c(2, [0x26, 0x23, 0x27])],
  0x28: [U32, U32, S.str, c(2, [0x26, 0x23, 0x27])],
  0x29: [I(2), I(2)],
  0x2a: [U16, U16, c(1, [2, 6]), S.str],
  0x2b: [c(1, [6, 0x0a]), S.blob],
  0x2c: [I(0x2a), c(2, [2, 1, 0x1b])],
};
const colSize = (col) => {
  if (col.sz) return col.sz;
  if (col.s) return col.s === 'str' ? strIdx : col.s === 'guid' ? guidIdx : blobIdx;
  if (col.idx !== undefined) return rows[col.idx] < 65536 ? 2 : 4;
  if (col.coded) {
    let max = 0;
    for (const t of col.tables) max = Math.max(max, rows[t]);
    return max < (1 << (16 - col.tagBits)) ? 2 : 4;
  }
  throw new Error('bad col');
};
const tableOff = new Array(64).fill(0);
{
  let o = rp;
  for (let i = 0; i < 64; i++) {
    if (!rows[i]) continue;
    tableOff[i] = o;
    const sc = schema[i];
    if (!sc) throw new Error(`missing schema for table 0x${i.toString(16)} with rows=${rows[i]}`);
    o += rows[i] * sc.reduce((a, col) => a + colSize(col), 0);
  }
}
const rowSize = (t) => schema[t].reduce((a, col) => a + colSize(col), 0);
// read one column of a row
function readCol(t, rowIdx, colIdx) {
  const sc = schema[t];
  let off = tableOff[t] + rowIdx * rowSize(t);
  for (let i = 0; i < colIdx; i++) off += colSize(sc[i]);
  const col = sc[colIdx];
  const sz = colSize(col);
  const v = sz === 2 ? u16(off) : sz === 4 ? u32(off) : u8(off);
  if (col.coded) {
    const tag = v & ((1 << col.tagBits) - 1);
    const idx = v >>> col.tagBits;
    return { tag, table: col.tables[tag], row: idx };
  }
  return v;
}
// ---- names ----
const typeDefName = (i) => readStr(readCol(2, i - 1, 1));
const typeDefNs = (i) => readStr(readCol(2, i - 1, 2));
const nestedMap = new Map(); // nested -> enclosing
for (let i = 0; i < rows[0x29]; i++) nestedMap.set(readCol(0x29, i, 0), readCol(0x29, i, 1));
function typeFullName(i) {
  const n = typeDefName(i);
  const ns = typeDefNs(i);
  if (nestedMap.has(i)) return `${typeFullName(nestedMap.get(i))}+${n}`;
  return ns ? `${ns}.${n}` : n;
}
const typeRefName = (i) => {
  const n = readStr(readCol(1, i, 1));
  const ns = readStr(readCol(1, i, 2));
  return ns ? `${ns}.${n}` : n;
};
function typeDefOrRefName(v) {
  if (typeof v !== 'object') return String(v);
  if (v.table === 2) return typeFullName(v.row);
  if (v.table === 1) return typeRefName(v.row);
  if (v.table === 0x1b) return '<typespec>';
  return `<tbl${v.table}>`;
}
// ---- field signature decoding ----
const BLOB = streams['#Blob'];
const readBlob = (idx) => {
  let o = BLOB.off + idx;
  const b0 = buf[o++];
  let len = b0;
  if (b0 & 0x80) {
    if ((b0 & 0xc0) === 0x80) { len = ((b0 & 0x3f) << 8) | buf[o++]; }
    else { len = ((b0 & 0x1f) << 24) | (buf[o++] << 16) | (buf[o++] << 8) | buf[o++]; }
  }
  return { start: o, end: o + len };
};
const prim = {
  0x01: 'void', 0x02: 'bool', 0x03: 'char', 0x04: 'sbyte', 0x05: 'byte', 0x06: 'short',
  0x07: 'ushort', 0x08: 'int', 0x09: 'uint', 0x0a: 'long', 0x0b: 'ulong', 0x0c: 'float',
  0x0d: 'double', 0x0e: 'string', 0x16: 'TypedReference', 0x18: 'IntPtr', 0x19: 'UIntPtr',
  0x1c: 'object',
};
function decodeSig(o) {
  const et = buf[o++];
  const rd = () => { const x = buf[o]; o++; return x; };
  const comp = () => {
    let v = rd();
    if (!(v & 0x80)) return v;
    if ((v & 0xc0) === 0x80) return ((v & 0x3f) << 8) | rd();
    return ((v & 0x1f) << 24) | (rd() << 16) | (rd() << 8) | rd();
  };
  const tdor = () => { const v = comp(); const tag = v & 3; const row = v >>> 2; return typeDefOrRefName({ table: [2, 1, 0x1b][tag], row }); };
  if (prim[et]) return { type: prim[et], o };
  switch (et) {
    case 0x0f: { const inner = decodeSig(o); return { type: inner.type + '*', o: inner.o }; }
    case 0x10: return { type: 'byref', o };
    case 0x11: return { type: 'valuetype ' + tdor(), o };
    case 0x12: return { type: tdor(), o };
    case 0x13: return { type: `!${comp()}`, o };
    case 0x1e: return { type: `!!${comp()}`, o };
    case 0x1d: { const inner = decodeSig(o); return { type: inner.type + '[]', o: inner.o }; }
    case 0x14: {
      const inner = decodeSig(o); comp(); comp(); comp(); comp();
      return { type: inner.type + '[,???]', o };
    }
    case 0x15: {
      const kind = buf[o++];
      const name = tdor();
      const n = comp();
      const args = [];
      for (let i = 0; i < n; i++) { const a = decodeSig(o); args.push(a.type); o = a.o; }
      return { type: `${kind === 0x11 ? 'valuetype' : ''}${name}<${args.join(',')}>`.trim(), o };
    }
    case 0x1f: case 0x20: {
      const v = comp(); void v;
      return decodeSig(o);
    }
    default: return { type: `0x${et.toString(16)}`, o };
  }
}
function fieldSig(blobIdx) {
  const { start } = readBlob(blobIdx);
  let o = start;
  const kind = buf[o++];
  if (kind === 0x06) { const r = decodeSig(o); return r.type; }
  return `<sig 0x${kind.toString(16)}>`;
}
function methodSig(blobIdx) {
  const { start } = readBlob(blobIdx);
  let o = start;
  const conv = buf[o++];
  const comp = () => {
    let v = buf[o++];
    if (!(v & 0x80)) return v;
    if ((v & 0xc0) === 0x80) return ((v & 0x3f) << 8) | buf[o++];
    return ((v & 0x1f) << 24) | (buf[o++] << 16) | (buf[o++] << 8) | buf[o++];
  };
  const n = comp();
  const ret = decodeSig(o); o = ret.o;
  const ps = [];
  for (let i = 0; i < n; i++) { const a = decodeSig(o); ps.push(a.type); o = a.o; }
  const inst = (conv & 0x10) ? 'instance ' : '';
  return `${inst}${ret.type} (${ps.join(', ')})`;
}

// ---------- collect ----------
const fieldsOfType = new Map();
{
  const fieldPtr = rows[0x03] ? true : false;
  for (let t = 1; t <= rows[2]; t++) {
    const startT = readCol(2, t - 1, 4);
    const endT = t < rows[2] ? readCol(2, t, 4) : rows[4] + 1;
    const list = [];
    for (let f = startT; f < endT; f++) {
      const fi = fieldPtr ? readCol(0x03, f - 1, 0) : f;
      if (fi < 1 || fi > rows[4]) continue;
      list.push({ name: readStr(readCol(4, fi - 1, 1)), sig: fieldSig(readCol(4, fi - 1, 2)), flags: readCol(4, fi - 1, 0), row: fi });
    }
    fieldsOfType.set(t, list);
  }
}
const fieldLayout = new Map();
for (let i = 0; i < rows[0x10]; i++) fieldLayout.set(readCol(0x10, i, 1), readCol(0x10, i, 0));
const classLayout = new Map();
for (let i = 0; i < rows[0x0f]; i++) classLayout.set(readCol(0x0f, i, 2), { pack: readCol(0x0f, i, 0), size: readCol(0x0f, i, 1) });

// method ranges too
const methodsOfType = new Map();
{
  for (let t = 1; t <= rows[2]; t++) {
    const s = readCol(2, t - 1, 5);
    const e = t < rows[2] ? readCol(2, t, 5) : rows[6] + 1;
    const list = [];
    for (let m = s; m < e; m++) {
      if (m < 1 || m > rows[6]) continue;
      list.push({ name: readStr(readCol(6, m - 1, 3)), sig: methodSig(readCol(6, m - 1, 4)), flags: readCol(6, m - 1, 2), rva: readCol(6, m - 1, 0), row: m });
    }
    methodsOfType.set(t, list);
  }
}

const flagStr = (f) => {
  const out = [];
  if (f & 1) out.push('public'); else out.push('internal');
  if (f & 0x10) out.push('class'); if (f & 0x08) out.push('interface');
  if (f & 0x80) out.push('abstract'); if (f & 0x40) out.push('sealed');
  if (f & 0x20) out.push('specialname');
  if (f & 0x100) out.push('rtspecialname');
  return out.join(' ');
};

if (process.argv.includes('--field-row')) {
  const r = Number(process.argv[process.argv.indexOf('--field-row') + 1]);
  const sigIdx = readCol(4, r - 1, 2);
  const bl = readBlob(sigIdx);
  const bytes = [...buf.subarray(bl.start, bl.end)].map((x) => x.toString(16).padStart(2, '0')).join(' ');
  console.log(`Field[${r}] name=${readStr(readCol(4, r - 1, 1))} flags=0x${readCol(4, r - 1, 0).toString(16)} sigblob@${sigIdx} bytes=[${bytes}] parsed=${fieldSig(sigIdx)}`);
  process.exit(0);
}
if (process.argv.includes('--numeric')) {
  const prims = new Set(['int', 'uint', 'short', 'ushort', 'long', 'ulong', 'byte', 'sbyte', 'float', 'double']);
  for (let t = 1; t <= rows[2]; t++) {
    const full = typeFullName(t);
    if (argRe && !argRe.test(full)) continue;
    const hits = [];
    for (const f of fieldsOfType.get(t) ?? []) {
      const ty = f.sig.replace(/^(valuetype|class)\s+/, '');
      if (prims.has(f.sig) || (f.sig.startsWith('valuetype ') && prims.has(ty.split('<')[0]))) {
        if (!(f.flags & 0x10)) hits.push(`      ${f.sig.padEnd(12)} ${f.name}`);
      }
    }
    if (hits.length) console.log(`${full}\n${hits.join('\n')}`);
  }
  process.exit(0);
}
if (process.argv.includes('--td-row')) {
  const r = Number(process.argv[process.argv.indexOf('--td-row') + 1]);
  const size = rowSize(2);
  const off = tableOff[2] + (r - 1) * size;
  const bytes = [...buf.subarray(off, off + 24)].map((x) => x.toString(16).padStart(2, '0')).join(' ');
  console.log(`TypeDef row ${r} @0x${off.toString(16)} size=${size} raw=[${bytes}]`);
  for (let ci = 0; ci < 6; ci++) {
    const v = readCol(2, r - 1, ci);
    console.log(`  col${ci}: ${typeof v === 'object' ? `tag=${v.tag} table=${v.table} row=${v.row}` : v}`);
  }
  console.log(`  name="${typeDefName(r)}" ns="${typeDefNs(r)}" full="${typeFullName(r)}"`);
  process.exit(0);
}
if (process.argv.includes('--str')) {
  const idx = Number(process.argv[process.argv.indexOf('--str') + 1]);
  console.log(`md=0x${md.toString(16)} STR.off=0x${STR.off.toString(16)} size=${STR.size}`);
  console.log(`idx=${idx} str="${readStr(idx)}"`);
  console.log('bytes=' + [...buf.subarray(STR.off + idx, STR.off + idx + 32)].map((x) => x.toString(16).padStart(2, '0')).join(' '));
  process.exit(0);
}
let shown = 0;
if (process.argv.includes('--typerefs')) {
  for (let i = 1; i <= Math.min(rows[1], 40); i++) {
    const scope = readCol(1, i - 1, 0);
    console.log(`TypeRef[${i}] ${typeRefName(i)}   scope=${typeof scope === 'object' ? `tbl${scope.table}#${scope.row}` : scope}`);
  }
  process.exit(0);
}
const all = [];
for (let t = 1; t <= rows[2]; t++) {
  const full = typeFullName(t);
  if (argRe && !argRe.test(full) && !argRe.test(typeDefName(t))) continue;
  all.push([t, full]);
}
console.log(`# ${path}\n# TypeDefs=${rows[2]} matched=${all.length}`);
for (const [t, full] of all) {
  const base = typeDefOrRefName(readCol(2, t - 1, 3));
  const cl = classLayout.get(t);
  console.log(`\n=== [0x02${String(t).padStart(6, '0')}] ${full}  : ${base || '-'}  {${flagStr(readCol(2, t - 1, 0))}}${cl ? `  [explicit pack=${cl.pack} size=${cl.size}]` : ''}`);
  if (wantFields) {
    let i = 0;
    for (const f of fieldsOfType.get(t) ?? []) {
      const fl = fieldLayout.has(f.row) ? ` @${fieldLayout.get(f.row)}` : '';
      const st = f.flags & 0x10 ? 'static' : 'instance';
      console.log(`   f${String(i).padStart(2)} ${st.padEnd(8)} ${f.sig.padEnd(44)} ${f.name}${fl}   (0x06${String(f.row).padStart(6, '0')})`);
      i++;
    }
  }
  if (wantMethods) {
    for (const m of methodsOfType.get(t) ?? []) {
      console.log(`   m0x06${String(m.row).padStart(6,'0')} ${m.sig}  ${m.name}`);
    }
  }
  shown++;
}

