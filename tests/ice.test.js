// Eis und Winterkarte (25.12.): auf Eis rutschen Bodentruppen (physics.ICE), Stöße tragen weiter, Feuer und Explosionen
// brechen es zu Wasser auf (wildfire.breakIce); neue Karte 'winter' (rules.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, spawn, cellIndex, RV_GX } from '../game/js/world.js';
import { tRect, step, buildMission } from '../game/js/sim.js';
import { integrate, collideWalls, applyImpulse, makeCorpse, stepCorpses } from '../game/js/physics.js';
import { blast, ICE_BREAK } from '../game/js/combat.js';
import { igniteArea } from '../game/js/wildfire.js';
import { TERRAIN } from '../game/js/data.js';
import { MAP_IDS, MAPS, mapsAt, applyMap } from '../game/js/rules.js';
import { hillCfg } from '../game/js/hill.js';
import { weeklyLevel } from '../game/js/weekly.js';

const DT = 1 / 60, ICE = TERRAIN.eis.id;
const mk = ice => { const w = createWorld(1600, 900, 1); if (ice) tRect(w, 'eis', 0, 0, 1, 1); return w; };
const walk = (w, u, mx, s) => { u.mx = mx; u.my = 0; for (let i = 0; i < s * 60; i++) { integrate(w, DT); collideWalls(w, u, DT); } };

test('Eis: id 10, malbar, volles Tempo, keine Gefahr', () => {
  assert.equal(ICE, 10); assert.notEqual(TERRAIN.eis.paint, false); assert.ok(!TERRAIN.eis.haz);
});

test('Bremsweg: auf Eis rutscht der Krieger weiter, auf Papier steht er sofort', () => {
  const dist = ice => { const w = mk(ice), u = spawn(w, 'krieger', 400, 450, 'blau'); walk(w, u, 60, 3); const x = u.x; walk(w, u, 0, 3); return u.x - x; };
  assert.ok(Math.abs(dist(false)) < 1e-6);
  const d = dist(true); assert.ok(d > 24 && d < 34, `Bremsweg ${d.toFixed(1)} px`);
});

test('Wenden: wer umkehrt, rutscht erst noch in die alte Richtung; Endtempo wie auf Papier', () => {
  const w = mk(true), u = spawn(w, 'krieger', 400, 450, 'blau');
  walk(w, u, 60, 4); assert.ok(Math.abs(u.rv[RV_GX] - 60) < 1);
  const x = u.x; walk(w, u, -60, .2); assert.ok(u.x > x, 'rutscht weiter');
  walk(w, u, -60, 2); assert.ok(u.x < x, 'kehrt um');
});

test('Anlauf auf Papier nimmt der Läufer mit aufs Eis; am Ufer greift der Boden wieder', () => {
  const w = mk(false); tRect(w, 'eis', .3, 0, .4, 1);
  const u = spawn(w, 'krieger', 470, 450, 'blau'); walk(w, u, 60, .5);
  assert.equal(w.terr[cellIndex(w, u.x, u.y)], ICE); assert.ok(Math.abs(u.rv[RV_GX] - 60) < 1e-6);
});

test('Stöße schleudern auf Eis gut doppelt so weit; Flieger merken nichts', () => {
  const push = (ice, type) => { const w = mk(ice), u = spawn(w, type, 400, 450, 'blau'); applyImpulse(u, 200 * u.T.mass, 0); walk(w, u, 0, 4); return u.x - 400; };
  const k = push(true, 'krieger') / push(false, 'krieger'); assert.ok(k > 2 && k < 3.2, `Faktor ${k.toFixed(2)}`);
  assert.equal(push(true, 'heli'), push(false, 'heli'));
});

test('Mauer am Eis stoppt das Rutschen, Lava am Eis verschluckt niemanden, der nur rutscht', () => {
  for (const key of ['mauer', 'lava']) {
    const w = mk(true); tRect(w, key, .5, 0, .55, 1);
    const u = spawn(w, 'krieger', 700, 450, 'blau'); walk(w, u, 60, 1.2); walk(w, u, 0, 3);
    assert.ok(u.x < 800, `${key}: ${u.x.toFixed(1)}`); assert.ok(u.alive);
    if (key === 'mauer') assert.ok(Math.abs(u.rv[RV_GX]) < 1);
  }
});

test('Leichen rutschen auf Eis weiter und bleiben irgendwann liegen', () => {
  const far = ice => { const w = mk(ice); w.corpses.push(makeCorpse('body', null, 'krieger', 'blau', 1, 400, 450, 0, 150, 0, 0, 0, 0)); for (let i = 0; i < 600; i++) stepCorpses(w, DT); assert.equal(w.corpses[0].state, 'rest'); return w.corpses[0].x - 400; };
  assert.ok(far(true) > far(false) * 2);
});

test('Feuer und große Explosionen brechen Eis zu Wasser, kleine Treffer nicht', () => {
  const n = w => w.terr.reduce((a, t) => a + (t === 1), 0);
  const w = mk(true), v0 = w.terrainVersion;
  blast(w, 800, 450, 50, 10, null, null, 'blast', 1);
  assert.equal(w.terr[cellIndex(w, 800, 450)], 1); assert.equal(w.terr[cellIndex(w, 800 + 50 * ICE_BREAK + 12, 450)], ICE);
  assert.ok(w.terrainVersion > v0); assert.ok(w.events.some(e => e.type === 'terrain')); assert.ok(w.events.find(e => e.type === 'blast').water);
  const w2 = mk(true); igniteArea(w2, 800, 450); assert.ok(n(w2) > 5);
  const w3 = mk(true); blast(w3, 800, 450, 20, 10, null, null, 'blast', 1); assert.equal(n(w3), 0);
});

test('Winterkarte: Eis und Wald, Schnee nur auf dieser Karte, Kampf läuft durch', () => {
  const w = createWorld(1600, 900, 3); applyMap(w, 'winter');
  assert.equal(w.winter, true); assert.ok(w.terr.includes(ICE) && w.terr.includes(TERRAIN.wald.id));
  w.teamMode = true;
  for (let i = 0; i < 12; i++) { spawn(w, 'krieger', 500, 300 + i * 25, 'blau'); spawn(w, 'reiter', 1100, 300 + i * 25, 'rot'); }
  for (let i = 0; i < 60 * 60 && new Set(w.units.filter(u => u.alive).map(u => u.team)).size > 1; i++) { step(w, DT); w.events.length = 0; }
  assert.equal(new Set(w.units.filter(u => u.alive).map(u => u.team)).size, 1, 'jemand gewinnt');
  applyMap(w, 'feld'); assert.equal(w.winter, false);
  applyMap(w, 'winter'); buildMission(w, 0); assert.equal(w.winter, false);
});

test('Neue Karte verschiebt keine laufende Auswahl: Hügel und Woche losen sie erst ab since', () => {
  const old = MAPS.length - 1;
  assert.equal(mapsAt('2026-12-25').length, old); assert.equal(mapsAt('2026-W53').length, old);
  assert.equal(mapsAt('2027-01-04').length, MAPS.length); assert.equal(mapsAt('2027-W01').length, MAPS.length);
  assert.equal(MAP_IDS.indexOf('winter'), old, 'hinten angehängt');
  for (let d = 10; d <= 31; d++) assert.notEqual(hillCfg(`2026-12-${d}`).map, 'winter');
  for (let k = 48; k <= 53; k++) assert.notEqual(weeklyLevel(`2026-W${k}`).weekly.map, 'winter');
});
