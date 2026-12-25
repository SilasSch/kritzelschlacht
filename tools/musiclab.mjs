// Hörprobe der Musik ohne Browser: node tools/musiclab.mjs <plan|fight> <kategorie> <sekunden> <aus.wav>
// Mischt dieselben Noten und Wellenformen wie game/js/music.js (ohne Echo) und nennt Spitze und mittleren Pegel.
import { writeFileSync } from 'node:fs';
import { SONGS, barEvents, barSeconds } from '../game/js/music/score.js';
import { SR, renderTone, toneKey } from '../game/js/music/tones.js';

const [song = 'plan', cat = 'armee', secs = '30', file] = process.argv.slice(2);
const n = Math.round(+secs * SR), L = new Float32Array(n), R = new Float32Array(n), cache = new Map();
let ms = 0;
for (let t = 0, si = 0, bar = 0; t < +secs; t += barSeconds(song)) {
  for (const e of barEvents(song, si, bar, cat)) {
    const k = toneKey(e.inst, e.midi, e.dur);
    if (!cache.has(k)) { const a = performance.now(); cache.set(k, renderTone(e.inst, e.midi, e.dur)); ms = Math.max(ms, performance.now() - a); }
    const b = cache.get(k), o = Math.round((t + e.t) * SR), l = Math.cos((e.pan + 1) * Math.PI / 4), r = Math.sin((e.pan + 1) * Math.PI / 4);
    for (let i = 0; i < b.length && o + i < n; i++) { L[o + i] += b[i] * e.g * l * 1.2; R[o + i] += b[i] * e.g * r * 1.2; }
  }
  if (++bar >= SONGS[song].sections[si].chords.length) { bar = 0; si = (si + 1) % SONGS[song].sections.length; }
}
let pk = 0, sq = 0;
for (let i = 0; i < n; i++) { pk = Math.max(pk, Math.abs(L[i]), Math.abs(R[i])); sq += (L[i] ** 2 + R[i] ** 2) / 2; }
console.log(`${song}/${cat}: Spitze ${pk.toFixed(2)}, mittel ${(10 * Math.log10(sq / n)).toFixed(1)} dB, ${cache.size} Töne, längste Berechnung ${ms.toFixed(1)} ms`);
if (file) {
  const b = Buffer.alloc(44 + n * 4);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 4, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22);
  b.writeUInt32LE(SR, 24); b.writeUInt32LE(SR * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) for (const [c, a] of [[0, L], [1, R]]) b.writeInt16LE(Math.max(-1, Math.min(1, a[i])) * 32767 | 0, 44 + i * 4 + c * 2);
  writeFileSync(file, b);
}
