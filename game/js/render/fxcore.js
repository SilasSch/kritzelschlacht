// Reine Effekt-Logik (Task 12): Ereignisse → Partikel und Decals, Partikel altern lassen, Aussehen je
// Partikel, Bildschirmwackeln. Kein DOM, kein PIXI; fx.js zeichnet die Partikel (QuadBatches, quads.js) und
// malt die Decals, die es über hooks.decal / hooks.crater bekommt.
//
// Spez. #14 "Effekte mit Maß": Glühen (additiv) nur bei Feuer, Explosionen, Mündungsblitzen und dem kurzen
// Bodenlicht (GLOW_KINDS); alles andere normal gemischt. Auf dem weißen Feld bleibt additives Licht
// unsichtbar (Weiß bleibt Weiß); sichtbar sind die normal gemischten Kerne, Rauch, Staub und Krater.
// Deckel: höchstens FX_CAP lebende Partikel; je consume() höchstens FRAME_LIMITS Ereignisse je Art mit
// Partikeln bzw. Decals (500 land-Ereignisse in einem Bild kosten so nur 24 Staubwolken).
import { UNITS, TERRAIN, TEAMS } from '../data.js';
import { HELI_CRASH_R, DRAGON_CRASH_R, MUZZLE_Z } from '../combat.js';
import { shade } from './rig.js';
import { projScreen, BOSS, BOSS_VIS, CHANNEL_LIFT } from './pose.js';
import { METEOR, WIND } from '../spells.js';
import { cellIndex, RV_GX, RV_GY } from '../world.js';
import { SYN_COL } from '../synergy.js';

export const FX_CAP = 3000;
export const JET_FX = { TRAIL: 60, TRAIL_LIFE: 1.1, BURN: 70, CONE: 10, FLARES: 8 };   // Jet-Rework 25.11.: Raten je s, Anzahlen
export const STINK_COL = 0xa8c24a, STINK_CLOUD = 0xc4d36a;
export const STEPS = { MASS: 6, GAP: 1.4, R: .2, COL: '#6b5a48', A: .1 };
export const FRAME_LIMITS = { blast: 32, crash: 8, land: 24, splash: 24, death: 64, shot: 96, decal: 48, misc: 160, jet: 24, ignite: 48, ability: 24, spell: 24, impact: 64, leaf: 40 };

/* ---------- Wackeln ---------- */
// Explosion: max(shake, min(12, R/6)). Abklingen je Sekunde wie früher ×0.85 je Bild bei 60 fps.
export const SHAKE_MAX = 12;
export const SHAKE_DECAY = -Math.log(.85) * 60;
export const blastShake = R => Math.min(SHAKE_MAX, (R > 0 ? R : 0) / 6);
export function decayShake(s, dt) {
  const v = s * Math.exp(-SHAKE_DECAY * (dt > 0 ? dt : 0));
  return v < .05 ? 0 : v;
}

/* ---------- Rauch, Staub, Bodenlicht ---------- */
// Rauch: grau, normal gemischt, steigt mit rise px/s, Wind wind px/s nach rechts, wächst auf grow, life s.
export const SMOKE = { life: 2.5, rise: 20, wind: 12, grow: 2.5, alpha: .3 };
export const DUST = { life: .8, rise: 8, wind: 6, grow: 2, alpha: .45 };
export const CRASH_SMOKE_MUL = 2;   // Absturz: Rauch doppelt so lang
// Wolke zur Zeit age: Größe wächst (schnell, dann langsamer) von 1 auf grow; Deckkraft blendet kurz ein
// und läuft bis zum Ende auf 0 aus.
export function puffLook(age, life, grow, alpha, out) {
  const q = age <= 0 ? 0 : age >= life ? 1 : age / life;
  out.scale = 1 + (grow - 1) * (1 - (1 - q) * (1 - q));
  out.alpha = alpha * Math.min(1, q / .08) * (1 - q);
  return out;
}
// Bodenlicht einer Explosion: additiver Radialverlauf, Radius 3·R, Deckkraft 0.5 → 0 in 0.25 s
export const LIGHT_T = .25, LIGHT_ALPHA = .5, LIGHT_RMUL = 3, LIGHT_LIVE_MAX = 12;
export const groundLight = age => (age >= LIGHT_T ? 0 : LIGHT_ALPHA * (1 - (age > 0 ? age : 0) / LIGHT_T));
// Warmes Licht (normal gemischt), damit Explosionen den Boden auch auf dem weißen Feld kurz beleuchten:
// Scheibe #ffb347 mit Verlauf zum Rand, Radius 3·R, Deckkraft 0.35 → 0 in LIGHT_T (danach bleibt Weiß weiß).
// Mündungsblitz und Feuer: kleiner warmer Halo, 2.5× so groß, Deckkraft HALO_ALPHA, so kurz wie das Partikel.
export const WARM_TINT = 0xffb347, WARM_ALPHA = .35, HALO_ALPHA = .25, HALO_RMUL = 2.5;
export const groundWarm = age => (age >= LIGHT_T ? 0 : WARM_ALPHA * (1 - (age > 0 ? age : 0) / LIGHT_T));

// Staub nach einer Landung: Anzahl und Größe nach Aufprallgeschwindigkeit (px/s), sanfte Landungen ohne
export const DUST_MIN_IMPACT = 60;
export function landDust(impact, out = {}) {
  if (!(impact >= DUST_MIN_IMPACT)) { out.n = 0; out.r = 0; return out; }
  out.n = Math.min(6, 1 + Math.floor((impact - DUST_MIN_IMPACT) / 80));
  out.r = Math.min(9, 2.5 + impact / 80);
  return out;
}
/* ---------- Drachenfeuer (Spez. #21) ---------- */
// Flammenstrahl je Atemstoß (alle 0,2 s je Drache): JET_N Flammen ('jet', additiv glühend mit warmem Halo)
// von der Mündung zum Ziel, gestreut im Kegel ±JET_SPREAD, Dämpfung JET_DRAG; sie wachsen, werden von
// weißgelb zu rot und enden grob am Ziel. Dazu Funken ('spark', fallen), Hitzeflimmern ('haze', zart,
// normal gemischt), etwas Rauch am Ende und ein kurzes Bodenlicht am Ziel.
export const JET_N = 20, JET_SPARKS = 5, JET_HAZE = 2, JET_SPREAD = .42, JET_DRAG = 2.4;
// Brennende Einheiten (u.burnT > 0): je Bild höchstens BURN_FX_UNITS Einheiten (reihum), Flammen
// ('flame') mit FLAME_RATE + FLAME_RATE_R · r je s auf dem Körper und ein Rauchfaden ('wisp', WISP_RATE je s).
export const BURN_FX_UNITS = 160, FLAME_RATE = 4, FLAME_RATE_R = .3, WISP_RATE = 3.5;
export const WISP = { life: 1.2, rise: 26, wind: 10, grow: 2.2, alpha: .28 };
/* ---------- Boss-Effekte (Task 12c, Spez. #23) ---------- */
// Je Bild höchstens BOSS_FX_UNITS Bosse (reihum): Panzer stoßen beim Anfahren EXHAUST_T s lang Abgas am
// Heck aus (EXHAUST_RATE je s), Hubschrauber unter WASH_Z Flughöhe werfen Rotorwind-Staub am Boden unter
// sich (WASH_RATE je s, ringförmig nach außen), Drachen gelegentliche Flügelböen (GUST_RATE je s). Zart:
// Staub 'wash' höchstens WASH.alpha, Abgas 'exhaust' grau und kurz.
export const BOSS_FX_UNITS = 24, EXHAUST_T = .5, EXHAUST_RATE = 14, WASH_RATE = 7, WASH_Z = 60, GUST_RATE = 2.5;
export const EXHAUST_BURST = 2;
export const WASH = { life: .9, grow: 2.2, alpha: .22 };
export const EXHAUST = { life: .9, grow: 2.6, alpha: .34 };

/* ---------- Bug-MG des Panzers (Nachtrag 7, #49) ----------
   Mündungsfeuer: Blitz (flash, Radius flash) und drei kurze helle Striche (mgflash, Länge len px) in Schussrichtung, life s;
   Hülse (casing): kleiner Messingstrich, nach hinten (caseV px/s) und oben (caseUp px/s) ausgeworfen, dreht sich und fällt. */
export const MG_FX = { life: .06, flash: 4.5, len: 9, back: 10, caseLife: .5, caseR: 1.9, caseCol: 0xe0b04a, caseV: [25, 50], caseUp: [70, 110] };

/* ---------- Schüsse (Overhaul 18.11.) ----------
   Mündungsfeuer je Waffe (shot-Ereignis; Schlüssel 'Schütze:Art', sonst die Art): Blitz (flash, Radius px), Stern aus
   drei Strahlen (ray: Länge px des mittleren, life s), Rauchwölkchen (smoke), Hülse (casing), Druckring an der Mündung
   (ring px), Rückstrahl nach hinten (back: Wölkchen hinter dem Rohr, Panzerfaust), Rauch nach oben (up, Mörser),
   Leuchtspur von der Mündung bis zum Zielpunkt (tracer: [Breite, Farbe], kurz stehend, Scharfschütze), Funken (sparks)
   bzw. Zauberfunken in Farbe col (Hexe, Feuerball), Tröpfchen (drops, Lama). Budget-Art shot. */
export const GUN_FX = {
  'soldat:bullet': { flash: 4.2, ray: 10, life: .08, smoke: 1, casing: true },
  'mg:bullet': { flash: 3.8, ray: 9, life: .06, casing: true },
  'sniper:bullet': { flash: 6, ray: 16, life: .09, smoke: 2, casing: true, ring: 9, tracer: [2.6, 0xffc23d] },
  'heli:bullet': { flash: 4.4, ray: 10, life: .05, casing: true },
  'jet:bullet': { flash: 4.2, ray: 12, life: .05 },
  bullet: { flash: 4, ray: 9, life: .06, smoke: 1 },
  shell: { flash: 9, ray: 18, life: .1, smoke: 4, ring: 15 },
  rocket: { flash: 5, ray: 8, life: .08, smoke: 1, back: 3 },
  'heli:rocket': { flash: 4.5, ray: 8, life: .07, smoke: 2 },
  mortar: { flash: 6, ray: 9, life: .09, smoke: 3, up: true, ring: 10 },
  fire: { flash: 4.5, sparks: 5, col: 0xff8a3d },
  hex: { flash: 3.5, sparks: 5, col: 0x7be06a },
  spit: { drops: 3 },
};
// Leuchtspur der Kugeln im Flug (renderer.drawProjectiles) je Schütze: [Länge px, Breite px, Farbe]; Mitte hell, Ende blass
export const TRACER = {
  soldat: [13, 1.8, 0xffb52e], mg: [11, 1.6, 0xffa22a], sniper: [30, 2.4, 0xffd84d], heli: [13, 2, 0xff9a2a],
  jet: [16, 2, 0xff8a3d], panzer: [10, 1.6, 0xffa22a], _: [12, 1.8, 0xffb52e],
};
// Einschläge: Kugel im Körper (Blitz, Funken entgegen der Flugrichtung; Scharfschütze größer mit Ring), Kugel im Boden
// (Staubwölkchen und Erdkrumen) bzw. in der Mauer (Steinsplitter und Funke). Budget-Art impact.
export const IMPACT_FX = { flash: 2.6, sparks: 2, bigFlash: 4.5, bigSparks: 5, bigRing: 9, dirt: 2, dirtCol: 0xb8a98a, chipCol: 0x8d929c };
// Explosionen: dunkler Druckring (wave, Radius RING · R) und Erdbrocken (CLODS) zusätzlich zu Kern, Glut und Rauch
export const BLAST_FX = { RING: 1.15, RING_T: .32, CLODS: 5, CLOD_COL: 0x6b5a48 };

/* ---------- Wasser (Nachtrag 7, #48) ----------
   Waten: Bodentruppen im Wasser werfen alle WADE_T s (nach id versetzt, ohne Zustand je Einheit) einen flachen Ring
   ('wade', wächst von WADE_R0 auf WADE_R1 · r), in Bewegung alle BOW_T s eine kleine Bugwelle ('bow': zwei kurze
   Striche schräg nach hinten an der Front). Höchstens WADE_MAX Teile je Bild; ohne Wasser auf der Karte gar keine Prüfung.
   Fontäne: Explosion oder Felsbrocken im Wasser (blast/creature mit water) statt Staub, Rauch und Krater: Wassersäule
   aus Tropfen, weiße Gischt und zwei flache Ringe. */
export const WADE = { T: .6, BOW_T: .22, BOW_L: 8, MAX: 80, R0: .9, R1: 2.2, LIFE: .9, ALPHA: .55, BOW_V: 8, COL: 0xf2fbff };
export const FOUNTAIN = { drops: 22, column: 5, spray: 3, col: 0x3f9ad8, foam: 0xf2fbff };
const WATER_ID = 1, ICE_ID = TERRAIN.eis.id;
// Schlitterspuren auf Eis: wer dort schneller als V px/s gleitet, als er will, zieht alle T s zwei kurze Kratzer (Partikel 'bow')
export const SKID = { T: .09, V: 16, L: 7, LIFE: .7, MAX: 60, COL: 0x7fb4d4 };

// Glut je Explosion: 14 bis 22, mit dem Radius mehr
export const emberCount = R => 14 + Math.min(8, Math.round((R > 0 ? R : 0) / 10));

/* ---------- Detailstufe (Task 13) ----------
   Stufe 0: alles. Stufe 1 (langsame Bilder): Rauch aus (alle Wolken-Arten LOD_OFF, große halbtransparente
   Sprites mit viel Überzeichnung) und von allen übrigen Partikeln nur jedes zweite (×0,5 je Ereignis und je
   Bild bei Brand und Bossen), außer den einzelnen Zeichen LOD_KEEP (Bodenlicht, Kern, Seelchen, Pfeil).
   Wann gesenkt wird, entscheidet der Regler createLodGovernor aus der Arbeitszeit je Bild. */
export const LOD_MAX = 1;
export const LOD_OFF = new Set(['smoke', 'dust', 'wisp', 'exhaust', 'wash']);
// Zauber (spells.js): Blitzbögen, Kanalstrahlen, Kugel, Meteor und Zielkreis werden nie ausgedünnt (sonst Lücken im
// Bogen bzw. Flackern der je Bild neu gesetzten Teile)
export const LOD_KEEP = new Set(['light', 'core', 'soul', 'arrow', 'pilum', 'wave', 'bang', 'bolt', 'boltc', 'beam', 'beamc', 'orb', 'meteor', 'mrock', 'mring', 'mark', 'mtrail']);
// Regler: update(workMs, frameMs). Gewertet wird die gemessene Arbeitszeit je Bild (Simulation, Effekte,
// Zeichnen; ms), nicht der Bildabstand: ein auf 30 Hz begrenzter Browser hat 33 ms Abstand, aber wenig Arbeit.
// Gleitendes Mittel der Arbeitszeit (Gewicht LOD_EMA); länger als LOD_SLOW_T s (Echtzeit aus frameMs) über
// LOD_SLOW_MS (ein 60-Hz-Bild) → eine Stufe tiefer; LOD_RECOVER_T s unter LOD_OK_MS → eine Stufe zurück.
// Jedes weitere Senken verdoppelt die Wartezeit bis zur Rückkehr (bis LOD_RECOVER_MAX), damit die Stufe
// nicht im Sekundentakt springt. Bilder mit Abstand über LOD_IGNORE_MS (Tab im Hintergrund, Haltepunkt)
// zählen nicht. Ohne frameMs gilt frameMs = workMs.
export const LOD_SLOW_MS = 16, LOD_SLOW_T = .3, LOD_OK_MS = 12, LOD_RECOVER_T = 3, LOD_RECOVER_MAX = 24;
export const LOD_EMA = .1, LOD_IGNORE_MS = 250;
// Decal-Generationen: zwei Leinwände, alle gen s tauscht die alte (gelöscht) mit der aktuellen. Die alte blendet
// linear über gen s aus; ein Fleck lebt so gen bis 2·gen s. Rein: tick gibt true, wenn getauscht werden muss.
// at(simT): tick mit der Spielzeit (world.time) seit dem letzten Aufruf statt der Bildzeit, damit Krater in der
// Pause nicht verblassen (wie die Gefallenen, physics.stepCorpses). Höchstens AGER_MAX_DT s je Aufruf; läuft die
// Zeit zurück (neue Welt) oder ist es der erste Aufruf (auch nach reset), zählt der Aufruf 0 s.
export const AGER_MAX_DT = 1;
export function createDecalAger(gen = 30) {
  let since = 0, swapped = false, last = -1;
  const ager = {
    tick(dt) {
      since += dt;
      if (since < gen) return false;
      since = 0; swapped = true;
      return true;
    },
    at(simT) {
      const dt = last < 0 || simT < last ? 0 : Math.min(AGER_MAX_DT, simT - last);
      last = simT;
      return ager.tick(dt);
    },
    oldAlpha: () => (swapped ? 1 - since / gen : 0),
    reset() { since = 0; swapped = false; last = -1; },
  };
  return ager;
}

export function createLodGovernor() {
  const g = {
    level: 0, ema: 0, slowT: 0, okT: 0, hold: LOD_RECOVER_T, drops: 0,
    // ein Bild werten (Arbeitszeit und Bildabstand in ms); liefert die (neue) Stufe
    update(ms, frameMs = ms) {
      if (!(ms > 0) || !(frameMs > 0) || frameMs > LOD_IGNORE_MS) return g.level;
      g.ema = g.ema > 0 ? g.ema + (ms - g.ema) * LOD_EMA : ms;
      const dt = frameMs / 1000;
      if (g.ema > LOD_SLOW_MS) { g.slowT += dt; g.okT = 0; }
      else { g.slowT = 0; g.okT = g.ema < LOD_OK_MS ? g.okT + dt : 0; }
      if (g.level < LOD_MAX && g.slowT >= LOD_SLOW_T) {
        g.level++; g.slowT = 0; g.okT = 0;
        if (g.drops++ > 0) g.hold = Math.min(LOD_RECOVER_MAX, g.hold * 2);
      } else if (g.level > 0 && g.okT >= g.hold) { g.level--; g.okT = 0; }
      return g.level;
    },
  };
  return g;
}

/* ---------- Partikelspeicher ---------- */
// Lebende Partikel in live (Zeichenreihenfolge = Entstehung), tote zurück in den Vorrat: keine Allokation
// im laufenden Spiel. Über cap wird nicht mehr erzeugt (dropped zählt). Bewegung je dt: Dämpfung
// exp(−drag·dt), Beschleunigung ay (Tropfen fallen), Drehung vrot. step(dt, hold): mit hold altern Partikel mit p.hold
// nicht (je Bild neu gesetzte Teile der Zauber bleiben in der Pause stehen, solange die Welt steht).
export function createParticles(cap = FX_CAP) {
  const live = [], free = [];
  let dropped = 0;
  return {
    live, cap,
    get count() { return live.length; },
    get dropped() { return dropped; },
    spawn(k, x, y, life) {
      if (live.length >= cap) { dropped++; return null; }
      const p = free.pop() || {};
      p.k = k; p.x = x; p.y = y; p.x0 = x; p.y0 = y; p.vx = 0; p.vy = 0; p.ay = 0; p.drag = 0;
      p.age = 0; p.life = life; p.r = 1; p.col = 0xffffff; p.rot = 0; p.vrot = 0; p.sy = 1; p.a0 = 1; p.hold = false;
      live.push(p);
      return p;
    },
    step(dt, hold = false) {
      let n = 0;
      for (let i = 0; i < live.length; i++) {
        const p = live[i];
        if (hold && p.hold) { live[n++] = p; continue; }
        p.age += dt;
        if (p.age >= p.life) { free.push(p); continue; }
        if (p.drag) { const f = Math.exp(-p.drag * dt); p.vx *= f; p.vy *= f; }
        if (p.ay) p.vy += p.ay * dt;
        p.x += p.vx * dt; p.y += p.vy * dt;
        if (p.vrot) p.rot += p.vrot * dt;
        live[n++] = p;
      }
      live.length = n;
    },
    clear() { for (const p of live) free.push(p); live.length = 0; dropped = 0; },
    countByKind() { const o = {}; for (const p of live) o[p.k] = (o[p.k] || 0) + 1; return o; },
  };
}

// Gezeichnete Flamme: drei Zungen mit Tuscherand im Wechsel (12 Bilder je s), züngelt auf und schrumpft weg statt zu verblassen
function flameLook(p, a, q, o, k) {
  const id = (p.life * 9973) | 0;
  o.frame = F.flame + ((p.age * 12 | 0) + id) % 3; o.tint = 0xffffff; o.alpha = 1;
  const g = q < .2 ? .5 + q / .2 * .5 : 1 - (q - .2) * .75;
  o.r = p.r * 2.1 * k * g; o.rot = Math.sin(p.age * 14 + id) * .16 + Math.max(-.7, Math.min(.7, p.vx * .008));
  o.gR = p.r * 2.6; o.gTint = 0xff7a2a; o.gAlpha = a * .22;
  o.wR = p.r * HALO_RMUL; o.wAlpha = HALO_ALPHA * a * .6;
}
// Gezeichnete Rauchwolke: quillt auf, steigt, zerfällt am Ende (schrumpft und verblasst)
function cloudLook(p, a, q, grow, o) {
  o.frame = F.cloud + ((p.life * 9973) | 0) % 2; o.rot = Math.sin((p.rot || 0) + p.age * .7) * .3;
  o.r = p.r * (q < .5 ? .55 + (grow * .62 - .55) * (1 - (1 - q * 2) ** 2) : grow * .62 * (1 - (q - .5) * .9));
  o.alpha = .72 * Math.min(1, q / .06) * Math.min(1, a / .7);
}

/* ---------- Aussehen ---------- */
// Bildteile des Atlas in fx.js
// wave: dünner Ring (Wellen der Fähigkeiten), note: Achtelnote (Heulen), bang: Ausrufezeichen (Schreck)
// Deckung im Wald: Treffer dieser Arten auf Bodeneinheiten im Wald lassen Blätter fliegen (combat.hurt: Pfeil, Kugel)
const COVER_HITS = new Set(['bullet', 'arrow', 'pilum', 'firearrow']);   // Pfeilartige wie combat.ARROW_LIKE
const WOOD_ID = TERRAIN.wald.id, LEAF_COLS = [0x2f6b3b, 0x4e9f5d, 0x8fd18a];
export const F = { disc: 0, soft: 1, puff: 2, ring: 3, plus: 4, soul: 5, arrow: 6, warm: 7, streak: 8, pilum: 9, wave: 10, note: 11, bang: 12, flame: 13, flame1: 14, flame2: 15, cloud: 16, cloud1: 17 };   // flame 13..15 und cloud 16..17: gezeichnet mit Tuscherand (Overhaul 27.12.)
// Einheitsradius je Bildteil (F) in Atlas-px: ein Partikel mit r = FRAME_R[f] wird in Originalgröße gezeichnet
export const FRAME_R = [30, 32, 26, 26, 30, 24, 58, 32, 30, 32, 28, 30, 30, 26, 26, 26, 27, 27];
// Zauber (Spez. #31): Blitz (bolt, zap), Kanalfunken (mote), Kugel am Himmel (orb) und Meteor glühen auch
export const GLOW_KINDS = new Set(['ember', 'fire', 'flash', 'core', 'light', 'jet', 'spark', 'flame', 'bolt', 'zap', 'mote', 'orb', 'meteor']);
GLOW_KINDS.add('mgflash'); GLOW_KINDS.add('tracer');   // Nachtrag 7, #49: Mündungsfeuer des Bug-MGs
export const WARM_KINDS = new Set(['light', 'flash', 'fire', 'jet', 'flame']);
const PL = {};
// Aussehen eines Partikels in out: normales Sprite (frame, x, y, r = Anzeigeradius, rot, tint, alpha,
// ax = Anker x), das additive Glühen (gR, gTint, gAlpha; gLight: im Bodenlicht-Layer unter den Figuren) und
// das warme Licht, normal gemischt unter dem Glühen (wR, wTint, wAlpha; wGround: am Boden unter den Figuren).
// sy: Stauchung quer (1 = rund; Striche der Zauber: Breite unabhängig von der Länge). under: am Boden unter den Figuren
// (Ringe und Bugwellen im Wasser, fx.js Ebene 'light').
// alpha, gAlpha bzw. wAlpha 0: kein Sprite.
export function look(p, o) {
  const q = p.age / p.life, a = 1 - q;
  o.frame = F.disc; o.x = p.x; o.y = p.y; o.r = p.r; o.rot = p.rot; o.tint = p.col; o.alpha = a; o.ax = .5;
  o.gR = 0; o.gTint = 0xffffff; o.gAlpha = 0; o.gLight = false;
  o.wR = 0; o.wTint = WARM_TINT; o.wAlpha = 0; o.wGround = false; o.sy = 1; o.under = false;
  switch (p.k) {
    case 'ember':
      o.r = p.r * (1.6 - a * .6); o.tint = a > .55 ? 0xffd84d : a > .3 ? 0xff8a3d : 0x9aa0aa;
      if (a > .3) { o.gR = p.r * 3; o.gTint = 0xff9a3d; o.gAlpha = (a - .3) / .7 * .6; }
      break;
    case 'fire':
      flameLook(p, a, q, o, .9);
      break;
    case 'jet': {
      // Feuerstrahl: gezeichnete Zungen, Spitze in Flugrichtung; wächst entlang des Strahls
      flameLook(p, a, q, o, 1);
      o.r = p.r * (.9 + q * 1.5) * (a > .25 ? 1 : a / .25); o.rot = Math.atan2(p.vy, p.vx) + Math.PI / 2 + Math.sin(p.age * 20 + p.life * 99) * .2;
      o.gR = o.r * 1.8; o.gAlpha = a * .3; o.wR = o.r * HALO_RMUL; o.wAlpha = HALO_ALPHA * a * .5;
      break;
    }
    case 'spark':
      o.tint = a > .5 ? 0xffe680 : 0xff9a3d; o.gR = p.r * 3.2; o.gTint = 0xffb050; o.gAlpha = a * .8;
      break;
    case 'haze':
      // Hitzeflimmern: zarte warme Scheibe, die zittert und wächst
      o.frame = F.warm; o.x = p.x + Math.sin(p.age * 40 + p.rot) * 2; o.y = p.y + Math.cos(p.age * 33 + p.rot) * 1.2;
      o.r = p.r * (1 + q * .8); o.tint = 0xffe2b8; o.alpha = .12 * Math.min(1, .2 + q / .15) * a;
      break;
    case 'flame':
      flameLook(p, a, q, o, 1);
      break;
    case 'wash': case 'exhaust': {
      const P = p.k === 'wash' ? WASH : EXHAUST;
      puffLook(p.age, p.life, P.grow, P.alpha, PL);
      o.frame = F.puff; o.r = p.r * PL.scale; o.alpha = PL.alpha;
      break;
    }
    case 'wisp':
      cloudLook(p, a, q, WISP.grow, o);
      break;
    case 'flash':
      o.tint = 0xffe066; o.gR = p.r * 3.5; o.gTint = 0xffcf66; o.gAlpha = a * .9;
      o.wR = p.r * HALO_RMUL; o.wAlpha = HALO_ALPHA * a;
      break;
    case 'core':
      o.r = p.r * (1 + q * .5); o.tint = 0xffe27a; o.alpha = a * .9;
      o.gR = p.r * 2.6; o.gTint = 0xffb060; o.gAlpha = a * .7;
      break;
    case 'light':
      o.alpha = 0; o.gR = p.r; o.gTint = 0xffcf8a; o.gAlpha = groundLight(p.age); o.gLight = true;
      o.wR = p.r; o.wAlpha = groundWarm(p.age); o.wGround = true;
      break;
    case 'smoke': case 'dust': {
      const P = p.k === 'smoke' ? SMOKE : DUST;
      if (p.k === 'smoke') { cloudLook(p, a, q, SMOKE.grow * .8, o); break; }
      puffLook(p.age, p.life, P.grow, P.alpha, PL);
      o.frame = F.puff; o.r = p.r * PL.scale; o.alpha = PL.alpha;
      break;
    }
    case 'ring': o.frame = F.ring; o.r = p.r * (1.15 - a * .5); o.alpha = a * .8; break;
    // Wasser (Nachtrag 7, #48): flacher Ring am Boden (Waten, Fontäne), Bugwelle (Strich), Gischt (weiße Wolke)
    // Blatt aus der Walddeckung (coverLeaves): flache Scheibe, trudelt (vrot), blendet im letzten Drittel aus
    case 'leaf': o.sy = .45; o.alpha = a > .35 ? 1 : a / .35; break;
    case 'wade': o.frame = F.wave; o.r = p.r * (WADE.R0 + (WADE.R1 - WADE.R0) * (1 - a * a)); o.sy = .42; o.alpha = p.a0 * a * Math.min(1, q / .12); o.under = true; break;
    case 'bow': o.frame = F.streak; o.sy = 1.3; o.alpha = p.a0 * a * Math.min(1, q / .15); o.under = true; break;
    // Leuchtspur des Scharfschützen: steht kurz, blendet dann aus, glüht warm
    case 'tracer': o.frame = F.streak; o.alpha = q < .3 ? 1 : a / .7; o.sy = p.sy; o.gR = p.r * .3; o.gTint = 0xffcf66; o.gAlpha = a * .4; break;
    case 'mgflash': o.frame = F.streak; o.sy = .7; o.alpha = Math.min(1, a * 1.6); o.gR = p.r * 1.4; o.gTint = 0xffcf66; o.gAlpha = a * .7; break;
    case 'casing': o.frame = F.streak; o.sy = 2.4; o.alpha = q < .7 ? 1 : a / .3; break;
    case 'spray': o.frame = F.puff; o.r = p.r * (1 + q * .9); o.alpha = .85 * Math.min(1, q / .06) * a; break;
    case 'plus': o.frame = F.plus; o.tint = 0x2fbf6b; break;
    case 'soul': o.frame = F.soul; o.x = p.x + Math.sin(p.age * 6) * 2; o.tint = 0xffffff; o.alpha = a * .85; break;
    case 'arrow': o.frame = F.arrow; o.ax = 1; o.tint = 0xffffff; o.alpha = Math.min(1, a * 2); o.r = 8; break;
    // steckender Römerspeer: länger als der Pfeil, Spitze am Landepunkt (Anker rechts)
    case 'pilum': o.frame = F.pilum; o.ax = 1; o.tint = 0xffffff; o.alpha = Math.min(1, a * 2); o.r = 8; break;
    // Schildblock: heller Querstrich (wächst kurz), Splitter (dreht sich, in p.col)
    case 'glint': o.frame = F.streak; o.tint = 0xfff6c8; o.r = p.r * (1 + q * .5); o.alpha = a; break;
    case 'shard': o.frame = F.streak; o.alpha = Math.min(1, a * 3); break;
    // Fähigkeiten (abilities.js): Welle wächst schnell auf ihren Radius p.r und blendet aus; Note schwankt beim
    // Steigen; Ausrufezeichen springt kurz auf und blendet am Ende aus; Rufstrich (Brüllen) fliegt nach außen
    case 'wave': o.frame = F.wave; o.r = p.r * (.2 + .8 * (1 - a * a)); o.alpha = a * .75; break;
    case 'note': o.frame = F.note; o.x = p.x + Math.sin(p.age * 9 + p.rot) * 2.5; o.rot = 0; o.alpha = Math.min(1, a * 2.5); break;
    case 'bang': o.frame = F.bang; o.r = p.r * (q < .12 ? 1.35 - q / .12 * .35 : 1); o.alpha = Math.min(1, a * 3); break;
    case 'shout': o.frame = F.streak; o.r = p.r * (.6 + q * .6); o.alpha = a * .9; break;
    // Zauber (spells.js, siehe SPELL_FX): Blitzbogen blau mit weißem Kern, kurz voll da und dann aus; Funken am Treffer;
    // Windschliere (wächst, blendet ein und aus); Kanalstrahl, Kugel, Meteor und Zielkreis werden je Bild neu gesetzt
    // (Deckkraft p.a0, kein Altern sichtbar); Kanalfunken steigen zum Sammelpunkt
    case 'bolt':
      o.frame = F.streak; o.tint = 0x2e64e8; o.alpha = q < .45 ? 1 : a / .55; o.sy = p.sy;
      o.gR = p.r * .9; o.gTint = 0x8fbaff; o.gAlpha = a * .55;
      o.wR = p.r * 1.1; o.wTint = 0xc4dcff; o.wAlpha = .18 * a;
      break;
    // Laserbot: roter Strahl mit hellem Kern, kurz voll da, Glühen am Strahl
    case 'laser': o.frame = F.streak; o.tint = p.col; o.alpha = q < .35 ? 1 : a / .65; o.sy = p.sy; o.gR = p.r * .25; o.gTint = 0xff6a5a; o.gAlpha = a * .35; break;
    case 'boltc': o.frame = F.streak; o.tint = 0xffffff; o.alpha = q < .45 ? 1 : a / .55; o.sy = p.sy; break;
    case 'zap': o.tint = a > .5 ? 0xeaf4ff : 0x8fbaff; o.gR = p.r * 3; o.gTint = 0x7fb0ff; o.gAlpha = a * .8; break;
    case 'gust': o.frame = F.streak; o.tint = p.col; o.r = p.r * (.7 + q * .6); o.alpha = .85 * Math.min(1, q / .15) * a; o.sy = p.sy; break;
    case 'beam': case 'beamc': case 'mtrail': o.frame = F.streak; o.alpha = p.a0; o.sy = p.sy; break;
    case 'mote': o.tint = 0xe6dcff; o.gR = p.r * 3.2; o.gTint = 0xa47cff; o.gAlpha = a * .75; break;
    case 'orb':
      o.alpha = p.a0; o.gR = p.r * 2.8; o.gTint = 0xff9a3d; o.gAlpha = .65 * p.a0;
      o.wR = p.r * 2.4; o.wAlpha = .35 * p.a0;
      break;
    case 'meteor':
      o.alpha = p.a0; o.gR = p.r * 3.2; o.gTint = 0xff7a2a; o.gAlpha = .8 * p.a0;
      o.wR = p.r * 2.6; o.wAlpha = .4 * p.a0;
      break;
    case 'mrock': o.alpha = p.a0; break;
    case 'mring': case 'mark': o.frame = p.k === 'mark' ? F.wave : F.ring; o.alpha = p.a0; break;
    // 'dot', 'drop': Scheibe in p.col
  }
  return o;
}

/* ---------- Schildblock der Römer (Spez. #25) ----------
   block-Ereignis (combat.shieldHit: x, y am Schild, kind, a = Abprallwinkel): ein heller Querstrich quer zu a
   ('glint'), BLOCK_FX.sparks kleine Funken ('spark', glühen und fallen) und ein Splitter ('shard': Holz bei
   Pfeil und Speer, grau bei Kugeln), der in Richtung a abprallt, mit kleinem Hüpfer nach oben (shardUp px/s).
   Budget-Art misc. */
export const BLOCK_FX = { sparks: 2, shardUp: 40, shardV: [80, 130], sparkV: [50, 110] };
const SHARD_COL = { bullet: 0x9aa0aa, arrow: 0xa5692f, pilum: 0xc9a26b, firearrow: 0xa5692f };

/* ---------- Fähigkeiten (Spez. #30, Task 2) ----------
   ability-Ereignis (abilities.js: k, x, y, z, R): je Art ein kurzes Zeichen, alles unter ABILITY_FX.life s, Budget-Art
   ability. heal: grüne Welle bis R und Pluszeichen; roar: braune Welle und 8 Rufstriche nach außen; howl: zarte graue
   Welle und 3 steigende Noten; spook: fahle Welle um das Opfer und Wölkchen; ram: dunkler Ring und Staub hinter dem
   Panzer (dazu Staub an den Ketten, solange er rammt: bossFx); dive: Staubwelle bis R und Staub am Rand.
   fear-Ereignis (Erschreckter): rotes Ausrufezeichen über dem Kopf (Budget misc). */
const ABILITY_FX = { life: 1, waveT: .5, notes: 3, shouts: 8, ramDust: 18 };
/* ---------- Vampir und Ghul (Spez. #32, Task 4) ----------
   vamp-Ereignis (abilities.js), Budget-Art ability. bat: Verwandlung (beide Richtungen), dunkelviolette Rauchfäden und
   kleine dunkle Fetzen. rise: ein Ghul steht auf, dunkler Erdfleck, hochgeworfene Erdbrocken und grünlicher Nebel.
   crumble: ein Ghul zerfällt, Staubwolken und fallende grünlich-graue Brocken. Alles unter 1,2 s. */
export const VAMP_FX = {
  batWisps: 6, batBits: 5, batSmoke: 0x6a5a78, batDark: 0x3a2f45,
  riseClods: 7, riseWisps: 4, riseSoil: '#4a4036', riseClod: 0x7a6a55, riseMist: 0xb6c7a8,
  dust: 4, bits: 6, bitCol: 0x8f9c84,
};
const WAVE_COL = { heal: 0x2fbf6b, roar: 0x8b5a3c, howl: 0x8d939e, spook: 0x9b8fd6, dive: 0xb8a98a, king: 0xffc533, kingFall: 0x6f7a8c };
/* ---------- Task 6: Kreaturen (Spez. #34) ----------
   creature-Ereignis (abilities.js, combat.js), Budget-Art ability. boulder: Felseinschlag ohne Feuer (Staubwelle bis R,
   Staubwolken am Rand, Steinsplitter, Krater, Wackeln über e.shake); frog / unfrog: grünes Wölkchen mit Funkeln (Fluch
   bzw. Ende); curse: grüner Strahl von der Hexe zum Ziel mit Funkeln; hexhit: grüne Funken am Treffer; ash: der Phönix
   zerfällt zu Asche (Flammen, Glut, dunkler Fleck); rise: er steht auf (Feuerwelle, Flammen nach oben, Funken); trail:
   Feuerspur (Flammen und Glut am Boden unter ihm, kleiner Brandfleck); aura: Glitzern in Regenbogenfarben um das Einhorn.
   Alles unter 1,2 s. Fliegende Hexenzauber ziehen grüne Funken (update). */
export const CREATURE_FX = {
  hex: 0x7be06a, hexDark: 0x3f9a4a, frogPuff: 0xa8e29a, rainbow: [0xff6b6b, 0xffb84d, 0xffe066, 0x6fd36f, 0x6fb7ff, 0xb48cff],
  rock: 0x8d929c, rockDark: 0x6d727c, scorch: '#3a3d45', trailRate: 26,
};

/* ---------- Zauber der Magier (Spez. #31, Task 3) ----------
   spell-Ereignis (spells.js), Budget-Art spell:
   bolt     Zickzack-Bogen (x0, y0 − z0) → (x1, y1 − z1): etwa BOLT_SEG px je Stück, quer um bis BOLT_JAG px versetzt,
            manchmal eine kurze Gabel; je Stück ein blauer Strich (Breite BOLT_W) mit weißem Kern (BOLT_CORE), dazu
            Glühen und ein blasser Halo (auf Weiß sichtbar), Funken und ein Lichtblitz am Treffer. Lebt BOLT_LIFE s.
   wind     GUST_N Schlieren (blaugrau) fliegen im Kegel (spells.WIND) nach außen und werden langsamer, Staub am Rand.
   wall     Staub entlang der neuen Mauer, Steinsplitter springen hoch.
   channel  kurze rote Welle am Zielpunkt (der Zielkreis selbst kommt je Bild aus world.casts, siehe unten).
   meteor   Einschlag (dazu kommt das blast-Ereignis: Kern, Glut, Rauch, Krater, Wackeln): Staubwelle bis 1,4 · R, Staub
            am Rand, fliegende Brocken, Glutfunken und ein Brandfleck.
   fizzle   abgebrochener Meteor: Rauchwölkchen und fallende violette Funken am Sammelpunkt.
   Meteor-Kanal (update mit world.casts, höchstens CAST_FX_MAX Kanäle je Bild): Zielkreis am Boden (rot, wird kräftiger),
   von jedem Magier ein violetter Strahl vom Stab zum Sammelpunkt (sx, sy) mit aufsteigenden Funken, dort eine
   wachsende Feuerkugel; in den letzten FALL s fällt der Meteor (Glut mit dunklem Kern und Umriss) beschleunigt zum
   Ziel und zieht einen Schweif (zwei Striche bis TAIL_L px zurück, Flammen mit TAIL_RATE je s, Rauch). Diese Teile werden je Bild neu gesetzt (Lebensdauer PER_LIFE Bilder). */
export const SPELL_FX = {
  BOLT_SEG: 16, BOLT_JAG: 9, BOLT_W: 3.6, BOLT_CORE: 1.3, BOLT_LIFE: .2, FORK_P: .35,
  GUST_N: 14, CAST_FX_MAX: 6, MOTE_RATE: 18, FALL: .38, BEAM_W: 2.6, BEAM_CORE: .9, TAIL_RATE: 200, TAIL_L: 60,
};
const PER_LIFE = 1.5;   // je Bild neu gesetzte Teile leben 1,5 Bilder: genau einmal gezeichnet

/* ---------- Ereignisse → Effekte ---------- */
const TAU = Math.PI * 2;
const OUTLINE = 0x2a2a33, WATER = 0x62b9ea, ASH = '#3a3d45';
const SMOKE_COLS = [0xc6c4c4, 0xbcbbbe, 0xc7c5c0];
const DRAG = -Math.log(.9) * 60;    // wie früher ×0.9 je Bild bei 60 fps, jetzt je Sekunde

// hooks.decal(x, y, r, cssColor, alpha): Fleck; hooks.crater(x, y, R): dunkler Ring (Deckkraft 0.1).
// opt.rand (Zufall 0..1), opt.cap, opt.limits.
export function createFxCore(hooks = {}, opt = {}) {
  const rand = opt.rand || Math.random;
  const limits = Object.assign({}, FRAME_LIMITS, opt.limits);
  const store = createParticles(opt.cap || FX_CAP);
  const used = {}, skipped = {};
  const crashPts = [];
  let shake = 0, lightLive = 0, burnCursor = 0, burning = 0, burningAll = 0;
  let bossCursor = 0, bossDone = 0, bossAll = 0;
  const bossList = [];
  // Panzer: −1 = stand zuletzt, ≥ 0 = fährt (Rest der Abgaszeit in s)
  const drive = new WeakMap();
  const rnd = (a, b) => a + rand() * (b - a);

  const take = k => {
    const u = used[k] || 0;
    if (u >= limits[k]) { skipped[k] = (skipped[k] || 0) + 1; return false; }
    used[k] = u + 1; return true;
  };
  const decal = (x, y, r, col, a) => { if (take('decal') && hooks.decal) hooks.decal(x, y, r, col, a); };
  const crater = (x, y, R) => { if (take('decal') && hooks.crater) hooks.crater(x, y, R); };
  // Detailstufe: ausgelassene Partikel bekommen SINK (wird beschrieben, aber nie gezeichnet), damit die
  // Schleifen der Erzeuger weiterlaufen; null heißt weiterhin "Deckel voll".
  let lod = 0, thin = false, lodSkipped = 0;
  const SINK = {};
  const add = (k, x, y, life, r, col = 0xffffff) => {
    if (lod > 0 && !LOD_KEEP.has(k)) {
      if (LOD_OFF.has(k)) { lodSkipped++; return SINK; }
      thin = !thin;
      if (thin) { lodSkipped++; return SINK; }
    }
    const p = store.spawn(k, x, y, life);
    if (p) { p.r = r; p.col = col; }
    return p;
  };
  function dots(x, y, n, s, life, r0, r1, col) {
    for (let i = 0; i < n; i++) {
      const p = add('dot', x, y, life, rnd(r0, r1), col); if (!p) return;
      p.vx = rnd(-s, s); p.vy = rnd(-s, s); p.drag = DRAG;
    }
  }
  // Deckung im Wald (Terrain-Update 1a, 20.11.): ein Fernkampftreffer oder eine Explosion auf eine Bodeneinheit im Wald
  // lässt Blätter fliegen (combat.hurt halbiert dort den Schaden). Explosionen mitten im Wald ebenso; die Welt kommt aus update().
  let coverW = null;
  const inWood = (x, y, z) => coverW && !(z > 3) && coverW.terr[cellIndex(coverW, x, y)] === WOOD_ID;
  function coverLeaves(x, y, n, s) {
    if (!take('leaf')) return;
    for (let i = 0; i < n; i++) {
      const p = add('leaf', x + rnd(-4, 4), y - rnd(4, 10), rnd(.7, 1.05), rnd(3.6, 4.8), LEAF_COLS[i % 3]); if (!p) return;
      p.vx = rnd(-s, s); p.vy = -rnd(.5, 1.2) * s; p.ay = 110; p.drag = 2.2; p.rot = rand() * TAU; p.vrot = rnd(-9, 9);
    }
  }
  // Rauchwolke: steigt genau SMOKE.rise px/s und treibt SMOKE.wind px/s nach rechts
  function puff(k, x, y, life, r) {
    const P = k === 'smoke' ? SMOKE : DUST, p = add(k, x, y, life, r, k === 'smoke' ? SMOKE_COLS[(rand() * 3) | 0] : 0xcdc6b4);
    if (!p) return;
    p.vx = P.wind; p.vy = -P.rise; p.rot = rand() * TAU; p.vrot = rnd(-.4, .4);
  }

  // Rauchfaden (brennende Einheit) bzw. Dampf (gelöscht): steigt WISP.rise px/s
  function wisp(x, y, r, col) {
    const p = add('wisp', x, y, WISP.life * rnd(.8, 1.15), r, col); if (!p) return;
    p.vx = WISP.wind + rnd(-4, 4); p.vy = -WISP.rise * rnd(.8, 1.2); p.rot = rand() * TAU; p.vrot = rnd(-.6, .6);
  }
  // Dampfwölkchen (gelöschter Brand, Leiche in Lava)
  function steam(x, y) { for (let i = 0; i < 3; i++) wisp(x + rnd(-4, 4), y - rnd(2, 8), rnd(2.5, 4), 0xe3e8ee); }

  // Flammenstrahl eines Atemstoßes: Mündung (e.x, e.y − z; beim Boss-Drachen das gezeichnete Maul, muzzle.js)
  // → Ziel (tx, ty − tz), ohne Ziel 90 px voraus am Boden
  function jet(e) {
    const z = e.z || 0, sx = e.x, sy = e.y - z, face = e.face < 0 ? -1 : 1;
    const hasT = Number.isFinite(e.tx) && Number.isFinite(e.ty);
    const gx = hasT ? e.tx : e.x + (e.nx ?? face) * 90, gy = hasT ? e.ty : e.y + (e.ny || 0) * 90;
    const ex = gx, ey = gy - (hasT ? e.tz || 0 : 0);
    let L = Math.hypot(ex - sx, ey - sy); L = L < 40 ? 40 : L > 150 ? 150 : L;
    const ang = Math.atan2(ey - sy, ex - sx), ca = Math.cos(ang), sa = Math.sin(ang);
    for (let i = 0; i < JET_N; i++) {
      const life = rnd(.38, .55), reach = (1 - Math.exp(-JET_DRAG * life)) / JET_DRAG;
      const s = L * rnd(.7, 1.12) / reach, a = ang + (rand() + rand() - 1) * JET_SPREAD;
      const p = add('jet', sx + rnd(-2, 2), sy + rnd(-2, 2), life, rnd(3, 5.5)); if (!p) return;
      p.vx = Math.cos(a) * s; p.vy = Math.sin(a) * s; p.drag = JET_DRAG; p.rot = rand() * TAU;
    }
    for (let i = 0; i < JET_SPARKS; i++) {
      const life = rnd(.3, .6), s = L * rnd(1.4, 2.4), a = ang + (rand() + rand() - 1) * JET_SPREAD * 1.5;
      const p = add('spark', sx + ca * L * rnd(0, .5), sy + sa * L * rnd(0, .5), life, rnd(.9, 1.6)); if (!p) return;
      p.vx = Math.cos(a) * s; p.vy = Math.sin(a) * s - 30; p.ay = 160; p.drag = 1.5;
    }
    for (let i = 0; i < JET_HAZE; i++) {
      const f = rnd(.3, .75), p = add('haze', sx + ca * L * f, sy + sa * L * f - 6, .35, L * rnd(.14, .2)); if (!p) return;
      p.vx = ca * 20; p.vy = sa * 20 - 14; p.rot = rand() * TAU;
    }
    if (rand() < .5) puff('smoke', ex + rnd(-6, 6), ey - rnd(0, 8), SMOKE.life * .5, rnd(4, 6));
    if (lightLive < LIGHT_LIVE_MAX && add('light', gx + rnd(-6, 6), gy + rnd(-4, 4), LIGHT_T, 34)) lightLive++;
  }

  // Brennende Einheit für dt: Flammen auf dem Körper (Bildschirm y − z), die mit ihr ziehen und steigen
  function burnFx(u, dt) {
    const r = u.T.r, bx = u.x, by = u.y - u.z;
    const vx = ((u.mx || 0) + (u.vx || 0)) * .8, vy = ((u.my || 0) + (u.vy || 0)) * .8;
    for (let n = dt * (FLAME_RATE + FLAME_RATE_R * r); n > 0; n -= 1) {
      if (n < 1 && rand() >= n) break;
      const p = add('flame', bx + rnd(-.6, .6) * r, by + rnd(-.9, .3) * r, rnd(.4, .6), rnd(.36, .56) * (r > 4 ? r : 4));
      if (!p) return;
      p.vx = vx + rnd(-8, 8); p.vy = vy - rnd(28, 50); p.drag = 1;
    }
    if (rand() < dt * WISP_RATE) wisp(bx + rnd(-.3, .3) * r, by - r * .9, rnd(1.6, 2.6) * (r > 9 ? r / 9 : 1), SMOKE_COLS[(rand() * 3) | 0]);
  }

  // Ringe und Bugwellen der Watenden (WADE); Takt je Einheit aus der Uhr wadeClk, versetzt nach id
  let waterVer = -1, hasWater = false, hasIce = false, wadeClk = 0, wadeN = 0;
  const tick = (ph, T, dt) => Math.floor((wadeClk - ph) / T) !== Math.floor((wadeClk - dt - ph) / T);
  function wading(world, dt) {
    const us = world.units, terr = world.terr, W = WADE;
    let n = 0;
    for (let i = 0; i < us.length && n < W.MAX; i++) {
      const u = us[i];
      if (!u.alive || u.T.fly || u.z > 1 || terr[cellIndex(world, u.x, u.y)] !== WATER_ID) continue;
      const q = (u.id * .6180339887) % 1, r = u.T.r, fy = u.y + r * .8;
      if (tick(q * W.T, W.T, dt)) { wadeRing(u.x, fy, r, W.LIFE, W.ALPHA); n++; }
      const vx = (u.mx || 0) * (u.spdMul || 1) + (u.vx || 0), vy = (u.my || 0) * (u.spdMul || 1) + (u.vy || 0), sp = Math.hypot(vx, vy);
      if (sp > W.BOW_V && tick(q * W.BOW_T, W.BOW_T, dt)) {
        // Bugwelle: kleines weißes V an der Front (zwei Striche je W.BOW_L px, schräg nach hinten), treibt zurück
        const nx = vx / sp, ny = vy / sp, a = Math.atan2(ny * .45, nx), bx = u.x + nx * r * .8, by = fy + ny * r * .35;
        if (terr[cellIndex(world, bx, by)] === WATER_ID) for (const s of [-1, 1]) {
          const ang = a + Math.PI + s * .6, L = Math.min(W.BOW_L, r * .7), p = add('bow', bx + Math.cos(ang) * L * .5, by + Math.sin(ang) * L * .5, .45, L * .6, W.COL);
          if (!p) break;
          p.rot = ang; p.a0 = .8; p.vx = Math.cos(ang) * 10 - nx * 6; p.vy = Math.sin(ang) * 6;
        }
        n++;
      }
    }
    wadeN = n;
  }

  function skidding(world, dt) {
    const us = world.units, terr = world.terr, S = SKID;
    for (let i = 0, n = 0; i < us.length && n < S.MAX; i++) {
      const u = us[i];
      if (!u.alive || u.T.fly || u.z > 1 || !u.rv || terr[cellIndex(world, u.x, u.y)] !== ICE_ID) continue;
      const vx = u.rv[RV_GX] + u.vx, vy = u.rv[RV_GY] + u.vy;
      if (Math.hypot(vx - (u.mx || 0), vy - (u.my || 0)) < S.V || Math.hypot(vx, vy) < S.V || !tick((u.id * .6180339887) % 1 * S.T, S.T, dt)) continue;
      const a = Math.atan2(vy, vx), r = u.T.r;
      for (const s of [-.4, .4]) {
        const p = add('bow', u.x - Math.sin(a) * r * s, u.y + r * .8 + Math.cos(a) * r * s * .5, S.LIFE, S.L, S.COL);
        if (!p) return;
        p.rot = a; p.a0 = .8;
      }
      n++;
    }
  }

  // Bug-MG des Panzers (shot mit mg, Nachtrag 7, #49): Mündungsfeuer als kurzer Stern in Schussrichtung (zwei Striche und
  // Blitz mit Glühen) und eine Hülse, die nach hinten oben ausgeworfen wird und fällt (MG_FX)
  function mgFire(e, y, face) {
    const F = MG_FX, hasT = Number.isFinite(e.tx) && Number.isFinite(e.ty);
    const a = hasT ? Math.atan2(e.ty - e.y, e.tx - e.x) : face > 0 ? 0 : Math.PI, ca = Math.cos(a), sa = Math.sin(a);
    add('flash', e.x + ca * 2, y + sa * 2, F.life, F.flash);
    for (const s of [0, .55, -.55]) {
      const p = add('mgflash', e.x + ca * F.len * .5, y + sa * F.len * .5, F.life, s ? F.len * .55 : F.len, 0xfff1a8);
      if (p) p.rot = a + s;
    }
    const b = add('casing', e.x - face * F.back, y - 2, F.caseLife, F.caseR, F.caseCol);
    if (b) { b.vx = -face * rnd(F.caseV[0], F.caseV[1]); b.vy = -rnd(F.caseUp[0], F.caseUp[1]); b.ay = 520; b.rot = rand() * TAU; b.vrot = rnd(-22, 22); }
  }

  // Mündungsfeuer je Waffe (GUN_FX): Blitz, Strahlenstern, Rauch, Hülse, Druckring, Rückstrahl, Leuchtspur, Funken
  function muzzle(e, y, face, F) {
    const hasT = Number.isFinite(e.tx) && Number.isFinite(e.ty);
    let a = hasT ? Math.atan2(e.ty - e.y, e.tx - e.x) : face > 0 ? 0 : Math.PI;
    if (F.up) a = -Math.PI / 2 + face * .45;
    const ca = Math.cos(a), sa = Math.sin(a), x = e.x;
    if (F.flash) add('flash', x + ca * 2, y + sa * 2, F.life || .07, F.flash);
    if (F.ray) for (const s of [0, .6, -.6]) {
      const L = s ? F.ray * .5 : F.ray, p = add('mgflash', x + ca * L * .55, y + sa * L * .55, F.life, L, 0xfff1a8);
      if (p) p.rot = a + s * rnd(.8, 1.1);
    }
    for (let i = 0; i < (F.smoke || 0); i++) {
      const p = add('wisp', x + ca * rnd(4, 10), y + sa * rnd(4, 10) - 2, rnd(.45, .7), rnd(2.2, 3.4) + (F.ring ? 1.5 : 0), 0xb7bcc4); if (!p) break;
      p.vx = ca * rnd(20, 45) + WISP.wind; p.vy = sa * rnd(20, 45) - rnd(10, 25); p.drag = 2.5; p.rot = rand() * TAU;
    }
    if (F.ring) add('wave', x + ca * 4, y + sa * 4, .18, F.ring, 0x2a2a33);
    for (let i = 0; i < (F.back || 0); i++) {
      const p = add('wisp', x - ca * rnd(10, 16), y - sa * rnd(10, 16), rnd(.5, .8), rnd(2.5, 4), 0xc7c2b8); if (!p) break;
      p.vx = -ca * rnd(40, 80) + rnd(-10, 10); p.vy = -sa * rnd(40, 80) - rnd(5, 15); p.drag = 3; p.rot = rand() * TAU;
    }
    if (F.casing) {
      const M = MG_FX, b = add('casing', x - face * 6, y - 1, M.caseLife, M.caseR * .9, M.caseCol);
      if (b) { b.vx = -face * rnd(M.caseV[0], M.caseV[1]); b.vy = -rnd(M.caseUp[0], M.caseUp[1]); b.ay = 520; b.rot = rand() * TAU; b.vrot = rnd(-22, 22); }
    }
    if (F.tracer && hasT) {
      const tx = e.tx, ty = e.ty - 4;
      const t = seg('tracer', x, y, tx, ty, F.tracer[0], .2, F.tracer[1]); if (t) t.a0 = 1;
      seg('tracer', x, y, tx, ty, F.tracer[0] * .35, .2, 0xffffff);
    }
    for (let i = 0; i < (F.sparks || 0); i++) {
      const b = a + rnd(-.7, .7), sp = rnd(30, 80), p = add('dot', x + ca * 3, y + sa * 3, rnd(.18, .3), rnd(.9, 1.5), F.col); if (!p) break;
      p.vx = Math.cos(b) * sp; p.vy = Math.sin(b) * sp - 15; p.drag = 3;
    }
    for (let i = 0; i < (F.drops || 0); i++) {
      const p = add('drop', x + ca * 3, y + sa * 3, rnd(.2, .32), rnd(.9, 1.4), 0xdcecf5); if (!p) break;
      const b = a + rnd(-.4, .4), sp = rnd(50, 110); p.vx = Math.cos(b) * sp; p.vy = Math.sin(b) * sp - 20; p.ay = 300;
    }
  }
  // Kugel trifft einen Körper (Bildschirmpunkt x, y): Blitz und Funken zurück gegen die Flugrichtung a
  function bulletHit(e) {
    const I = IMPACT_FX, big = e.ut === 'sniper', y = e.y - (e.z || 0) - 5, a = (e.a || 0) + Math.PI;
    add('flash', e.x, y, big ? .1 : .06, big ? I.bigFlash : I.flash);
    const n = big ? I.bigSparks : I.sparks;
    for (let i = 0; i < n; i++) {
      const b = a + rnd(-.9, .9), sp = rnd(50, big ? 150 : 100), p = add('spark', e.x, y, rnd(.12, .25), rnd(.8, 1.2)); if (!p) break;
      p.vx = Math.cos(b) * sp; p.vy = Math.sin(b) * sp - 20; p.ay = 200; p.drag = 2;
    }
    if (big) add('wave', e.x, y, .2, I.bigRing, 0x2a2a33);
  }
  // Kugel im Boden: Staubwölkchen und Erdkrumen; in der Mauer: Steinsplitter und ein Funke
  function bulletMiss(e) {
    const I = IMPACT_FX, wall = !!e.wall, n = I.dirt + (e.ut === 'sniper' ? 2 : 0);
    if (!wall) puff('dust', e.x, e.y, DUST.life * .6, e.ut === 'sniper' ? 4.5 : 3);
    else add('flash', e.x, e.y - 3, .05, 2.4);
    for (let i = 0; i < n; i++) {
      const p = add('dot', e.x, e.y - 1, rnd(.3, .45), rnd(.8, 1.4), wall ? I.chipCol : I.dirtCol); if (!p) break;
      p.vx = rnd(-35, 35) - Math.cos(e.a || 0) * 20; p.vy = -rnd(40, 90); p.ay = 320;
    }
  }

  // Häufigkeit rate je s für dt: ganze Anzahl plus Zufallsrest
  const HELI_SMOKE = { HALF: .5, LOW: .25, RATE: 9, RATE_LOW: 20 };
  const count = (rate, dt) => { const n = rate * dt, k = n | 0; return k + (rand() < n - k ? 1 : 0); };
  function bossFx(u, dt) {
    const r = u.T.r * (BOSS_VIS[u.type] || 1), face = u.face < 0 ? -1 : 1;
    if (u.type === 'panzer') {
      // Ramme (abilities.js): Staub an den Ketten, solange sie läuft
      if (u.abOn) for (let n = count(ABILITY_FX.ramDust, dt); n > 0; n--) puff('dust', u.x - face * r * rnd(.4, 1.1), u.y + r * rnd(.3, .6), DUST.life * .8, rnd(3, 5));
      const moving = Math.abs(u.mx || 0) + Math.abs(u.my || 0) > 1;
      let st = drive.get(u);
      if (st === undefined) st = -1;   // zuerst gesehen (Aufstellen): gilt als stehend, das erste Losfahren pufft
      const start = moving && st < 0;   // fährt gerade an: sofort EXHAUST_BURST Wölkchen, dann EXHAUST_RATE je s
      st = !moving ? -1 : start ? EXHAUST_T : Math.max(0, st - dt);
      drive.set(u, st);
      if (st > 0) for (let n = count(EXHAUST_RATE, dt) + (start ? EXHAUST_BURST : 0); n > 0; n--) {
        const p = add('exhaust', u.x - face * r * 1.42 + rnd(-2, 2), u.y - u.z - r * .14 + rnd(-1.5, 1.5), EXHAUST.life * rnd(.8, 1.2), rnd(2.2, 3.4), SMOKE_COLS[(rand() * 3) | 0] - 0x1a1a1a);
        if (!p) return;
        p.vx = -face * rnd(18, 32); p.vy = -rnd(10, 22); p.drag = 1.5; p.rot = rand() * TAU; p.vrot = rnd(-.6, .6);
      }
      return;
    }
    const heli = u.type === 'heli';
    // Overhaul 18.11.: angeschlagener Heli raucht am Triebwerk (unter halben LP), unter einem Viertel mit Funken
    if (heli && u.hp < u.T.hp * HELI_SMOKE.HALF) {
      const lo = u.hp < u.T.hp * HELI_SMOKE.LOW, ex = u.x - face * r * .15, ey = u.y - u.z - r * .85;
      for (let n = count(lo ? HELI_SMOKE.RATE_LOW : HELI_SMOKE.RATE, dt); n > 0; n--) {
        const p = add('exhaust', ex + rnd(-3, 3), ey + rnd(-2, 2), EXHAUST.life * rnd(1.4, 2), rnd(3, 4.5), lo ? 0x3a3a40 : SMOKE_COLS[(rand() * 3) | 0] - 0x101010);
        if (!p) break;
        p.vx = -face * rnd(14, 30) - (u.mx || 0) * .4; p.vy = -rnd(16, 30); p.drag = 1.2; p.rot = rand() * TAU; p.vrot = rnd(-.8, .8);
      }
      if (lo && rand() < dt * 8) { const p = add('ember', ex, ey, rnd(.2, .4), rnd(2, 3)); if (p) { p.vx = rnd(-60, 60); p.vy = -rnd(20, 70); p.drag = DRAG; } }
    }
    if (!(u.z > 1) || (heli && u.z >= WASH_Z) || (!heli && u.z >= WASH_Z * 1.5)) return;
    const gy = u.y + r * 1.05;
    for (let n = count(heli ? WASH_RATE : GUST_RATE, dt); n > 0; n--) {
      const a = rand() * TAU, d = r * rnd(.55, 1.05), s = rnd(28, 50);
      const p = add('wash', u.x + Math.cos(a) * d, gy + Math.sin(a) * d * .35, WASH.life * rnd(.8, 1.2), rnd(2.5, 4), 0xd8d0bc);
      if (!p) return;
      p.vx = Math.cos(a) * s; p.vy = Math.sin(a) * s * .35; p.drag = 2.2; p.rot = rand() * TAU; p.vrot = rnd(-.5, .5);
    }
  }

  // Flacher Ring am Boden (Waten, Fontäne): wächst von WADE.R0 · r auf WADE.R1 · r, Deckkraft a0
  function wadeRing(x, y, r, life, a0) { const p = add('wade', x, y, life, r, WADE.COL); if (p) p.a0 = a0; return p; }
  // Fontäne im Wasser (statt Glut, Rauch und Krater): Säule aus Tropfen, Gischt, zwei Ringe
  function fountain(x, y, R) {
    const F = FOUNTAIN, k = .7 + Math.min(R, 120) / 150;
    // Tropfen (weiß und kräftig blau, damit sie auf dem Wasser lesbar sind), fliegen hoch und fallen zurück
    for (let i = 0; i < F.drops; i++) {
      const p = add('drop', x + rnd(-.15, .15) * R, y, rnd(.6, .9), rnd(2, 3.6), i % 3 ? F.foam : F.col); if (!p) break;
      p.vx = rnd(-1, 1) * R * .9; p.vy = -rnd(150, 290) * k; p.ay = 560;
    }
    // Säule: weiße Gischtballen übereinander, steigen und sinken zurück
    for (let i = 0; i < F.column; i++) {
      const p = add('spray', x + rnd(-.08, .08) * R, y - i * R * .12, rnd(.55, .75), Math.max(4, R * (.24 - i * .025)), F.foam); if (!p) break;
      p.vy = -(60 + i * 45) * k; p.ay = 260; p.drag = 1;
    }
    for (let i = 0; i < F.spray; i++) { const p = add('spray', x + rnd(-.35, .35) * R, y - rnd(2, 8), rnd(.5, .7), Math.max(4, R * rnd(.18, .26)), F.foam); if (!p) break; p.vx = rnd(-30, 30); p.vy = -rnd(20, 40); p.drag = 2; }
    wadeRing(x, y, R * .5, .8, .8); wadeRing(x, y, R * .3, 1.1, .6);
  }
  // Explosion: Bodenlicht, heller Kern, Glut (Feuer: Flammen), Rauch, Krater, Wackeln; im Wasser die Fontäne
  function explosion(key, x, y, R, fire, smokeLife, water = false) {
    shake = Math.max(shake, blastShake(R));
    if (!water) crater(x, y, R);
    if (!take(key)) return;
    if (lightLive < LIGHT_LIVE_MAX && add('light', x, y, LIGHT_T, LIGHT_RMUL * R)) lightLive++;
    add('core', x, y, .14, Math.max(4, R * .4));
    if (water) { fountain(x, y, R); return; }
    if (R >= 16) add('wave', x, y, BLAST_FX.RING_T, R * BLAST_FX.RING, OUTLINE);
    if (!fire) for (let i = 0; i < BLAST_FX.CLODS; i++) {
      const a = -Math.PI / 2 + rnd(-1.1, 1.1), sp = rnd(80, 160) * (.7 + Math.min(R, 120) / 200);
      const p = add('dot', x + rnd(-3, 3), y, rnd(.45, .7), rnd(1.4, 2.4), BLAST_FX.CLOD_COL); if (!p) break;
      p.vx = Math.cos(a) * sp; p.vy = Math.sin(a) * sp; p.ay = 420;
    }
    const n = emberCount(R);
    for (let i = 0; i < n; i++) {
      const a = rand() * TAU, s = rnd(30, 170) * (.7 + Math.min(R, 120) / 200);
      const p = add(fire ? 'fire' : 'ember', x, y, rnd(.3, .6), rnd(3, 7)); if (!p) break;
      p.vx = Math.cos(a) * s; p.vy = Math.sin(a) * s; p.drag = DRAG;
    }
    const ns = fire ? 3 : 6;
    for (let i = 0; i < ns; i++) {
      const a = (i / ns) * TAU + rnd(-.4, .4), d = rnd(.1, .45) * R;
      puff('smoke', x + Math.cos(a) * d, y + Math.sin(a) * d * .6, smokeLife, Math.max(5, rnd(.17, .27) * R));
    }
  }

  // Effekt einer Fähigkeit (siehe ABILITY_FX)
  function wave(x, y, R, life, col) { add('wave', x, y, life, R, col); }
  // Vampir und Ghul (vamp-Ereignis, abilities.js; siehe VAMP_FX)
  function vamp(e) {
    const x = e.x, y = e.y - (e.z || 0), F = VAMP_FX;
    switch (e.k) {
      case 'bat':
        for (let i = 0; i < F.batWisps; i++) wisp(x + rnd(-7, 7), y - rnd(2, 14), rnd(3, 4.5), F.batSmoke);
        for (let i = 0; i < F.batBits; i++) {
          const a = rand() * TAU, s = rnd(40, 90), p = add('dot', x, y - 8, rnd(.3, .5), rnd(1.2, 2), F.batDark); if (!p) break;
          p.vx = Math.cos(a) * s; p.vy = Math.sin(a) * s * .7 - 20; p.drag = 3;
        }
        break;
      case 'rise':
        decal(x, e.y + 4, 9, F.riseSoil, .16);
        for (let i = 0; i < F.riseClods; i++) {
          const p = add('dot', x + rnd(-6, 6), e.y + rnd(-2, 3), rnd(.4, .6), rnd(1.3, 2.3), i % 2 ? F.riseClod : 0x5e5242); if (!p) break;
          p.vx = rnd(-35, 35); p.vy = -rnd(60, 120); p.ay = 380;
        }
        for (let i = 0; i < F.riseWisps; i++) wisp(x + rnd(-6, 6), e.y - rnd(0, 8), rnd(2.6, 3.8), F.riseMist);
        break;
      case 'crumble':
        for (let i = 0; i < F.dust; i++) puff('dust', x + rnd(-6, 6), y + rnd(-6, 4), DUST.life * rnd(.9, 1.2), rnd(3.5, 5.5));
        for (let i = 0; i < F.bits; i++) {
          const p = add('dot', x + rnd(-5, 5), y - rnd(2, 12), rnd(.4, .6), rnd(1.2, 2), F.bitCol); if (!p) break;
          p.vx = rnd(-25, 25); p.vy = -rnd(10, 40); p.ay = 300;
        }
        break;
    }
  }
  // Kreaturen (creature-Ereignis, Task 6; siehe CREATURE_FX)
  function creature(e) {
    const x = e.x, y = e.y - (e.z || 0), F = CREATURE_FX, R = e.R > 0 ? e.R : 30;
    switch (e.k) {
      case 'boulder':
        if (e.water) { fountain(x, e.y, R); break; }   // Nachtrag 7, #48
        crater(x, e.y, R * .8);
        wave(x, e.y, R * 1.2, .45, 0xb8a98a);
        for (let i = 0; i < 7; i++) { const a = i / 7 * TAU + rnd(-.3, .3), d = R * rnd(.35, .8); puff('dust', x + Math.cos(a) * d, e.y + Math.sin(a) * d * .6, DUST.life, rnd(4.5, 7)); }
        for (let i = 0; i < 6; i++) {
          const a = rand() * TAU, s = rnd(50, 120), p = add('dot', x, e.y - 3, rnd(.35, .55), rnd(1.3, 2.4), i % 2 ? F.rock : F.rockDark); if (!p) break;
          p.vx = Math.cos(a) * s; p.vy = Math.sin(a) * s * .5 - rnd(60, 110); p.ay = 420;
        }
        break;
      case 'frog': case 'unfrog':
        for (let i = 0; i < 5; i++) wisp(x + rnd(-7, 7), y - rnd(0, 12), rnd(3, 4.5), F.frogPuff);
        add('ring', x, y - 4, .35, 14, F.hex);
        for (let i = 0; i < 6; i++) {
          const a = rand() * TAU, s = rnd(30, 70), p = add('spark', x, y - 6, rnd(.3, .5), rnd(.9, 1.4)); if (!p) break;
          p.vx = Math.cos(a) * s; p.vy = Math.sin(a) * s - 20; p.drag = 2;
        }
        break;
      case 'curse': {
        const tx = e.tx, ty = e.ty - (e.tz || 0);
        if (Number.isFinite(tx) && Number.isFinite(ty)) {
          seg('gust', x, y, tx, ty, 2.2, .35, F.hex);
          for (let i = 0; i < 5; i++) { const q = rand(), p = add('dot', x + (tx - x) * q, y + (ty - y) * q, rnd(.3, .5), rnd(1, 1.8), F.hex); if (!p) break; p.vy = -rnd(10, 30); }
        }
        add('ring', x, y, .3, 9, F.hexDark);
        break;
      }
      case 'hexhit':
        for (let i = 0; i < 4; i++) {
          const a = rand() * TAU, s = rnd(30, 60), p = add('dot', x, y - 4, rnd(.25, .4), rnd(1, 1.7), i % 2 ? F.hex : F.hexDark); if (!p) break;
          p.vx = Math.cos(a) * s; p.vy = Math.sin(a) * s; p.drag = 3;
        }
        break;
      case 'ash':
        decal(x, e.y + 3, 9, F.scorch, .16);
        for (let i = 0; i < 8; i++) { const p = add('flame', x + rnd(-6, 6), y + rnd(-6, 4), rnd(.3, .5), rnd(2.5, 4)); if (!p) break; p.vx = rnd(-20, 20); p.vy = -rnd(30, 60); p.drag = 1.5; }
        for (let i = 0; i < 6; i++) { const a = rand() * TAU, s = rnd(30, 80), p = add('ember', x, y, rnd(.4, .7), rnd(1.5, 2.5)); if (!p) break; p.vx = Math.cos(a) * s; p.vy = Math.sin(a) * s - 20; p.ay = 120; }
        for (let i = 0; i < 2; i++) puff('smoke', x + rnd(-4, 4), y - rnd(0, 6), SMOKE.life * .5, rnd(4, 6));
        break;
      case 'rise':
        wave(x, e.y, 34, .45, 0xff8a3d);
        for (let i = 0; i < 12; i++) { const p = add('flame', x + rnd(-8, 8), e.y - rnd(0, 6), rnd(.35, .6), rnd(3, 5)); if (!p) break; p.vx = rnd(-25, 25); p.vy = -rnd(60, 120); p.drag = 1.2; }
        for (let i = 0; i < 8; i++) { const a = rand() * TAU, s = rnd(60, 120), p = add('spark', x, e.y - 8, rnd(.3, .6), rnd(1, 1.6)); if (!p) break; p.vx = Math.cos(a) * s; p.vy = Math.sin(a) * s - 50; p.ay = 160; p.drag = 1.5; }
        if (lightLive < LIGHT_LIVE_MAX && add('light', x, e.y, LIGHT_T, 40)) lightLive++;
        break;
      case 'trail':
        decal(x + rnd(-3, 3), e.y + rnd(-2, 2), 5, F.scorch, .08);
        for (let i = 0; i < 3; i++) { const p = add('flame', x + rnd(-6, 6), e.y + rnd(-3, 3), rnd(.3, .5), rnd(2, 3.2)); if (!p) break; p.vy = -rnd(20, 40); p.drag = 1; }
        { const p = add('ember', x, y + 4, rnd(.3, .5), rnd(1.3, 2)); if (p) { p.vx = rnd(-15, 15); p.vy = rnd(10, 30); p.ay = 60; } }
        break;
      case 'aura':
        for (let i = 0; i < 6; i++) {
          const a = i / 6 * TAU + rnd(-.3, .3), d = R * rnd(.25, .6);
          const p = add('dot', x + Math.cos(a) * d, e.y + Math.sin(a) * d * .6 - 6, rnd(.5, .8), rnd(1.2, 1.8), F.rainbow[i % 6]); if (!p) break;
          p.vy = -rnd(16, 30);
        }
        break;
    }
  }
  function ability(e) {
    const z = e.z || 0, x = e.x, y = e.y - z, R = e.R > 0 ? e.R : 30;
    switch (e.k) {
      case 'heal':
        wave(x, e.y, R, ABILITY_FX.waveT, WAVE_COL.heal);
        for (let i = 0; i < 6; i++) {
          const a = i / 6 * TAU + rnd(-.3, .3), d = R * rnd(.35, .7);
          const p = add('plus', x + Math.cos(a) * d, e.y + Math.sin(a) * d * .6 - 6, rnd(.5, .75), rnd(3.5, 5)); if (!p) break;
          p.vy = -rnd(22, 34);
        }
        break;
      case 'roar':
        wave(x, e.y, R, .4, WAVE_COL.roar);
        for (let i = 0; i < ABILITY_FX.shouts; i++) {
          const a = i / ABILITY_FX.shouts * TAU + rnd(-.15, .15), s = rnd(110, 150);
          const p = add('shout', x + Math.cos(a) * 16, y - 8 + Math.sin(a) * 12, .35, 5, OUTLINE); if (!p) break;
          p.vx = Math.cos(a) * s; p.vy = Math.sin(a) * s * .7; p.drag = 3; p.rot = Math.atan2(Math.sin(a) * .7, Math.cos(a));
        }
        break;
      // König (abilities.KING): Aura als leiser goldener Ring, Schlachtruf als kräftige Welle mit Funken, Königsmord grau
      case 'kingAura': wave(x, e.y, R, 1.1, WAVE_COL.king); break;
      case 'kingCry': {
        wave(x, e.y, R, .7, WAVE_COL.king);
        for (let i = 0; i < 8; i++) {
          const a = i / 8 * TAU + rnd(-.2, .2), s = rnd(120, 160);
          const p = add('shout', x + Math.cos(a) * 14, y - 10 + Math.sin(a) * 10, .4, 5, WAVE_COL.king); if (!p) break;
          p.vx = Math.cos(a) * s; p.vy = Math.sin(a) * s * .7; p.drag = 3; p.rot = Math.atan2(Math.sin(a) * .7, Math.cos(a));
        }
        break;
      }
      case 'kingFall': wave(x, e.y, R, .9, WAVE_COL.kingFall); break;
      // Stinktier (abilities.STINK): grüngelbe Wolke aus großen, langsam wabernden Puffs
      case 'stink': {
        for (let i = 0; i < 14; i++) {
          const a = rand() * TAU, d = R * Math.sqrt(rand()) * .85;
          const q = add('dust', x + Math.cos(a) * d, e.y + Math.sin(a) * d * .6 - 4, (e.T || 2) * rnd(.8, 1.1), rnd(10, 18), STINK_CLOUD); if (!q) break;
          q.vx = rnd(-5, 5); q.vy = -rnd(2, 6); q.rot = rand() * TAU; q.vrot = rnd(-.4, .4);
        }
        for (let i = 0; i < 8; i++) {
          const a = rand() * TAU, d = R * Math.sqrt(rand()) * .8;
          const p = add('dot', x + Math.cos(a) * d, e.y + Math.sin(a) * d * .6 - 6, (e.T || 2) * rnd(.6, 1), rnd(3, 5), STINK_COL); if (!p) break;
          p.vx = rnd(-6, 6); p.vy = -rnd(4, 10); p.drag = 1;
        }
        break;
      }
      // Trommler (abilities.DRUM): leiser Ring in Takt-Farbe und zwei Noten
      case 'drum': {
        wave(x, e.y, R, .8, WAVE_COL.king);
        const face = e.face < 0 ? -1 : 1;
        for (let i = 0; i < 2; i++) {
          const p = add('note', x + face * rnd(2, 8), y - 8 - i * 5, rnd(.6, .8), rnd(4.5, 5.5), OUTLINE); if (!p) break;
          p.vx = face * rnd(6, 14); p.vy = -rnd(22, 32); p.rot = rand() * TAU;
        }
        break;
      }
      // Schildstoß der Römer (combat.SHOVE): kleiner Staubring und Funken am Schild
      case 'shove': {
        wave(x, e.y, R * 2.2, .3, WAVE_COL.roar);
        const nx = e.nx || 0, ny = e.ny || 0;
        for (let i = 0; i < 5; i++) {
          const a = Math.atan2(ny, nx) + Math.PI + rnd(-1, 1), s = rnd(60, 110);
          const p = add('spark', x - nx * R, y - ny * R - 4, rnd(.2, .35), rnd(1, 1.4)); if (!p) break;
          p.vx = Math.cos(a) * s; p.vy = Math.sin(a) * s - 20; p.ay = 160; p.drag = 2;
        }
        break;
      }
      // Pikenier (abilities.PIKE): Funken an der Pikenspitze, wo der Ansturm abprallt
      case 'pike': {
        const nx = e.nx || 0, ny = e.ny || 0, tx = x + nx * R * 2.6, ty = y + ny * R * 2.6 - 4;
        for (let i = 0; i < 8; i++) {
          const a = Math.atan2(ny, nx) + Math.PI + rnd(-1, 1), s = rnd(80, 150);
          const p = add('spark', tx, ty, rnd(.25, .45), rnd(1, 1.6)); if (!p) break;
          p.vx = Math.cos(a) * s; p.vy = Math.sin(a) * s - 30; p.ay = 160; p.drag = 2;
        }
        break;
      }
      case 'howl': {
        wave(x, e.y, R, .6, WAVE_COL.howl);
        const face = e.face < 0 ? -1 : 1;
        for (let i = 0; i < ABILITY_FX.notes; i++) {
          const p = add('note', x + face * rnd(4, 10), y - 4 - i * 5, rnd(.8, .95), rnd(5, 6.5), OUTLINE); if (!p) break;
          p.vx = face * rnd(10, 22); p.vy = -rnd(28, 40); p.rot = rand() * TAU;
        }
        break;
      }
      case 'spook':
        wave(x, y, Math.max(18, R * 2.6), .45, WAVE_COL.spook);
        for (let i = 0; i < 3; i++) wisp(x + rnd(-6, 6), y - rnd(0, 8), rnd(2.5, 3.5), 0xdde3f0);
        break;
      case 'ram': {
        add('ring', x, e.y, .3, Math.max(16, R * 1.2), OUTLINE);
        const nx = e.nx || 0, ny = e.ny || 0;
        for (let i = 0; i < 4; i++) puff('dust', x - nx * R * rnd(.8, 1.3) + rnd(-5, 5), e.y - ny * R + rnd(-3, 3), DUST.life, rnd(4, 6));
        break;
      }
      case 'dive':
        wave(x, e.y, R, ABILITY_FX.waveT, WAVE_COL.dive);
        for (let i = 0; i < 10; i++) { const a = i / 10 * TAU + rnd(-.2, .2), d = R * rnd(.55, .9); puff('dust', x + Math.cos(a) * d, e.y + Math.sin(a) * d * .6, DUST.life, rnd(5, 8)); }
        break;
      default: animalFx(e, x, y, R);   // Task 5: Tiere
    }
  }
  /* --- Task 5: Tiere (abilities.js, Block "Task 5"), Budget-Art ability ---
     trample/stampede: Ring und Staubwolken hinter dem Ansturm (Richtung nx, ny); beat (Brustklopfen): braune Welle bis R
     und Rufstriche nach vorn; snap (Packen): heller Ring am Opfer und Spritzer; throw: Wirbelstriche am Abwurf; thrown:
     Staubring beim Aufprall; swoop: helle Striche beim Herabstoßen; swoopHit: Ring und Federstaub am Treffer. */
  function animalFx(e, x, y, R) {
    const nx = e.nx || 0, ny = e.ny || 0;
    switch (e.k) {
      case 'trample': case 'stampede': {
        add('ring', x, e.y, .3, Math.max(16, R * (e.k === 'trample' ? 1.3 : .6)), OUTLINE);
        const n = e.k === 'trample' ? 6 : 8, B = e.k === 'trample' ? R : 18;
        for (let i = 0; i < n; i++) puff('dust', x - nx * B * rnd(.6, 1.4) + rnd(-B * .5, B * .5), e.y - ny * B * rnd(.6, 1.2) + rnd(-4, 4), DUST.life, rnd(4, 7));
        break;
      }
      case 'beat': {
        wave(x, e.y, R, .45, WAVE_COL.roar);
        const face = e.face < 0 ? -1 : 1;
        for (let i = 0; i < 5; i++) {
          const a = (face > 0 ? 0 : Math.PI) + (i - 2) * .35, s = rnd(90, 120);
          const p = add('shout', x + Math.cos(a) * 12, y - 10 + Math.sin(a) * 8, .3, 4.5, OUTLINE); if (!p) break;
          p.vx = Math.cos(a) * s; p.vy = Math.sin(a) * s * .7; p.drag = 3; p.rot = Math.atan2(Math.sin(a) * .7, Math.cos(a));
        }
        break;
      }
      case 'snap':
        add('ring', x, e.y, .25, Math.max(10, R * 1.4), 0xf4f4f6);
        for (let i = 0; i < 4; i++) { const p = add('spark', x + rnd(-4, 4), y - 4, .35, rnd(1.5, 2.5), 0xbfe7f5); if (!p) break; p.vx = rnd(-40, 40); p.vy = -rnd(40, 80); p.ay = 300; }
        break;
      case 'throw':
        for (let i = 0; i < 3; i++) { const p = add('shout', x - nx * (8 + i * 6), y - 6 - ny * (8 + i * 6), .3, 4, OUTLINE); if (!p) break; p.rot = Math.atan2(ny, nx); }
        break;
      case 'thrown':
        add('ring', x, e.y, .3, R, OUTLINE);
        for (let i = 0; i < 6; i++) { const a = i / 6 * TAU, d = R * rnd(.4, .8); puff('dust', x + Math.cos(a) * d, e.y + Math.sin(a) * d * .6, DUST.life, rnd(3.5, 6)); }
        break;
      case 'swoop':
        for (let i = 0; i < 3; i++) { const p = add('shout', x + rnd(-6, 6), y - 4 + i * 4, .3, 5, 0xffffff); if (!p) break; p.vy = 40; p.rot = Math.PI / 2; }
        break;
      case 'swoopHit':
        add('ring', x, e.y, .25, Math.max(10, R * 1.5), OUTLINE);
        for (let i = 0; i < 4; i++) puff('dust', x + rnd(-6, 6), e.y + rnd(-3, 3), DUST.life * .7, rnd(3, 4.5));
        break;
      default: eraFx(e, x, y, R, nx, ny);
    }
  }
  /* --- Schrottplatz und Urzeit (abilities.js) ---
     short (Kurzschluss im Wasser) und domeHit: Funken; domeBreak: blauer Ring und Splitter; build: Funken und Ring am
     neuen Minibot; wreck: Schrottteile; magnet: blaue Welle; grow/hatch: Staub, Schalensplitter; pounce: Staub hinter
     dem Sprung; herbs: grüne Blättchen; tail: Ring in Blickrichtung. */
  function sparks(x, y, n, s0, s1) {
    for (let i = 0; i < n; i++) {
      const a = rand() * TAU, s = rnd(s0, s1), p = add('zap', x, y, rnd(.15, .3), rnd(.8, 1.3)); if (!p) break;
      p.vx = Math.cos(a) * s; p.vy = Math.sin(a) * s - 20; p.drag = 3;
    }
  }
  function bits(x, y, n, cols, s0, s1, up) {
    for (let i = 0; i < n; i++) {
      const a = rand() * TAU, s = rnd(s0, s1), p = add('dot', x, y, rnd(.35, .6), rnd(1.2, 2.4), cols[i % cols.length]); if (!p) break;
      p.vx = Math.cos(a) * s; p.vy = Math.sin(a) * s * .5 - rnd(up * .6, up); p.ay = 420;
    }
  }
  function eraFx(e, x, y, R, nx, ny) {
    switch (e.k) {
      case 'short': sparks(x, y - 6, 7, 40, 100); add('ring', x, e.y, .25, R * 1.4, 0x7fd8ff); break;
      case 'domeHit': sparks(x, y, 4, 30, 80); add('flash', x, y, .08, 3.5); break;
      case 'domeBreak':
        wave(x, e.y, R, .45, 0x5fb8e8);
        for (let i = 0; i < 10; i++) {
          const a = i / 10 * TAU, p = add('shard', x + Math.cos(a) * R * .8, e.y - 6 + Math.sin(a) * R * .45, rnd(.35, .55), rnd(3, 5), 0x9fdcff); if (!p) break;
          p.vx = Math.cos(a) * rnd(30, 70); p.vy = Math.sin(a) * 30 - rnd(30, 60); p.ay = 300; p.rot = a;
        }
        break;
      case 'build': sparks(x, y - 6, 6, 30, 80); add('ring', x, e.y, .3, 14, OUTLINE); break;
      case 'wreck': bits(x, e.y - 6, 12, [0x6f7a8c, 0x9aa3b0, 0x4a5260], 50, 140, 160); puff('smoke', x, y - 6, SMOKE.life * .6, 8); break;
      case 'magnet': wave(x, e.y, R, .5, 0x4f7bd8); sparks(x, y - 10, 5, 30, 70); break;
      case 'grow':
        add('ring', x, e.y, .35, R * 1.6, OUTLINE);
        for (let i = 0; i < 6; i++) { const a = i / 6 * TAU, d = R * rnd(.5, .9); puff('dust', x + Math.cos(a) * d, e.y + Math.sin(a) * d * .6, DUST.life, rnd(3.5, 5.5)); }
        break;
      case 'hatch':
        bits(x, y - 6, 10, [0xf4ecd2, 0xd9cfa8, 0x9bbf6b], 40, 110, 140);
        add('ring', x, e.y, .35, R * 1.8, OUTLINE);
        break;
      case 'pounce':
        for (let i = 0; i < 4; i++) puff('dust', x - nx * R * rnd(.5, 1.2) + rnd(-4, 4), e.y - ny * R + rnd(-3, 3), DUST.life * .8, rnd(3, 5));
        break;
      case 'herbs':
        for (let i = 0; i < 5; i++) {
          const a = rand() * TAU, d = R * rnd(.1, .5), p = add('dot', x + Math.cos(a) * d, e.y + Math.sin(a) * d * .6 - 6, rnd(.5, .8), rnd(1.2, 1.8), i % 2 ? 0x3e9d4a : 0x7cc36a); if (!p) break;
          p.vy = -rnd(14, 26);
        }
        break;
      // Urzeit-Rework (25.11.): feast (Fleischbrocken und Knochen), hunt (roter Zielkreis um die Beute), paint und
      // paintCast (rote und weiße Farbtupfer), mount (Staub), stuck (Speer bleibt stecken: Splitter), tusk (Ring nach vorn)
      case 'feast':
        bits(x, y - 4, 9, [0xe5574f, 0xb83a35, 0xf3ead8], 40, 110, 130);
        add('ring', x, e.y, .3, R * 1.3, 0xe5574f);
        break;
      case 'hunt':
        add('ring', x, e.y, .6, R * 2.6, 0xff8a3d); add('ring', x, e.y, .45, R * 1.6, 0xe5574f);
        break;
      case 'paint':
        for (let i = 0; i < 5; i++) {
          const p = add('dot', x + rnd(-R, R) * .7, y - R * rnd(.4, 1.2), rnd(.4, .7), rnd(1.4, 2.2), i % 2 ? 0xf3ead8 : 0xd0452b); if (!p) break;
          p.vy = -rnd(10, 25);
        }
        break;
      case 'paintCast': wave(x, e.y, R, .5, 0xd0452b); break;
      case 'mount': for (let i = 0; i < 5; i++) puff('dust', x + rnd(-R, R), e.y + rnd(-3, 3), DUST.life * .8, rnd(3, 5)); break;
      case 'stuck': bits(x, y - 4, 5, [0xf6d2ac, 0x8a5a33], 30, 70, 80); break;
      case 'tusk': {
        const f = e.face < 0 ? -1 : 1;
        add('ring', x + f * R * .3, e.y, .35, R, OUTLINE);
        for (let i = 0; i < 6; i++) puff('dust', x + f * R * rnd(.2, .8), e.y + rnd(-6, 6), DUST.life, rnd(4, 6));
        break;
      }
      case 'tail': {
        const f = e.face < 0 ? -1 : 1;
        add('ring', x - f * R * .5, e.y, .3, R, OUTLINE);
        for (let i = 0; i < 4; i++) puff('dust', x - f * R * rnd(.4, .9), e.y + rnd(-4, 4), DUST.life * .8, rnd(3.5, 5));
        break;
      }
    }
  }

  // Strich von (x0, y0) nach (x1, y1), Breite w px (Bildteil streak: halbe Länge ≈ r, Strichbreite 9/30 · r · sy)
  function seg(k, x0, y0, x1, y1, w, life, col) {
    const L = Math.hypot(x1 - x0, y1 - y0), r = Math.max(.5, L * .5);
    const p = add(k, (x0 + x1) / 2, (y0 + y1) / 2, life, r, col); if (!p) return null;
    p.rot = Math.atan2(y1 - y0, x1 - x0); p.sy = w * 30 / (9 * r);
    return p;
  }
  // Zickzack zwischen zwei Bildschirmpunkten (Gabel: dünner, weniger gezackt, ohne weitere Gabel)
  function zigzag(x0, y0, x1, y1, fork) {
    const S = SPELL_FX, L = Math.hypot(x1 - x0, y1 - y0);
    if (L < 1) return;
    const n = Math.max(2, Math.min(14, Math.round(L / S.BOLT_SEG))), nx = -(y1 - y0) / L, ny = (x1 - x0) / L;
    const jag = Math.min(S.BOLT_JAG, L * .15) * (fork ? .6 : 1), w = fork ? .6 : 1;
    let px = x0, py = y0;
    for (let i = 1; i <= n; i++) {
      const f = i / n, o = i < n ? rnd(-1, 1) * jag : 0;
      const qx = x0 + (x1 - x0) * f + nx * o, qy = y0 + (y1 - y0) * f + ny * o;
      seg('bolt', px, py, qx, qy, S.BOLT_W * w, S.BOLT_LIFE, 0x2e64e8);
      seg('boltc', px, py, qx, qy, S.BOLT_CORE * w, S.BOLT_LIFE, 0xffffff);
      if (!fork && i > 1 && i < n && rand() < S.FORK_P * 2 / n) {
        const a = Math.atan2(y1 - y0, x1 - x0) + (rand() < .5 ? -1 : 1) * rnd(.5, 1), l = L * rnd(.15, .3);
        zigzag(qx, qy, qx + Math.cos(a) * l, qy + Math.sin(a) * l, true);
      }
      px = qx; py = qy;
    }
  }
  function spell(e) {
    switch (e.k) {
      case 'laser': {
        const x0 = e.x0, y0 = e.y0 - (e.z0 || 0), x1 = e.x1, y1 = e.y1 - (e.z1 || 0);
        seg('laser', x0, y0, x1, y1, 3.2, .16, 0xe8332a);
        seg('laser', x0, y0, x1, y1, 1.2, .16, 0xfff0e8);
        add('flash', x1, y1, .08, 3);
        break;
      }
      case 'bolt': {
        const x1 = e.x1, y1 = e.y1 - (e.z1 || 0);
        zigzag(e.x0, e.y0 - (e.z0 || 0), x1, y1, false);
        add('flash', x1, y1, .1, 4.5);
        for (let i = 0; i < 5; i++) {
          const a = rand() * TAU, s = rnd(40, 110), p = add('zap', x1, y1, rnd(.15, .3), rnd(.8, 1.3)); if (!p) break;
          p.vx = Math.cos(a) * s; p.vy = Math.sin(a) * s - 20; p.drag = 3;
        }
        shake = Math.max(shake, 1.2);
        break;
      }
      case 'wind': {
        const nx = e.nx || 1, ny = e.ny || 0, base = Math.atan2(ny, nx), R = e.R > 0 ? e.R : WIND.R, half = WIND.ANGLE / 2;
        for (let i = 0; i < SPELL_FX.GUST_N; i++) {
          const a = base + rnd(-half, half), d0 = rnd(8, 26), s = rnd(1.6, 2.6) * R;
          const p = add('gust', e.x + Math.cos(a) * d0, e.y - 6 + Math.sin(a) * d0, rnd(.38, .5), rnd(6, 10), i % 3 ? 0x6f95ad : 0x9fbccd);
          if (!p) break;
          p.vx = Math.cos(a) * s; p.vy = Math.sin(a) * s; p.drag = 3.2; p.rot = a; p.vrot = rnd(-.8, .8); p.sy = .5;
        }
        for (let i = 0; i < 4; i++) { const a = base + rnd(-half, half), d = R * rnd(.6, .95); puff('dust', e.x + Math.cos(a) * d, e.y + Math.sin(a) * d * .7, DUST.life, rnd(4, 6)); }
        break;
      }
      case 'wall': {
        const L = e.L || 30, n = 6;
        for (let i = 0; i < n; i++) {
          const s = (i / (n - 1) * 2 - 1) * L;
          puff('dust', e.x + e.px * s + rnd(-3, 3), e.y + e.py * s + rnd(-2, 2), DUST.life, rnd(4, 6.5));
          const p = add('dot', e.x + e.px * s, e.y + e.py * s - 4, rnd(.4, .6), rnd(1.4, 2.4), 0x8d929c); if (!p) break;
          p.vx = rnd(-30, 30); p.vy = -rnd(70, 130); p.ay = 420;
        }
        break;
      }
      case 'channel': wave(e.x, e.y, METEOR.R, .45, 0xe5574f); break;
      case 'meteor': {
        const R = e.R > 0 ? e.R : METEOR.R;
        wave(e.x, e.y, R * 1.4, .6, 0xb8a98a);
        decal(e.x, e.y, R * .55, ASH, .16);
        for (let i = 0; i < 14; i++) { const a = i / 14 * TAU + rnd(-.2, .2), d = R * rnd(.6, 1); puff('dust', e.x + Math.cos(a) * d, e.y + Math.sin(a) * d * .6, DUST.life * 1.3, rnd(6, 9)); }
        for (let i = 0; i < 12; i++) {
          const a = rand() * TAU, s = rnd(80, 200), p = add('dot', e.x, e.y - 4, rnd(.5, .8), rnd(1.8, 3.2), i % 2 ? 0x5a4a44 : 0x8d929c); if (!p) break;
          p.vx = Math.cos(a) * s; p.vy = Math.sin(a) * s * .6 - rnd(120, 220); p.ay = 520;
        }
        for (let i = 0; i < 16; i++) {
          const a = rand() * TAU, s = rnd(120, 260), p = add('spark', e.x, e.y - 6, rnd(.4, .7), rnd(1.2, 1.8)); if (!p) break;
          p.vx = Math.cos(a) * s; p.vy = Math.sin(a) * s * .7 - 60; p.ay = 240; p.drag = 1.2;
        }
        break;
      }
      case 'fizzle':
        for (let i = 0; i < 3; i++) puff('smoke', e.x + rnd(-6, 6), e.y + rnd(-4, 4), SMOKE.life * .4, rnd(4, 6));
        for (let i = 0; i < 6; i++) { const p = add('mote', e.x + rnd(-6, 6), e.y, rnd(.4, .7), rnd(.8, 1.2)); if (!p) break; p.vx = rnd(-30, 30); p.vy = rnd(-10, 20); p.ay = 160; }
        break;
    }
  }

  // Meteor-Kanal eines Bilds (siehe SPELL_FX); per: je Bild neu gesetztes Teil mit Deckkraft a0
  function per(k, x, y, r, col, a0, dt) { const p = add(k, x, y, dt * PER_LIFE, r, col); if (p) { p.a0 = a0; p.hold = true; } return p; }
  function castFx(c, dt) {
    const S = SPELL_FX, M = METEOR, fall0 = M.CHANNEL - S.FALL, t = c.t, ramp = Math.min(1, t / .25);
    per('mark', c.x, c.y, M.R, 0xe5574f, .2 + .45 * Math.min(1, t / M.CHANNEL), dt);
    const beamA = ramp * (t < fall0 ? 1 : Math.max(0, 1 - (t - fall0) / (S.FALL * .5)));
    const m = c.m;
    for (let i = 0; i < m.length && i < M.MAX_M; i++) {
      const v = m[i];
      if (!v.alive || v.chanId !== c.id || beamA <= .01) continue;
      // Stabspitze (rig.js magier, angehoben um pose.CHANNEL_LIFT)
      const face = v.face < 0 ? -1 : 1, r = v.T.r, tx = v.x + face * r * 1.08, ty = v.y - (v.z || 0) - r * (1.32 + CHANNEL_LIFT);
      const b = seg('beam', tx, ty, c.sx, c.sy, S.BEAM_W, dt * PER_LIFE, 0x8a5cf0); if (b) { b.a0 = .6 * beamA; b.hold = true; }
      const bc = seg('beamc', tx, ty, c.sx, c.sy, S.BEAM_CORE, dt * PER_LIFE, 0xffffff); if (bc) { bc.a0 = .9 * beamA; bc.hold = true; }
      for (let n = count(S.MOTE_RATE, dt); n > 0; n--) {
        const life = rnd(.35, .5), p = add('mote', tx, ty, life, rnd(.9, 1.4)); if (!p) break;
        p.vx = (c.sx - tx) / life * rnd(.85, 1); p.vy = (c.sy - ty) / life * rnd(.85, 1);
      }
      per('orb', tx, ty, 2.4, 0xe6dcff, .9 * beamA, dt);
    }
    if (t < fall0) {
      // Feuerkugel am Sammelpunkt, wächst bis zum Fall
      per('orb', c.sx, c.sy, 4 + 8 * Math.min(1, t / fall0), 0xffd27a, ramp, dt);
      return;
    }
    // Fall: beschleunigt vom Sammelpunkt zum Ziel, Feuerschweif und Rauch
    const f = Math.min(1, (t - fall0) / S.FALL), e2 = f * f, hx = c.sx + (c.x - c.sx) * e2, hy = c.sy + (c.y - c.sy) * e2;
    // Schweif: zwei Striche zurück zum Sammelpunkt (orange breit, gelb schmal), dazu Flammen und Rauch
    const dl = Math.hypot(c.x - c.sx, c.y - c.sy) || 1, ux = (c.x - c.sx) / dl, uy = (c.y - c.sy) / dl, tl = S.TAIL_L * (.4 + .6 * f);
    const t1 = seg('mtrail', hx - ux * tl, hy - uy * tl, hx, hy, 11, dt * PER_LIFE, 0xff8a3d); if (t1) { t1.a0 = .55; t1.hold = true; }
    const t2 = seg('mtrail', hx - ux * tl * .7, hy - uy * tl * .7, hx, hy, 5, dt * PER_LIFE, 0xffe066); if (t2) { t2.a0 = .85; t2.hold = true; }
    for (let n = count(S.TAIL_RATE, dt); n > 0; n--) {
      const p = add('fire', hx + rnd(-5, 5), hy + rnd(-5, 5), rnd(.3, .5), rnd(4, 8)); if (!p) break;
      p.vx = rnd(-20, 20); p.vy = rnd(-30, 0); p.drag = DRAG;
    }
    if (rand() < dt * 30) puff('smoke', hx + rnd(-4, 4), hy + rnd(-4, 4), SMOKE.life * .5, rnd(4, 6));
    per('meteor', hx, hy, 13, 0xffc15a, 1, dt);
    per('mrock', hx + ux * 2, hy + uy * 2, 6, 0x5a4a44, 1, dt);
    per('mring', hx + ux * 2, hy + uy * 2, 6.3, OUTLINE, 1, dt);
  }

  // Jet-Rework (25.11., air.js): Kondensstreifen hinter beiden Flügelspitzen, Nachbrenner nach dem Überschallknall
  // (Feuer und Funken), Überschallknall (weißer Dampfkegel um den Jet, Druckwellen im Streifen am Boden, Staub, Wackeln),
  // Täuschkörper (glühende Funken, die nach hinten fallen). Werte JET_FX.
  function jetTrail(u, dt) {
    const sy = u.y - u.z, tx = u.x - u.hx * u.T.r * 1.6, ty = sy - u.hy * u.T.r * 1.6;
    if (rand() < dt * JET_FX.TRAIL) {
      const w = u.T.r * .7, p = add('wisp', tx - u.hy * w * rnd(-1, 1), ty + u.hx * w * rnd(-1, 1), JET_FX.TRAIL_LIFE * rnd(.8, 1.2), rnd(3.5, 5.5), 0xf4f6fa);
      if (p) { p.vx = -u.hx * 20; p.vy = -u.hy * 20; p.rot = rand() * TAU; }
    }
    if (u.ngT > 0 && rand() < dt * JET_FX.BURN) {
      const p = add('fire', tx + rnd(-2, 2), ty + rnd(-2, 2), rnd(.15, .28), rnd(3, 5.5)); if (p) { p.vx = -u.hx * 140; p.vy = -u.hy * 140; p.drag = DRAG; }
    }
  }
  function jetEvent(e) {
    const sy = e.y - (e.z || 0);
    if (e.k === 'boom') {
      shake = Math.max(shake, e.shake || 3);
      if (!take('ability')) return;
      // Dampfkegel: Ring aus weißen Wolken um die Nase, nach hinten geöffnet
      for (let i = 0; i < JET_FX.CONE; i++) {
        const a = TAU * i / JET_FX.CONE, ca = Math.cos(a), sa = Math.sin(a), R = 14;
        const p = add('wisp', e.x + (-e.hy * ca) * R - e.hx * 4, sy + (e.hx * ca) * R * .8 + sa * 7, rnd(.45, .7), rnd(6, 9), 0xffffff);
        if (p) { p.vx = -e.hx * 90 + (-e.hy * ca) * 30; p.vy = -e.hy * 90 + (e.hx * ca) * 30; p.rot = rand() * TAU; }
      }
      add('ring', e.x, sy, .45, 34, 0xffffff);
      add('flash', e.x, sy, .12, 10);
      // Druckwellen im Streifen am Boden
      for (let s = 30; s <= e.L; s += 45) {
        const gx = e.x + e.hx * s, gy = e.y + e.hy * s;
        add('wave', gx, gy, .45 + s / e.L * .2, e.W, 0xe8f0ff);
        puff('dust', gx + rnd(-e.W, e.W) * .6, gy + rnd(-6, 6), DUST.life * .8, rnd(6, 10));
      }
      return;
    }
    if (e.k === 'flare') {
      if (!take('misc')) return;
      for (let i = 0; i < JET_FX.FLARES; i++) {
        const side = i % 2 ? 1 : -1, p = add('spark', e.x - e.hx * 8, sy - e.hy * 8, rnd(.8, 1.2), rnd(2.2, 3.2)); if (!p) break;
        p.vx = -e.hx * rnd(60, 120) - e.hy * side * rnd(40, 90); p.vy = -e.hy * rnd(60, 120) + e.hx * side * rnd(40, 90) + 10; p.ay = 60; p.drag = 1.2;
      }
      add('flash', e.x, sy, .15, 7);
    }
  }

  function event(e) {
    switch (e.type) {
      case 'blast': {
        for (let i = 0; i < crashPts.length; i += 2) if (Math.abs(crashPts[i] - e.x) < 1 && Math.abs(crashPts[i + 1] - e.y) < 1) return;
        explosion('blast', e.x, e.y, e.R, e.kind === 'fire', SMOKE.life, !!e.water);
        if (inWood(e.x, e.y, 0)) coverLeaves(e.x, e.y, 8, 90);
        return;
      }
      case 'crash': {
        // Heli: combat.crash zündet danach selbst einen blast am selben Ort; der zählt hier nicht noch einmal
        const R = e.kind === 'heli' ? HELI_CRASH_R : e.kind === 'drache' ? DRAGON_CRASH_R : 40;
        if (crashPts.length < 16) crashPts.push(e.x, e.y);
        if (!take('crash')) { shake = Math.max(shake, blastShake(R)); return; }
        explosion('blast', e.x, e.y, R, false, SMOKE.life * CRASH_SMOKE_MUL);
        dots(e.x, e.y, 10, 90, .6, 2, 4, 0x9aa0aa);
        return;
      }
      case 'jetfx': jetEvent(e); break;
      case 'shot': {
        if (e.kind === 'breath') { if (take('jet')) jet(e); break; }
        const G = GUN_FX[e.ut + ':' + e.kind] || GUN_FX[e.kind];
        if (!G || !take('shot')) break;
        // Flieger schießen aus ihrer Höhe (wie pose.projScreen am Start der Bahn)
        const y = e.y - ((e.z || 0) > MUZZLE_Z ? e.z - MUZZLE_Z : 0), face = e.face < 0 ? -1 : 1;
        if (e.mg) { mgFire(e, y, face); break; }
        muzzle(e, y, face, G);
        if (e.kind === 'shell') for (let i = 0; i < 3; i++) puff('smoke', e.x + face * rnd(5, 12), y + rnd(-3, 3), SMOKE.life * .5, rnd(4, 6));
        break;
      }
      case 'land': {
        const d = landDust(e.impact, LD);
        if (!d.n || !take('land')) break;
        for (let i = 0; i < d.n; i++) puff('dust', e.x + rnd(-1, 1) * d.r * 1.2, e.y + rnd(-.3, .5) * d.r, DUST.life * rnd(.8, 1.1), d.r * rnd(.7, 1.1));
        break;
      }
      case 'splash': {
        if (!take('splash')) break;
        for (let i = 0; i < 10; i++) {
          const p = add('drop', e.x, e.y, rnd(.35, .55), rnd(1.4, 2.6), WATER); if (!p) break;
          const a = rnd(-.9, .9);
          p.vx = Math.sin(a) * rnd(40, 90); p.vy = -rnd(70, 150); p.ay = 420;
        }
        add('ring', e.x, e.y, .4, 14, WATER);
        break;
      }
      // Lama-Spucke trifft: kleine weiße Spritzer
      case 'spit':
        if (!take('misc')) break;
        for (let i = 0; i < 4; i++) { const p = add('dot', e.x + rnd(-3, 3), e.y + rnd(-3, 3), rnd(.25, .4), rnd(1.3, 2), 0xe8f2f7); if (!p) break; p.vx = rnd(-40, 40); p.vy = -rnd(10, 50); p.ay = 200; }
        break;
      // Synergie (synergy.js) ausgelöst: kleine Funken in der Farbe der Synergie steigen vom Ziel auf
      case 'syn': {
        if (!take('misc')) break;
        const c = SYN_COL[e.k] || 0xffffff;
        for (let i = 0; i < 5; i++) { const p = add('dot', e.x + rnd(-5, 5), e.y - e.z + rnd(-4, 2), rnd(.35, .55), rnd(1.6, 2.4), c); if (!p) break; p.vx = rnd(-25, 25); p.vy = -rnd(40, 80); p.drag = 1.5; }
        break;
      }
      // Waldbrand (wildfire.js): je brennender Zelle ein paar Flammen, gegen Ende Rauch; beim Ausbrennen ein Rußfleck
      case 'blaze': {
        if (!take('misc')) break;
        // wenige große, gezeichnete Zungen statt vieler Punkte; je Zelle nur jedes dritte Mal
        if (rand() < (e.t > .25 ? .36 : .2)) { const p = add('flame', e.x + rnd(-5, 5), e.y + rnd(-6, 3), rnd(.5, .8), rnd(4.6, 8)); if (p) { p.vx = rnd(-5, 5); p.vy = -rnd(14, 26); p.drag = 1; } }
        if (e.t < .5 && rand() < .5) wisp(e.x + rnd(-4, 4), e.y - 8, rnd(3, 4.5), 0x6f6a66);
        break;
      }
      case 'terrain':
        // Asche einer in Lava versunkenen Leiche: dunkler Fleck und Zischen (Dampfwölkchen wie bei extinguish,
        // Ton über audio.eventSound); andere terrain-Ereignisse gehen ans Gelände
        if (e.kind === 'ash') {
          decal(e.x, e.y, 9, ASH, .14);
          if (take('misc')) steam(e.x, e.y);
        }
        break;
      case 'death': {
        const T = UNITS[e.unitType]; if (!T) break;
        // aufgestanden als Ghul oder zerfallen (vamp-Ereignis zeigt das): kein Seelchen, kein Fleck
        if (e.ghoul || e.crumble) break;
        if (!take('death')) break;
        const col = e.team && TEAMS[e.team] ? TEAMS[e.team].c : T.col;   // Farbe der Mannschaft, nicht der Grundfigur
        const y = e.y - (e.z || 0);   // Flieger sterben in ihrer Höhe
        decal(e.x, e.y + T.r * .7, T.r * 1.1, shade(col, -.25), .13);
        dots(e.x, y, 5, 60, .5, 1.5, 3.5, colorNum(col));
        const p = add('soul', e.x, y - T.r, 1.3, Math.min(9, T.r * .7 + 2));
        if (p) { p.vx = rnd(-8, 8); p.vy = -28; }
        break;
      }
      case 'hit':
        if (COVER_HITS.has(e.kind) && inWood(e.x, e.y, e.z)) coverLeaves(e.x, e.y, 6, 60);
        if (e.kind === 'bullet' && take('impact')) bulletHit(e);
        else if ((e.kind === 'arrow' || e.kind === 'pilum' || e.kind === 'firearrow' || e.kind === 'rock') && take('impact')) {
          // Pfeil im Ziel: zwei Holzsplitter
          for (let i = 0; i < 2; i++) { const p = add('dot', e.x + rnd(-2, 2), e.y - 6, rnd(.25, .4), rnd(.8, 1.2), e.kind === 'rock' ? 0x9a9488 : 0xa5692f); if (!p) break; p.vx = rnd(-40, 40); p.vy = -rnd(30, 70); p.ay = 260; }
        }
        if (e.flank && take('misc')) { const p = add('dot', e.x, e.y - 10, .35, 2.6, 0xffb800); if (p) { p.vx = rnd(-20, 20); p.vy = -40; p.drag = DRAG; } }
        break;
      case 'block': {
        if (!take('misc')) break;
        const a = e.a || 0, ca = Math.cos(a), sa = Math.sin(a);
        const g = add('glint', e.x, e.y, .14, 4.5); if (g) g.rot = a + Math.PI / 2;
        for (let i = 0; i < BLOCK_FX.sparks; i++) {
          const b = a + rnd(-.6, .6), s = rnd(BLOCK_FX.sparkV[0], BLOCK_FX.sparkV[1]);
          const p = add('spark', e.x, e.y, rnd(.15, .28), rnd(.9, 1.3)); if (!p) break;
          p.vx = Math.cos(b) * s; p.vy = Math.sin(b) * s - 30; p.ay = 220; p.drag = 2;
        }
        const s = rnd(BLOCK_FX.shardV[0], BLOCK_FX.shardV[1]);
        const p = add('shard', e.x, e.y, .45, 2.4, SHARD_COL[e.kind] || SHARD_COL.arrow);
        if (p) { p.vx = ca * s; p.vy = sa * s - BLOCK_FX.shardUp; p.ay = 380; p.drag = 1; p.rot = a; p.vrot = (rand() < .5 ? -1 : 1) * rnd(10, 18); }
        break;
      }
      case 'charge':
        if (take('misc')) add('ring', e.x, e.y, .25, e.wedge ? 24 : 16, OUTLINE);
        if (e.wedge && take('misc')) for (let i = 0; i < 4; i++) puff('dust', e.x + rnd(-8, 8), e.y + rnd(-4, 6), DUST.life, rnd(4, 6));
        break;
      // Ausweich-Hüpfer (Nachtrag 7, #47): kleiner Staubstoß am Absprung, gegen die Sprungrichtung
      case 'dodge': if (take('misc')) for (let i = 0; i < 2; i++) { const p = add('dot', e.x - (e.nx || 0) * 4, e.y + 2, .35, rnd(1.4, 2.2), 0xcdc6b4); if (p) { p.vx = -(e.nx || 0) * rnd(20, 40) + rnd(-10, 10); p.vy = -(e.ny || 0) * rnd(10, 20) - rnd(8, 18); p.drag = DRAG; } } break;
      case 'spell': if (take('spell')) spell(e); break;
      case 'ability': if (take('ability')) ability(e); break;
      case 'vamp': if (take('ability')) vamp(e); break;
      case 'creature': if (take('ability')) creature(e); break;   // Task 6
      case 'fear': if (take('misc')) { const p = add('bang', e.x + rnd(-2, 2), e.y - (e.z || 0) - 10, .7, 7, 0xe5574f); if (p) p.vy = -14; } break;
      case 'heal': if (take('misc')) { const p = add('plus', e.x + rnd(-4, 4), e.y, .7, 5); if (p) p.vy = -30; } break;
      case 'miss':
        if (!take('misc')) break;
        if (e.kind === 'arrow' || e.kind === 'firearrow') {
          const p = add('arrow', e.x, e.y, 2.5, 8); if (p) p.rot = e.a || 0;
          // Brandpfeil: kurzes Flämmchen an der Einschlagstelle
          if (e.kind === 'firearrow') for (let i = 0; i < 2; i++) { const f = add('flame', e.x + rnd(-2, 2), e.y - rnd(0, 3), rnd(.3, .45), rnd(1.8, 2.6)); if (f) { f.vy = -rnd(20, 35); f.drag = 1; } }
        }
        // Speer: steckt schräg im Boden (Spitze nach unten, Schaft zeigt zurück zum Werfer)
        else if (e.kind === 'pilum') { const p = add('pilum', e.x, e.y, 2.5, 8), a = e.a || 0; if (p) p.rot = Math.atan2(Math.abs(Math.sin(a)) * .5 + .6, Math.cos(a)); }
        else if (e.kind === 'bullet') bulletMiss(e);
        else dots(e.x, e.y, 1, 20, .25, 1.5, 1.5, 0xb8a98a);
        break;
      case 'ignite': {
        // Stichflamme beim Anzünden
        if (!take('ignite')) break;
        const y = e.y - (e.z || 0);
        for (let i = 0; i < 4; i++) {
          const p = add('flame', e.x + rnd(-4, 4), y + rnd(-4, 2), rnd(.25, .4), rnd(2.5, 4)); if (!p) break;
          p.vx = rnd(-30, 30); p.vy = -rnd(40, 80); p.drag = 2;
        }
        break;
      }
      case 'extinguish':
        // Dampfwölkchen
        if (take('misc')) steam(e.x, e.y);
        break;
      case 'burn': if (take('misc')) { const p = add('fire', e.x + rnd(-4, 4), e.y, .4, 3); if (p) p.vy = -40; } break;
      // Gift der Bienen (combat.poison): grüne Wölkchen beim Vergiften
      case 'poison': if (take('misc')) { const y = e.y - (e.z || 0); for (let i = 0; i < 3; i++) wisp(e.x + rnd(-4, 4), y - rnd(2, 10), rnd(2, 3.5), 0x7cc243); } break;
      case 'wallHit':
        if (e.broken && take('misc')) { dots(e.x, e.y, 3, 50, .5, 1.5, 3, 0x8d929c); puff('dust', e.x, e.y, DUST.life, 5); }
        break;
    }
    // übrige Ereignisse mit Wackeln (Granatschuss, schwerer Nahkampftreffer)
    if (e.shake && e.type !== 'blast') shake = Math.max(shake, e.shake);
  }
  const LD = {};

  function consume(events) {
    for (const k in used) used[k] = 0;
    crashPts.length = 0;
    for (let i = 0; i < events.length; i++) event(events[i]);
  }

  // Partikel altern lassen (Spielzeit dt); Flugspuren: Feuerbälle glühen, Raketen ziehen Rauch
  const TR = {};
  // Fußspuren (Ideenrunde 18.11.): schwere Bodentruppen (Masse ≥ STEPS.MASS: Bär, Elefant, Panzer, Mechs, Dinos) hinterlassen
  // alle STEPS.GAP · r px einen Abdruck (abwechselnd links und rechts der Laufrichtung), als blasser Decal
  const stepAt = new WeakMap();
  function steps(u) {
    let s = stepAt.get(u);
    if (!s) { s = { x: u.x, y: u.y, side: 1 }; stepAt.set(u, s); return; }
    const dx = u.x - s.x, dy = u.y - s.y, d2 = dx * dx + dy * dy, gap = u.T.r * STEPS.GAP;
    if (d2 < gap * gap) return;
    if (d2 > 16 * gap * gap) { s.x = u.x; s.y = u.y; return; }   // geschleudert oder versetzt: keine Spur
    const d = Math.sqrt(d2), nx = -dy / d, ny = dx / d, o = u.T.r * .35 * s.side;
    decal(u.x + nx * o, u.y + u.T.r * .6 + ny * o * .5, u.T.r * STEPS.R, STEPS.COL, STEPS.A);
    s.x = u.x; s.y = u.y; s.side = -s.side;
  }
  function update(dt, world) {
    if (world && world.terr) coverW = world;
    if (world && dt > 0) {
      const proj = world.proj;
      for (let i = 0; i < proj.length; i++) {
        const p = proj[i];
        if (p.kind === 'bomb' || p.kind === 'mortar') {
          // Granate: Lunte sprüht Funken; Mörsergranate: dünner Rauchfaden (Steine der Flugsaurier: nichts)
          if (p.stone) continue;
          projScreen(p, TR);
          if (p.kind === 'bomb') { if (rand() < dt * 22) { const f = add('spark', TR.x + 2, TR.y - 4, rnd(.15, .25), rnd(.7, 1.1)); if (f) { f.vx = rnd(-25, 25); f.vy = -rnd(10, 40); f.ay = 160; } } }
          else if (rand() < dt * 14) wisp(TR.x - Math.cos(TR.a) * 5, TR.y - Math.sin(TR.a) * 5, rnd(1.4, 2.2), 0xb7bcc4);
          continue;
        }
        if (p.kind !== 'fire' && p.kind !== 'rocket' && p.kind !== 'firearrow' && p.kind !== 'aam') continue;
        projScreen(p, TR);
        if (p.kind === 'firearrow') {
          if (rand() < dt * 24) { const f = add('fire', TR.x, TR.y, .18, rnd(1.4, 2.2)); if (f) { f.vx = rnd(-8, 8); f.vy = -rnd(5, 15); f.drag = DRAG; } }
        } else if (p.kind === 'fire') {
          if (rand() < dt * 30) { const f = add('fire', TR.x, TR.y, .25, rnd(2, 4)); if (f) { f.vx = rnd(-15, 15); f.vy = rnd(-15, 15); f.drag = DRAG; } }
        } else if (rand() < dt * 36) puff('smoke', TR.x - Math.cos(TR.a) * 6, TR.y - Math.sin(TR.a) * 6, 1, rnd(2, 3.5));
      }
    }
    // Task 6: fliegende Hexenzauber ziehen grüne Funken
    if (world && dt > 0) {
      const proj = world.proj;
      for (let i = 0; i < proj.length; i++) {
        const p = proj[i];
        if (p.kind !== 'hex' || !(rand() < dt * CREATURE_FX.trailRate)) continue;
        projScreen(p, TR);
        const f = add('dot', TR.x + rnd(-1.5, 1.5), TR.y + rnd(-1.5, 1.5), .25, rnd(1, 1.6), CREATURE_FX.hex); if (f) { f.vy = -rnd(5, 15); f.drag = DRAG; }
      }
    }
    // Meteor-Kanäle (spells.js): Zielkreis, Strahlen, Kugel, fallender Meteor
    if (world && dt > 0 && world.casts) for (let k = 0; k < world.casts.length && k < SPELL_FX.CAST_FX_MAX; k++) castFx(world.casts[k], dt);
    // Waten im Wasser (siehe WADE): nur wenn die Karte Wasser hat (gezählt bei jeder Geländeänderung)
    if (world && dt > 0 && world.units && world.terr) {
      if (world.terrainVersion !== waterVer) { waterVer = world.terrainVersion; hasWater = world.terr.indexOf(WATER_ID) >= 0; hasIce = world.terr.indexOf(ICE_ID) >= 0; }
      wadeClk += dt;
      if (hasWater) wading(world, dt);
      if (hasIce) skidding(world, dt);
    }
    // brennende Einheiten: höchstens BURN_FX_UNITS je Bild, reihum ab burnCursor
    if (world && dt > 0 && world.units) {
      const us = world.units, n = us.length;
      let done = 0, all = 0, next = 0;
      const i0 = n ? burnCursor % n : 0;
      for (let j = 0; j < n; j++) {
        const i = i0 + j < n ? i0 + j : i0 + j - n, u = us[i];
        if (!u.alive) continue;
        if (BOSS.has(u.type)) bossList.push(u);
        if ((u.T.mass || 1) >= STEPS.MASS && !u.T.fly && u.z < 2) steps(u);
        if (u.type === 'jet') jetTrail(u, dt);
        if (!(u.burnT > 0)) continue;
        all++;
        if (done >= BURN_FX_UNITS) continue;
        burnFx(u, dt); done++; next = i + 1;
      }
      burnCursor = all > done ? next : 0;
      burning = done; burningAll = all;
      // Bosse reihum, höchstens BOSS_FX_UNITS je Bild
      const nb = bossList.length, b0 = nb ? bossCursor % nb : 0;
      let bd = 0;
      for (let j = 0; j < nb && bd < BOSS_FX_UNITS; j++) { bossFx(bossList[b0 + j < nb ? b0 + j : b0 + j - nb], dt); bd++; }
      bossCursor = nb > bd ? b0 + bd : 0;
      bossDone = bd; bossAll = nb;
      bossList.length = 0;   // keine Verweise auf Einheiten festhalten
    }
    // ohne Welt (Pause, Planphase) bleiben die je Bild gesetzten Teile des Meteor-Kanals stehen
    if (dt > 0) store.step(dt, !world);
    let nl = 0;
    const live = store.live;
    for (let i = 0; i < live.length; i++) if (live[i].k === 'light') nl++;
    lightLive = nl;
  }

  function clear() { store.clear(); shake = 0; lightLive = 0; burnCursor = 0; burning = 0; burningAll = 0; bossCursor = 0; bossDone = 0; bossAll = 0; lodSkipped = 0; for (const k in skipped) delete skipped[k]; }

  return {
    store, consume, update, clear,
    get shake() { return shake; },
    set shake(v) { shake = v; },
    // Detailstufe 0..LOD_MAX (siehe oben)
    get lod() { return lod; },
    set lod(v) { lod = v > 0 ? Math.min(LOD_MAX, v | 0) : 0; },
    decay(dt) { shake = decayShake(shake, dt); },
    stats() { return { wade: wadeN, hasWater, skipped: Object.assign({}, skipped), dropped: store.dropped, lights: lightLive, burning, burningAll, bosses: bossDone, bossesAll: bossAll, lodSkipped }; },
  };
}

const colNum = new Map();
function colorNum(s) {
  let v = colNum.get(s);
  if (v === undefined) { v = parseInt(String(s).slice(1), 16) || 0; colNum.set(s, v); }
  return v;
}
