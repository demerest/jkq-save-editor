// dump_il.mjs <assembly.dll> <rva>[,<rva>...] [--maxbytes N]
// Minimal CIL dumper for small method bodies.
import { readFileSync } from 'node:fs';

const path = process.argv[2];
const rvas = (process.argv[3] ?? '').split(',').filter(Boolean).map((s) => parseInt(s, 16));
const maxArg = process.argv.indexOf('--maxbytes');
const maxBytes = maxArg > 0 ? Number(process.argv[maxArg + 1]) : 4096;

const buf = readFileSync(path);
const u16 = (o) => buf.readUInt16LE(o);
const u32 = (o) => buf.readUInt32LE(o);

const peOff = u32(0x3c);
const coff = peOff + 4;
const nSec = u16(coff + 2);
const optSize = u16(coff + 16);
const opt = coff + 20;
const magic = u16(opt);
const dd = opt + (magic === 0x20b ? 112 : 96);
const sections = [];
for (let i = 0; i < nSec; i++) {
  const s = opt + optSize + i * 40;
  sections.push({ vs: u32(s + 8), va: u32(s + 12), rs: u32(s + 16), ra: u32(s + 20) });
}
const rva2off = (rva) => {
  for (const s of sections) if (rva >= s.va && rva < s.va + Math.max(s.vs, s.rs)) return rva - s.va + s.ra;
  return null;
};

// opcode table: [name, operandKind]
const T = {};
const set = (code, name, kind = 'none') => (T[code] = [name, kind]);
['nop', 'break'].forEach((n, i) => set(0x00 + i, n));
set(0x02, 'ldarg.0'); set(0x03, 'ldarg.1'); set(0x04, 'ldarg.2'); set(0x05, 'ldarg.3');
set(0x06, 'ldloc.0'); set(0x07, 'ldloc.1'); set(0x08, 'ldloc.2'); set(0x09, 'ldloc.3');
set(0x0a, 'stloc.0'); set(0x0b, 'stloc.1'); set(0x0c, 'stloc.2'); set(0x0d, 'stloc.3');
set(0x0e, 'ldarg.s', 'u1'); set(0x0f, 'ldarga.s', 'u1'); set(0x10, 'starg.s', 'u1');
set(0x11, 'ldloc.s', 'u1'); set(0x12, 'ldloca.s', 'u1'); set(0x13, 'stloc.s', 'u1');
set(0x14, 'ldnull'); set(0x15, 'ldc.i4.m1'); set(0x16, 'ldc.i4.0'); set(0x17, 'ldc.i4.1');
set(0x18, 'ldc.i4.2'); set(0x19, 'ldc.i4.3'); set(0x1a, 'ldc.i4.4'); set(0x1b, 'ldc.i4.5');
set(0x1c, 'ldc.i4.6'); set(0x1d, 'ldc.i4.7'); set(0x1e, 'ldc.i4.8');
set(0x1f, 'ldc.i4.s', 'i1'); set(0x20, 'ldc.i4', 'i4'); set(0x21, 'ldc.i8', 'i8');
set(0x22, 'ldc.r4', 'r4'); set(0x23, 'ldc.r8', 'r8');
set(0x25, 'dup'); set(0x26, 'pop'); set(0x27, 'jmp', 'token'); set(0x28, 'call', 'token');
set(0x29, 'calli', 'token'); set(0x2a, 'ret');
set(0x2b, 'br.s', 's1'); set(0x2c, 'brfalse.s', 's1'); set(0x2d, 'brtrue.s', 's1');
set(0x2e, 'beq.s', 's1'); set(0x2f, 'bge.s', 's1'); set(0x30, 'bgt.s', 's1');
set(0x31, 'ble.s', 's1'); set(0x32, 'blt.s', 's1'); set(0x33, 'bne.un.s', 's1');
set(0x34, 'bge.un.s', 's1'); set(0x35, 'bgt.un.s', 's1'); set(0x36, 'ble.un.s', 's1');
set(0x37, 'blt.un.s', 's1');
for (const [i, n] of ['br', 'brfalse', 'brtrue', 'beq', 'bge', 'bgt', 'ble', 'blt', 'bne.un', 'bge.un', 'bgt.un', 'ble.un', 'blt.un'].entries()) set(0x38 + i, n, 's4');
set(0x45, 'switch', 'switch');
set(0x46, 'ldind.i1'); set(0x47, 'ldind.u1'); set(0x48, 'ldind.i2'); set(0x49, 'ldind.u2');
set(0x4a, 'ldind.i4'); set(0x4b, 'ldind.u4'); set(0x4e, 'ldind.ref');
set(0x4f, 'stind.ref'); set(0x50, 'stind.i1'); set(0x51, 'stind.i2'); set(0x52, 'stind.i4');
set(0x58, 'add'); set(0x59, 'sub'); set(0x5a, 'mul'); set(0x5b, 'div'); set(0x5c, 'div.un');
set(0x5d, 'rem'); set(0x5e, 'rem.un'); set(0x5f, 'and'); set(0x60, 'or'); set(0x61, 'xor');
set(0x62, 'shl'); set(0x63, 'shr'); set(0x64, 'shr.un'); set(0x65, 'neg'); set(0x66, 'not');
set(0x67, 'conv.i1'); set(0x68, 'conv.i2'); set(0x69, 'conv.i4'); set(0x6a, 'conv.i8');
set(0x6b, 'conv.r4'); set(0x6c, 'conv.r8'); set(0x6d, 'conv.u4'); set(0x6e, 'conv.u8');
set(0x76, 'conv.r.un'); set(0x7b, 'ldfld', 'token'); set(0x7c, 'ldflda', 'token');
set(0x7d, 'stfld', 'token'); set(0x6f, 'callvirt', 'token'); set(0x72, 'ldstr', 'token'); set(0x73, 'newobj', 'token'); set(0x74, 'castclass', 'token'); set(0x75, 'isinst', 'token'); set(0x79, 'unbox', 'token'); set(0x7a, 'throw'); set(0x7e, 'ldsfld', 'token'); set(0xa5, 'unbox.any', 'token'); set(0xdc, 'endfinally'); set(0x7f, 'ldsflda', 'token');
set(0x80, 'stsfld', 'token'); set(0x81, 'stobj', 'token'); set(0x8c, 'box', 'token');
set(0x8d, 'newarr', 'token'); set(0x8e, 'ldlen'); set(0x8f, 'ldelema', 'token');
set(0x90, 'ldelem.i1'); set(0x91, 'ldelem.u1'); set(0x92, 'ldelem.i2'); set(0x93, 'ldelem.u2');
set(0x94, 'ldelem.i4'); set(0x95, 'ldelem.u4'); set(0x9a, 'ldelem.ref');
set(0x9c, 'stelem.i1'); set(0x9d, 'stelem.i2'); set(0x9e, 'stelem.i4'); set(0xa2, 'stelem.ref');
set(0xa3, 'ldelem', 'token'); set(0xa4, 'stelem', 'token');
set(0xc2, 'refanyval', 'token'); set(0xc3, 'ckfinite');
set(0xd0, 'ldtoken', 'token'); set(0xd1, 'conv.u2'); set(0xd2, 'conv.u1'); set(0xd3, 'conv.i');
set(0xdd, 'leave', 's4'); set(0xde, 'leave.s', 's1'); set(0xdf, 'stind.i'); set(0xe0, 'conv.u');

const FE = {};
const fe = (code, name, kind = 'none') => (FE[code] = [name, kind]);
fe(0x01, 'ceq'); fe(0x02, 'cgt'); fe(0x03, 'cgt.un'); fe(0x04, 'clt'); fe(0x05, 'clt.un');
fe(0x06, 'ldftn', 'token'); fe(0x07, 'ldvirtftn', 'token'); fe(0x09, 'ldarg', 'u2');
fe(0x0a, 'ldarga', 'u2'); fe(0x0b, 'starg', 'u2'); fe(0x0c, 'ldloc', 'u2');
fe(0x0d, 'ldloca', 'u2'); fe(0x0e, 'stloc', 'u2'); fe(0x15, 'initobj', 'token');
fe(0x16, 'constrained.', 'token'); fe(0x12, 'unaligned.', 'u1'); fe(0x13, 'volatile.');
fe(0x11, 'cmp', 'token');

function disasm(il, baseRva) {
  const out = [];
  let o = 0;
  while (o < il.length) {
    const start = o;
    let op = il[o++];
    let e;
    if (op === 0xfe) {
      const b2 = il[o++];
      e = FE[b2] ?? [`0xfe 0x${b2.toString(16)}`, 'none'];
    } else e = T[op] ?? [`0x${op.toString(16).padStart(2, '0')}`, 'none'];
    const [name, kind] = e;
    let arg = '';
    if (kind === 'u1') arg = String(il[o++]);
    else if (kind === 'i1' || kind === 's1') {
      const v = il[o++]; arg = String(v > 127 ? v - 256 : v);
    } else if (kind === 'u2') { arg = String(u16(o + 0) ?? 0); o += 2; }
    else if (kind === 'i4' || kind === 's4' || kind === 'token') {
      arg = '0x' + il.readUInt32LE(o).toString(16); o += 4;
    } else if (kind === 'i8') { arg = '0x' + il.readBigInt64LE(o).toString(16); o += 8; }
    else if (kind === 'r4') { arg = String(il.readFloatLE(o)); o += 4; }
    else if (kind === 'r8') { arg = String(il.readDoubleLE(o)); o += 8; }
    else if (kind === 'switch') {
      const n = il.readUInt32LE(o); o += 4;
      const ts = [];
      for (let k = 0; k < n; k++) { ts.push(il.readInt32LE(o)); o += 4; }
      arg = `(${n}) [${ts.join(', ')}]`;
    }
    out.push(`  IL_${String(start).padStart(4, '0')}: ${name}${arg ? ' ' + arg : ''}`);
  }
  return out.join('\n');
}

for (const rva of rvas) {
  const off = rva2off(rva);
  if (off == null) { console.log(`rva 0x${rva.toString(16)}: unmapped`); continue; }
  const b0 = buf[off];
  let codeSize, headerSize, ilOff;
  if ((b0 & 3) === 2) { headerSize = 1; codeSize = b0 >> 2; ilOff = off + 1; }
  else {
    const flags = u16(off);
    headerSize = (flags & 0x8) ? 12 : 12;
    codeSize = u32(off + 4);
    ilOff = off + headerSize;
  }
  const il = buf.subarray(ilOff, Math.min(ilOff + codeSize, ilOff + maxBytes));
  console.log(`\n=== rva 0x${rva.toString(16)}  file 0x${off.toString(16)}  codesize ${codeSize}`);
  console.log('  bytes: ' + [...il].map((x) => x.toString(16).padStart(2, '0')).join(' '));
  console.log(disasm(il, rva));
}

