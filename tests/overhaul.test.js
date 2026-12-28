// Overhaul 27.12.: reine Teile von Boden, Pflanzen, Kampfkamera, Bildqualität und Umgebungsgeräuschen.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMasks, bakeNoise, CHANNEL, DIST_MAX } from '../game/js/render/ground.js';
import { squares } from '../game/js/i18n.js';
import { growAt, windAt, doodles } from '../game/js/render/flora.js';
import { createQuality, levels, HOLD } from '../game/js/render/quality.js';
import { frameOf, createBattleCam, BCAM } from '../game/js/battlecam.js';
import { createCamera, setMargin, worldToScreen, zoomAt } from '../game/js/camera.js';
import { scenery } from '../game/js/ambience.js';
import { eventSound } from '../game/js/audio.js';

const masks = (GW, GH, set) => {
  const terr = new Uint8Array(GW * GH), whp = new Float32Array(GW * GH).fill(100), out = [0, 1, 2].map(() => new Uint8Array(GW * GH * 4));
  set(terr, whp); const any = buildMasks(terr, whp, GW, GH, out, new Float32Array(GW * GH)); return { any, out, terr };
};

test('Boden: jede Geländeart hat ihren Kanal, eine einzelne Zelle bleibt sichtbar', () => {
  for (const id of Object.keys(CHANNEL).map(Number)) {
    const { any, out } = masks(9, 9, t => { t[4 * 9 + 4] = id; }), [k, ch] = CHANNEL[id];
    assert.equal(any, 1 << id);
    assert.ok(out[k][(4 * 9 + 4) * 4 + ch] > .38 * 255 + 40, `id ${id}`);
    assert.equal(out[k][ch], 0);
  }
});

test('Boden: Entfernung zum Rand wächst nach innen und ist gesättigt; Schaden der Mauer kommt an', () => {
  const { out } = masks(40, 40, t => t.fill(1));
  assert.equal(out[2][(20 * 40 + 20) * 4 + 3], 255);
  const m = masks(40, 40, (t, w) => { for (let y = 5; y < 35; y++) for (let x = 5; x < 35; x++) t[y * 40 + x] = 4; w[20 * 40 + 20] = 40; }).out[2];
  const d = x => m[(20 * 40 + x) * 4 + 3];
  assert.ok(d(5) < d(7) && d(7) < d(10)); assert.equal(d(5 + DIST_MAX + 1), 255);
  assert.ok(m[(20 * 40 + 20) * 4 + 2] > 120); assert.equal(m[(20 * 40 + 22) * 4 + 2], 0);
});

test('Boden: Rauschen ist fest und kachelt ohne Naht', () => {
  const N = 64, a = bakeNoise(N, 7); assert.deepEqual(a, bakeNoise(N, 7));
  let seam = 0, inner = 0;
  for (let y = 0; y < N; y++) { seam += Math.abs(a[y * N * 4] - a[(y * N + N - 1) * 4]); inner += Math.abs(a[(y * N + 31) * 4] - a[(y * N + 32) * 4]); }
  assert.ok(seam / N < inner / N + 12);
});

test('Pflanzen: dieselbe Karte sieht immer gleich aus, Bäume nur im Wald, nichts wächst in der Mauer', () => {
  let trees = 0;
  for (let i = 0; i < 20; i++) for (let j = 0; j < 20; j++) {
    const a = growAt(() => 3, i, j, false); assert.deepEqual(a, growAt(() => 3, i, j, false)); if (a && a.k === 'tree') trees++;
    const b = growAt(() => 0, i, j, false); assert.ok(!b || b.k !== 'tree');
    assert.equal(growAt(() => 4, i, j, false), null); assert.equal(growAt(() => 2, i, j, false), null);
  }
  assert.ok(trees > 300);
});

test('Wind: bleibt klein und springt nicht', () => {
  for (let t = 0; t < 200; t += 1 / 30) { const a = windAt(300, 200, t), b = windAt(300, 200, t + 1 / 30); assert.ok(Math.abs(a) < 1.2); assert.ok(Math.abs(a - b) < .14, `${t}`); }
});

test('Bildqualität: sinkt nur bei langsamer Grafikkarte, nie wegen des Prozessors', () => {
  assert.deepEqual(levels(2).map(l => l.res), [2, 1.5, 1, 1]); assert.equal(levels(1).length, 2);
  const run = (raw, cpu, s) => { const q = createQuality(2); for (let t = 0; t < s; t += raw / 1000) q.step(raw, cpu); return q; };
  assert.equal(run(16.7, 5, 20).level, 0); assert.equal(run(40, 38, 20).level, 0);
  assert.equal(run(40, 5, HOLD * 1.3).level, 1); assert.equal(run(40, 5, 30).current.cache, true);
  assert.equal(run(1000, 5, 30).level, 0);
});

const cam0 = () => setMargin(createCamera(1280, 720, 1600, 900), { l: 58, r: 34, t: 30, b: 34 });
const men = (n, x, y, s) => Array.from({ length: n }, (_, i) => ({ alive: true, x: x + (i % 5) * s, y: y + (i / 5 | 0) * s, z: 0 }));

test('Rand: in der ganzen Ansicht liegt das Blatt samt Rand im Bild', () => {
  const c = cam0(), a = worldToScreen(c, 0, 0), b = worldToScreen(c, 1600, 900);
  assert.ok(a.x > 0 && a.y > 0 && b.x < 1280 && b.y < 720);
});

test('Kampfkamera: fährt heran, hält alle im Bild, gibt nach eigenem Zoom ab und fährt am Ende heim', () => {
  const c = cam0(), b = createBattleCam(c), us = men(20, 700, 400, 20), fit = c.fit;
  for (let i = 0; i < 400; i++) b.frame(us, true, true, 1 / 60);
  assert.ok(c.zoom > fit * 1.5 && c.zoom <= fit * BCAM.MAX + 1e-6);
  for (const u of us) { const p = worldToScreen(c, u.x, u.y); assert.ok(p.x > 0 && p.x < 1280 && p.y > 0 && p.y < 720); }
  for (let i = 0; i < 900; i++) b.frame(us, false, true, 1 / 60);
  assert.equal(c.zoom, c.fit);
  for (let i = 0; i < 60; i++) b.frame(us, true, true, 1 / 60);
  b.release(); zoomAt(c, 100, 100, 1.5); const z = c.zoom; for (let i = 0; i < 60; i++) b.frame(us, true, true, 1 / 60);
  assert.equal(c.zoom, z); assert.equal(b.active, false);
});

test('Kampfkamera: ein einzelner Fliehender zieht das Bild nicht auf; leeres Feld ergibt null', () => {
  const us = men(40, 700, 400, 10); us.push({ alive: true, x: 5, y: 5, z: 0 });
  assert.ok(frameOf(us).w < 400); assert.equal(frameOf([]), null);
});

test('Umgebung: hört, was im Ausschnitt liegt', () => {
  const GW = 160, GH = 90, terr = new Uint8Array(GW * GH); for (let y = 0; y < GH; y++) for (let x = 0; x < 40; x++) terr[y * GW + x] = 1;
  const w = { W: 1600, H: 900, GW, GH, terr, weather: 'klar' };
  assert.ok(scenery(w, { x: 0, y: 0, zoom: 4, viewW: 1280, viewH: 720 }).water > .9);
  assert.equal(scenery(w, { x: 900, y: 0, zoom: 4, viewW: 1280, viewH: 720 }).water, 0);
});

test('Ton: Mauertreffer, Blitz, Spucke und Steine sind nicht mehr stumm', () => {
  assert.equal(eventSound({ type: 'wallHit' }), 'chip'); assert.equal(eventSound({ type: 'wallHit', broken: true }), 'crumble');
  for (const kind of ['lightning', 'spit', 'arrow']) assert.ok(eventSound({ type: 'hit', kind }));
  assert.ok(eventSound({ type: 'miss', kind: 'rock' }));
});

test('Texte: Entfernungen erscheinen in Kästchen statt in px', () => {
  assert.equal(squares('bis 150 px weit', 'de'), 'bis 6 Kästchen weit'); assert.equal(squares('ab 60 px', 'de'), 'ab 2,5 Kästchen');
  assert.equal(squares('within 25 px', 'en'), 'within 1 square'); assert.equal(squares('30 % mehr', 'de'), '30 % mehr');
});

test('Kritzeleien: je Karte fest, jede Zeichnung höchstens einmal, innerhalb des Blatts', () => {
  for (let s = 0; s < 40; s++) {
    const a = doodles(1600, 900, s); assert.deepEqual(a, doodles(1600, 900, s));
    assert.equal(new Set(a.map(d => d.v)).size, a.length); assert.ok(a.every(d => d.x > 40 && d.x < 1560 && d.y > 60 && d.y <= 900));
  }
});
