// probe_save.mjs <file> — quick format reconnaissance
import { readFileSync } from 'node:fs';
const f = process.argv[2];
const buf = readFileSync(f);
console.log(`# ${f} size=${buf.length}`);

const hist = new Array(256).fill(0);
for (const b of buf) hist[b]++;
let ent = 0;
for (const n of hist) if (n) { const p = n / buf.length; ent -= p * Math.log2(p); }
console.log(`entropy=${ent.toFixed(3)} bits/byte  distinct=${hist.filter(Boolean).length}`);

const asciiRuns = (b) => {
  const out = [];
  let s = '';
  for (const c of b) {
    if (c >= 32 && c < 127) s += String.fromCharCode(c);
    else { if (s.length >= 5) out.push(s); s = ''; }
  }
  if (s.length >= 5) out.push(s);
  return out;
};
const runs = asciiRuns(buf);
console.log(`ascii runs>=5: ${runs.length}`, runs.slice(0, 15));

// single-byte XOR search for a marker
const markers = ['item_', 'Demerest', 'haircolor', 'barbarian', 'cookedfrog'];
for (const m of markers) {
  const hits = [];
  for (let k = 0; k < 256; k++) {
    let i = 0;
    while (i + m.length <= buf.length) {
      let ok = true;
      for (let j = 0; j < m.length; j++) if ((buf[i + j] ^ k) !== m.charCodeAt(j)) { ok = false; break; }
      if (ok) { hits.push(`key=${k.toString(16).padStart(2, '0')} off=0x${i.toString(16)}`); if (hits.length >= 4) break; }
      i++;
    }
    if (hits.length >= 4) break;
  }
  console.log(`  marker ${m}: ${hits.length ? hits.join(' ') : 'none'}`);
}

// repeated-keystream check: XOR with self at candidate periods
function periodScore(p) {
  let same = 0, n = 0;
  for (let i = p; i < buf.length; i += 1) { if (buf[i] === buf[i - p]) same++; n++; }
  return same / n;
}
const scores = [];
for (const p of [1,2,4,8,16,20,32]) scores.push(`${p}:${(periodScore(p) * 100).toFixed(1)}%`);
console.log('  equal-byte rate at period:', scores.join(' '));

console.log('  first 32 bytes:', [...buf.subarray(0, 32)].map(b => b.toString(16).padStart(2, '0')).join(' '));
console.log('  last 32 bytes :', [...buf.subarray(-32)].map(b => b.toString(16).padStart(2, '0')).join(' '));