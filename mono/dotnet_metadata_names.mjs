// Extract #Strings heap entries from a .NET assembly (PE/CLI) and print them
// with their heap offsets.  Usage: node dotnet_metadata_names.mjs <dll> [filterRegex]
import { readFileSync } from 'node:fs';

const path = process.argv[2];
const filter = process.argv[3] ? new RegExp(process.argv[3]) : null;
const buf = readFileSync(path);

function u16(o) { return buf.readUInt16LE(o); }
function u32(o) { return buf.readUInt32LE(o); }
function u64(o) { return Number(buf.readBigUInt64LE(o)); }

// ---- locate PE headers, then the CLI header -> metadata root
const peOff = u32(0x3c);
const coff = peOff + 4;
const numSections = u16(coff + 2);
const optSize = u16(coff + 16);
const opt = coff + 20;
const magic = u16(opt);
const ddOff = opt + (magic === 0x20b ? 112 : 96);
const numDirs = u32(ddOff - 4);
const cliRva = u32(ddOff + 14 * 8);

const sections = [];
for (let i = 0; i < numSections; i++) {
  const s = opt + optSize + i * 40;
  sections.push({
    name: buf.toString('latin1', s, s + 8).replace(/\0+$/, ''),
    vsize: u32(s + 8), vaddr: u32(s + 12),
    rsize: u32(s + 16), raddr: u32(s + 20),
  });
}
const rva2off = (rva) => {
  for (const s of sections) {
    if (rva >= s.vaddr && rva < s.vaddr + Math.max(s.vsize, s.rsize)) return rva - s.vaddr + s.raddr;
  }
  return null;
};

const cliOff = rva2off(cliRva);
const mdRva = u32(cliOff + 8);
const md = rva2off(mdRva);
const verLen = u32(md + 12);
let p = md + 16 + verLen;
p += (4 - (p % 4)) % 4;
p += 2; // flags
const nStreams = u16(p); p += 2;
const streams = {};
for (let i = 0; i < nStreams; i++) {
  const off = u32(p); const size = u32(p + 4); p += 8;
  let end = p; while (buf[end] !== 0) end++;
  const name = buf.toString('latin1', p, end);
  p = end + 1; p += (4 - (p % 4)) % 4;
  streams[name] = { off: md + off, size };
}

const S = streams['#Strings'];
if (!S) { console.error('no #Strings stream'); process.exit(1); }
const base = S.off;
const seen = new Set();
let q = base;
const out = [];
while (q < base + S.size) {
  let e = q; while (e < base + S.size && buf[e] !== 0) e++;
  if (e > q) {
    const s = buf.toString('utf8', q, e);
    if (!seen.has(s)) { seen.add(s); out.push([q - base, s]); }
  }
  q = e + 1;
}
const sel = filter ? out.filter(([, s]) => filter.test(s)) : out;
console.log(`# ${path}  #Strings size=${S.size} entries=${out.length} selected=${sel.length}`);
for (const [off, s] of sel) console.log(`${off}\t${s}`);