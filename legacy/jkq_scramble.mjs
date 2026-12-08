// DEPRECATED - WRONG. This transforms the WHOLE file, including the 18-byte
// [flag][version][MD5] header, which is stored in the clear. Only the payload is
// scrambled. Output is garbage. Use ../jkq_save.mjs (decode/encode) instead.
// Kept only as a record of the first (incorrect) attempt.
//
// jkq_scramble.mjs <in> [out] [--forward]
// SaveHelper.Scramble / Unscramble from Assembly-CSharp.dll (verified from IL):
//   Scramble:  for i<len/2  Mix(i, ref d[i], ref d[len-1-i], true)
//   Unscramble:for i<len/2  Mix(i, ref d[i], ref d[len-1-i], false)
//   Mix(i,x,y,f): if(f){x+=i;y-=i} t0=(x&0xD4)|(y&0x2B) t1=(x&0x2B)|(y&0xD4)
//                 x=t0;y=t1; if(!f){x-=i;y+=i}       (all byte-wrapped)
import { readFileSync, writeFileSync } from 'node:fs';

function transform(data, forward) {
  const n = data.length;
  for (let i = 0; i < (n >> 1); i++) {
    const j = n - 1 - i;
    let x = data[i], y = data[j];
    if (forward) { x = (x + i) & 0xff; y = (y - i) & 0xff; }
    const t0 = ((x & 0xd4) | (y & 0x2b)) & 0xff;
    const t1 = ((x & 0x2b) | (y & 0xd4)) & 0xff;
    x = t0; y = t1;
    if (!forward) { x = (x - i) & 0xff; y = (y + i) & 0xff; }
    data[i] = x; data[j] = y;
  }
  return data;
}

const inPath = process.argv[2];
const outPath = process.argv[3];
const forward = process.argv.includes('--forward');
let buf = Buffer.from(readFileSync(inPath));
transform(buf, forward);
console.log(`# ${inPath} -> ${forward ? 'scrambled' : 'unscrambled'} (${buf.length} bytes)`);

const runs = [];
let s = '';
for (const c of buf) {
  if (c >= 32 && c < 127) s += String.fromCharCode(c);
  else { if (s.length >= 5) runs.push(s); s = ''; }
}
if (s.length >= 5) runs.push(s);
console.log(`ascii runs>=5: ${runs.length}`);
console.log(runs.slice(0, 12));
console.log('first 48:', [...buf.subarray(0, 48)].map((b) => b.toString(16).padStart(2, '0')).join(' '));

if (outPath && !outPath.startsWith('--')) {
  writeFileSync(outPath, buf);
  console.log(`wrote ${outPath}`);
}