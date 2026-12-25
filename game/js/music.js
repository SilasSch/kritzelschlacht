// Hintergrundmusik (25.12.): spielt die Noten aus music/score.js mit den Instrumenten aus music/tones.js. Alles berechnet,
// keine Audiodateien. Wirkt nie auf die Simulation zurück.
// Ablauf: main.js meldet jedes Bild die Lage (update), ein eigener Takt (TICK) plant die Noten LOOKAHEAD Sekunden voraus auf
// der Uhr des AudioContext. So bleibt der Rhythmus auch dann fest, wenn eine große Schlacht die Bilder bremst.
import { SONGS, barEvents, barSeconds } from './music/score.js';
import { SR, renderTone, toneKey } from './music/tones.js';
import { UNITS } from './data.js';

export const DEFAULT_MUSIC = .5;
const TICK = 100, LOOKAHEAD = .6;
const FIGHT_HOLD = 6;      // Sandkasten: so lange (s) nach dem letzten Treffer bleibt die Kampfmusik
const QUIET_AFTER = 3.5;   // nach dem Kampf: Ruhe für die Sieg- oder Niederlagen-Fanfare
const GO_DELAY = .85;      // die Kampfmusik setzt nach dem Startsignal ('go') ein

// Lage -> 'plan' | 'fight' | null (still). hot: im Sandkasten wurde gerade gekämpft
export function moodOf(game, hot) {
  if (game.replayState) return null;
  const m = game.mission, b = game.battle;
  if (m) return m.phase === 'battle' ? 'fight' : m.phase === 'done' && m.endT >= 0 ? null : 'plan';
  if (b) return b.phase === 'fight' ? 'fight' : b.phase === 'done' && b.endT >= 0 ? null : 'plan';
  return hot && !game.editor ? 'fight' : 'plan';
}
// Kategorie mit den meisten Punkten auf dem Feld (bestimmt die Kampf-Band)
export function mainCat(units) {
  const n = {}; let best = 'armee', top = 0;
  for (const u of units) { const T = UNITS[u.type]; if (!u.alive || !T) continue; const v = n[T.cat] = (n[T.cat] || 0) + (T.cost || 0); if (v > top) { top = v; best = T.cat; } }
  return best;
}
const COMBAT = new Set(['hit', 'death', 'shot', 'blast']);

export function createMusic() {
  let AC = null, out, muffle, timer = 0, bus = null, song = null, si = 0, bar = 0, queue = [], warm = [], barT = 0, cat = 'armee', warmed = null;
  let want = null, slow = false, paused = false, on = true, volume = DEFAULT_MUSIC, quietT = 0, hotT = -99, getUnits = null, load = () => 0;
  const next = { plan: 0, fight: 0 }, cache = new Map();

  const music = {
    // ctx: laufender AudioContext, dest: Ausgang (vor der Gesamtlautstärke), busy(): Zahl der klingenden Effekte
    attach(ctx, dest, busy) {
      if (AC) return;
      AC = ctx; load = busy || load;
      out = AC.createGain(); out.gain.value = 0;
      muffle = AC.createBiquadFilter(); muffle.type = 'lowpass'; muffle.frequency.value = 11000; muffle.Q.value = .5;
      muffle.connect(out); out.connect(dest);
      // etwas Raum: leises Echo
      const d = AC.createDelay(.5), fb = AC.createGain(), send = AC.createGain(), lp = AC.createBiquadFilter();
      d.delayTime.value = .17; fb.gain.value = .3; send.gain.value = .22; lp.type = 'lowpass'; lp.frequency.value = 2600;
      muffle.connect(send); send.connect(d); d.connect(lp); lp.connect(fb); fb.connect(d); lp.connect(out);
      if (!timer) timer = setInterval(tick, TICK);
    },
    setVolume(v) { volume = Math.max(0, Math.min(1, v)); },
    get volume() { return volume; },
    setOn(v) { on = v; },
    onEvents(ev, t) { for (let i = 0; i < ev.length; i++) if (COMBAT.has(ev[i].type)) { hotT = t; return; } },
    // jedes Bild; t: Uhr in Sekunden
    update(game, t) {
      const w = moodOf(game, t - hotT < FIGHT_HOLD);
      if (w === null) quietT = t + QUIET_AFTER;
      // nach dem Ergebnis kurz still; ein neuer Kampf bricht die Stille sofort ab
      want = w === 'plan' && t < quietT ? null : w;
      if (w === 'fight') quietT = 0;
      slow = !!game.slow; paused = !!game.paused;
      getUnits = () => game.world.units;
    },
    state: () => ({ song, si, bar, cat, cached: cache.size }),
  };

  function stop() {
    if (!bus) return;
    const b = bus, now = AC.currentTime;
    b.gain.cancelScheduledValues(now); b.gain.setTargetAtTime(0, now, .12);
    setTimeout(() => b.disconnect(), 1200);
    bus = null; song = null; queue = [];
  }
  function start(name) {
    bus = AC.createGain(); bus.gain.value = 1; bus.connect(muffle);
    song = name; bar = 0; si = next[name] % SONGS[name].sections.length;
    // beim nächsten Mal mit einem anderen Abschnitt beginnen, damit nach jedem Kampf nicht dasselbe kommt
    next[name] = name === 'fight' ? 0 : si + 1;
    cat = getUnits ? mainCat(getUnits()) : 'armee';
    barT = AC.currentTime + (name === 'fight' ? GO_DELAY : .1);
    fillBar();
  }
  const tempo = () => slow ? .75 : 1;
  function fillBar() {
    const k = tempo();
    queue = barEvents(song, si, bar, cat).map(e => ({ ...e, at: barT + e.t / k }));
    // schon beim Planen die Töne der passenden Kampf-Band vorbereiten (tick rechnet je einen), damit der Kampf nicht ruckelt
    if (song === 'plan' && !warm.length) {
      const c = getUnits ? mainCat(getUnits()) : 'armee';
      if (c !== warmed) { warmed = c; SONGS.fight.sections.forEach((s, i) => s.chords.forEach((_, b) => warm.push(...barEvents('fight', i, b, c)))); }
    }
    barT += barSeconds(song) / k;
    if (++bar >= SONGS[song].sections[si].chords.length) {
      bar = 0; si = (si + 1) % SONGS[song].sections.length;
      if (song === 'fight' && getUnits) cat = mainCat(getUnits());
    }
  }
  function tone(e) {
    const key = toneKey(e.inst, e.midi, e.dur);
    let b = cache.get(key);
    if (!b) {
      const a = renderTone(e.inst, e.midi, e.dur);
      b = AC.createBuffer(1, a.length, SR); b.getChannelData(0).set(a);
      cache.set(key, b);
    }
    return b;
  }
  function play(e) {
    const s = AC.createBufferSource(), g = AC.createGain();
    s.buffer = tone(e); g.gain.value = e.g; s.connect(g);
    if (e.pan && AC.createStereoPanner) { const p = AC.createStereoPanner(); p.pan.value = e.pan; g.connect(p); p.connect(bus); } else g.connect(bus);
    s.start(e.at);
  }
  function tick() {
    if (!AC || AC.state !== 'running') return;
    const now = AC.currentTime, hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
    const w = on && volume > 0 && !hidden ? want : null;
    if (w !== song) { stop(); if (w) start(w); }
    // viele Effekte gleichzeitig: Musik weicht etwas zurück; Pause und Zeitlupe klingen dumpf
    out.gain.setTargetAtTime(volume * volume * 2.4 * (paused ? .5 : 1) / (1 + load() * .035), now, .15);
    muffle.frequency.setTargetAtTime(paused ? 500 : slow ? 1200 : 11000, now, .12);
    if (!song) return;
    while (warm.length) { const n = cache.size; tone(warm.shift()); if (cache.size > n) break; }
    // Rechner war weg (Tab gedrosselt, langer Ruckler): nicht alles nachholen, sondern ab jetzt weiter
    if (barT < now) { queue = []; barT = now + .05; fillBar(); }
    for (;;) {
      while (queue.length && queue[0].at < now + LOOKAHEAD) { const e = queue.shift(); if (e.at >= now - .02) play(e); }
      if (queue.length || barT > now + LOOKAHEAD) break;
      fillBar();
    }
  }
  return music;
}
