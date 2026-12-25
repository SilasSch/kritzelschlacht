// Musik ohne WebAudio: Noten (music/score.js), Wellenformen (music/tones.js), Stimmungswahl und Speicher
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SONGS, BANDS, CHORDS, parseBar, barEvents, barSeconds, midi } from '../game/js/music/score.js';
import { SR, renderTone, INSTRUMENTS, isDrum, hz } from '../game/js/music/tones.js';
import { moodOf, mainCat, createMusic } from '../game/js/music.js';
import { UNITS } from '../game/js/data.js';
import { parseSave, serializeSave } from '../game/js/save.js';

test('jeder Takt hat 8 Achtel und jeder Abschnitt gleich viele Takte wie Akkorde', () => {
  for (const S of Object.values(SONGS)) for (const s of S.sections) {
    assert.equal(s.tune.length, s.chords.length);
    for (const b of s.tune) assert.equal(parseBar(b).len, 8, b);
    for (const c of s.chords.join(' ').split(' ')) assert.ok(CHORDS[c], c);
  }
});

test('Melodie passt zum Akkord: lange Töne auf der Eins sind Akkordtöne oder Farbtöne (6, 7, 9), nie ein Halbton daneben', () => {
  for (const S of Object.values(SONGS)) for (const s of S.sections) s.tune.forEach((b, i) => {
    const first = parseBar(b).notes[0];
    if (!first || first.t) return;
    const c = CHORDS[s.chords[i].split(' ')[0]], pcs = [c.root, ...c.uke].map(n => midi(n) % 12);
    if (first.len >= 2) for (const p of pcs) assert.ok(![1, 11].includes((first.midi - p + 120) % 12), `${b} über ${s.chords[i]}`);
  });
});

test('Trommeln haben 16 Schritte; jede Einheiten-Kategorie hat eine eigene Band', () => {
  for (const D of [SONGS.plan.drums, ...Object.values(BANDS).map(b => b.drums)]) for (const [k, p] of Object.entries(D)) { assert.ok(isDrum(k), k); assert.match(p, /^\d{16}$/); }
  for (const T of Object.values(UNITS)) assert.ok(BANDS[T.cat], T.cat);
});

test('barEvents: sortiert, im Takt, nur bekannte Instrumente', () => {
  for (const song of Object.keys(SONGS)) for (const cat of Object.keys(BANDS)) SONGS[song].sections.forEach((s, si) => s.chords.forEach((_, b) => {
    const ev = barEvents(song, si, b, cat);
    assert.ok(ev.length);
    ev.forEach((e, i) => {
      assert.ok(INSTRUMENTS.includes(e.inst) && e.g > 0 && e.t >= 0 && e.t < barSeconds(song) + .001);
      if (i) assert.ok(e.t >= ev[i - 1].t);
    });
  }));
});

// Grundfrequenz über den besten Versatz der Autokorrelation (mit Zwischenwert)
function pitch(a, f) {
  const i0 = SR * .05 | 0, n = SR * .12 | 0, ac = L => { let s = 0; for (let i = i0; i < i0 + n; i++) s += a[i] * a[i + L]; return s; };
  const P = SR / f; let best = 0, bv = -Infinity;
  for (let L = Math.floor(P * .9); L <= Math.ceil(P * 1.1); L++) { const v = ac(L); if (v > bv) { bv = v; best = L; } }
  const l = ac(best - 1), r = ac(best + 1);
  return SR / (best + (l - r) / (2 * (l - 2 * bv + r)));
}
test('Töne: Spitze 1, endlich, und die Saiten sind gestimmt (höchstens 15 Cent daneben)', () => {
  for (const k of INSTRUMENTS) {
    const a = renderTone(k, 72, .4); let pk = 0;
    for (const x of a) { assert.ok(Number.isFinite(x)); pk = Math.max(pk, Math.abs(x)); }
    assert.ok(pk > .5 && pk <= 1.0001, k + ' ' + pk);
  }
  for (const [k, m] of [['uke', 60], ['uke', 67], ['uke', 71], ['uke', 79], ['gtr', 59], ['gtr', 64], ['gtr', 71]]) {
    const c = 1200 * Math.log2(pitch(renderTone(k, m, .5), hz(m)) / hz(m));
    assert.ok(Math.abs(c) < 15, `${k} ${m}: ${c.toFixed(1)} Cent`);
  }
});

test('Stimmung: Planung ruhig, Kampf laut, Ergebnis und Wiederholung still, Sandkasten nach Treffern', () => {
  const g = o => ({ mission: null, battle: null, ...o });
  assert.equal(moodOf(g({ mission: { phase: 'plan' } })), 'plan');
  assert.equal(moodOf(g({ mission: { phase: 'battle' } })), 'fight');
  assert.equal(moodOf(g({ mission: { phase: 'done', endT: 1 } })), null);
  assert.equal(moodOf(g({ mission: { phase: 'done', endT: -1 } })), 'plan');
  assert.equal(moodOf(g({ battle: { phase: 'fight' } })), 'fight');
  assert.equal(moodOf(g({ battle: { phase: 'fight' }, replayState: {} })), null);
  assert.equal(moodOf(g({}), true), 'fight');
  assert.equal(moodOf(g({}), false), 'plan');
  assert.equal(moodOf(g({ editor: {} }), true), 'plan');
});

test('mainCat: die teuerste Kategorie auf dem Feld, Tote zählen nicht', () => {
  const u = (type, alive = true) => ({ type, alive });
  assert.equal(mainCat([]), 'armee');
  assert.equal(mainCat([u('krieger'), u('krieger'), u('rex')]), 'urzeit');
  assert.equal(mainCat([u('krieger'), u('rex', false)]), 'armee');
});

test('Musik läuft ohne WebAudio still mit; Lautstärke wird gespeichert', () => {
  const m = createMusic();
  m.update({ mission: null, battle: null, world: { units: [] } }, 0); m.onEvents([{ type: 'hit' }], 0); m.setVolume(3);
  assert.equal(m.volume, 1);
  assert.equal(parseSave(serializeSave({ stars: {}, muted: false, music: 0 })).music, 0);
  assert.equal(parseSave(serializeSave({ stars: {}, muted: false })).music, undefined);
});
