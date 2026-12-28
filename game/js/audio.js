// Klänge per WebAudio, vollständig synthetisiert (keine Audiodateien, läuft so auch im Claude-Artifact).
// init() muss nach einer Nutzergeste laufen. Nichts hier wirkt auf die Simulation zurück: Zufall für die
// Klangvariation kommt aus Math.random, nie aus world.rng.
//
// Ablauf je Bild: main.js reicht world.events an onEvents(). resolveSound() macht aus einem Ereignis eine Stimme
// (oder null) und nutzt dabei das letzte Ereignis mit Position davor als Zusammenhang: das sound-Ereignis 'die'
// nach einem death-Ereignis klingt je nach Einheit (Mensch, Tier, Fahrzeug, Geist, Biene), 'shot' nach einem
// Blitz-Zauber wird zum Donner usw. Die Position (Welt-x/y) ergibt Stereo und Abstand zur Kamera.
//
// Mix: Stimme -> Panner -> Bus (sfx | ui) -> Mischpult -> Kompressor -> Lautstärke -> Ausgang, dazu ein Hall-Bus
// (synthetische Impulsantwort). Viele gleiche Töne kurz nacheinander werden leiser statt hart abgeschnitten.
import { UNITS } from './data.js';

// Geräusch zu einem Ereignis aus world.events (oder null). Physik: land (Landung), impact (harte Landung ab
// IMPACT_SOUND_V px/s Aufprall), splash (Wasser), crash (abgestürzter Flieger). Eine in Lava versinkende Leiche
// (terrain-Ereignis kind 'ash', Spez. #17) zischt (sizzle).
// Schildblock der Römer (block-Ereignis, Spez. #25): kein eigener Ton hier. combat.shieldHit schickt dazu das
// sound-Ereignis 'clink'; ein zweiter Ton über block würde nur doppelt zählen. Ebenso blast, death und Treffer im
// Nahkampf: deren Ton kommt als sound-Ereignis direkt danach.
export const IMPACT_SOUND_V = 320;
const ARROWISH = new Set(['arrow', 'firearrow', 'pilum']);
const ABILITY_VOICE = { drum: 'drum', howl: 'howl', shove: 'thud', grab: 'throw', herbs: 'heal', kingFall: 'toll' };
export function eventSound(e) {
  switch (e.type) {
    case 'sound': return e.k;
    case 'land': return e.impact > IMPACT_SOUND_V ? 'impact' : 'land';
    case 'splash': return 'splash';
    case 'crash': return 'crash';
    // Bisher stumme Treffer (Overhaul 27.12., gemessen mit allen Prüfszenen): Mauer, Blitz, Spucke, Steine, Flüche …
    case 'wallHit': return e.broken ? 'crumble' : 'chip';
    case 'poison': return 'fizzle';
    case 'ability': return ABILITY_VOICE[e.k] || ABILITY_VOICE[e.kind] || null;
    case 'terrain': return e.kind === 'ash' ? 'sizzle' : null;
    case 'hit': return ARROWISH.has(e.kind) ? 'thunk' : e.kind === 'lightning' ? 'zap' : e.kind === 'spit' ? 'splat' : null;          // Pfeil/Pilum steckt im Ziel
    case 'miss': return ARROWISH.has(e.kind) ? 'thwip' : e.kind === 'bullet' ? 'zing' : e.kind === 'rock' ? 'thud' : null;   // ... oder im Boden; Kugel: Querschläger (CHANCE)
    case 'ignite': return 'ignite';
    case 'burn': return 'crackle';
    case 'extinguish': return 'hiss';
    case 'heal': return 'heal';
    case 'charge': return e.horn ? 'horn' : null;
    case 'spell': return e.k === 'fizzle' ? 'fizzle' : null;
    case 'vamp': return e.k === 'rise' ? 'rise' : e.k === 'bat' ? 'flutter' : null;
  }
  return null;
}

// Tod je Einheit: Fahrzeuge scheppern, Bienen fiepen, der Geist verhallt, Tiere und Ungeheuer brüllen (Tonhöhe nach
// Größe), alle anderen sind Menschen ("uff").
const METAL = new Set(['panzer', 'heli', 'minibot', 'laserbot', 'drohne', 'kuppel', 'spinne', 'schweisser', 'magnet', 'tesla', 'mega', 'jet', 'kampfdrohne', 'bomber']);
const SPIRIT = new Set(['geist']);
const BEAST = new Set(['drache', 'troll', 'zyklop', 'phoenix', 'einhorn', 'frosch', 'raptor', 'ptera', 'anky', 'trike', 'rex', 'rexei', 'mammut']);
export function deathVoice(type) {
  const T = UNITS[type];
  if (!T) return 'die';
  if (METAL.has(type)) return 'dieMetal';
  if (type === 'biene') return 'dieBug';
  if (SPIRIT.has(type)) return 'dieSpirit';
  if (T.cat === 'tiere' || BEAST.has(type)) return 'dieBeast';
  return 'die';
}
// Ton eines sound-Ereignisses im Zusammenhang des vorigen Ereignisses (Zauber, Schuss) schärfen
const SPELL_VOICE = { 'bolt:shot': 'zap', 'meteor:impact': 'meteor', 'wind:whoosh': 'wind', 'wall:thud': 'wall' };
const SHOT_VOICE = { 'rocket:whoosh': 'rocket', 'hex:whoosh': 'hex', 'breath:fire': 'breath', 'shell:cannon': 'cannon' };
// Schüsse-Overhaul (18.11.): eigener Klang je Waffe aus dem Schützen (shot-Ereignis ut) und dem Grundton der Art
// (combat.SHOT): Sturmgewehr, MG, Scharfschütze, Bordkanonen von Heli und Jet, Brandpfeil, Granate, Stein des
// Flugsauriers, Felsbrocken des Zyklopen, Feuerball, Lama-Spucke. Das Bug-MG des Panzers (mg) klingt wie das MG.
const WEAPON_VOICE = {
  'soldat:shot': 'rifle', 'mg:shot': 'mg', 'sniper:shot': 'sniper', 'heli:shot': 'heliGun', 'jet:shot': 'jetGun',
  'grenadier:throw': 'grenade', 'ptera:throw': 'drop', 'zyklop:throw': 'heave', 'magier:fire': 'fireball', 'lama:thwip': 'spit',
};
const KIND_VOICE = { 'firearrow:twang': 'fireTwang' };

// Ereignis e (+ voriges Ereignis mit Position prev) -> { k, size, x, y } oder null. x/y null: ohne Ort (mittig).
export function resolveSound(e, prev) {
  let k = eventSound(e);
  if (!k) return null;
  let size = 0;
  if (e.type === 'sound' && prev) {
    if (k === 'die' && prev.type === 'death') { k = deathVoice(prev.unitType); size = UNITS[prev.unitType] ? UNITS[prev.unitType].r : 9; }
    else if (prev.type === 'spell') k = SPELL_VOICE[prev.k + ':' + k] || k;
    else if (prev.type === 'shot') k = (prev.mg && k === 'shot' ? 'mg' : WEAPON_VOICE[prev.ut + ':' + k]) || KIND_VOICE[prev.kind + ':' + k] || SHOT_VOICE[prev.kind + ':' + k] || k;
    // Kugel im Körper: kurzes Klopfen statt des Hiebs aus dem Nahkampf (Scharfschütze: kräftiger)
    else if (prev.type === 'hit' && prev.kind === 'bullet' && k === 'hit') k = prev.ut === 'sniper' ? 'bhitBig' : 'bhit';
    else if (prev.type === 'blast') size = prev.R || 0;
  }
  const at = posOf(e) ? e : prev;
  const p = at && posOf(at);
  return { k, size, x: p ? p.x : null, y: p ? p.y : null };
}
const posOf = e => (e.x != null ? { x: e.x, y: e.y } : e.x1 != null ? { x: e.x1, y: e.y1 } : null);

// Stereo und Dämpfung aus der Bildschirmlage: pan -0,8..0,8 über die Breite, außerhalb des Bilds je 400 px Abstand
// leiser (bis 0,15). Nah herangezoomt etwas lauter, weit herausgezoomt etwas leiser.
export function spatial(cam, x, y) {
  if (!cam || x == null) return { pan: 0, gain: 1 };
  const sx = (x - cam.x) * cam.zoom, sy = (y - cam.y) * cam.zoom;
  const w = cam.viewW || 1, h = cam.viewH || 1;
  const pan = Math.max(-1, Math.min(1, (sx / w) * 2 - 1)) * .8;
  const ox = sx < 0 ? -sx : sx > w ? sx - w : 0, oy = sy < 0 ? -sy : sy > h ? sy - h : 0;
  const off = Math.hypot(ox, oy);
  const z = cam.fit ? Math.max(.8, Math.min(1.1, Math.sqrt(cam.zoom / cam.fit))) : 1;
  return { pan, gain: Math.max(.15, 1 / (1 + off / 250)) * z };
}

// Mindestabstand (s) zwischen zwei gleichen Tönen; Vorgabe GAP
const GAP = .03;
const MIN_GAP = { pop: .07, scribble: .11, crackle: .25, heal: .3, hit: .055, clink: .07, die: .06, dieBeast: .08, dieBug: .12,
  shot: .05, thunk: .06, thwip: .09, land: .08, splash: .12, sizzle: .2, hiss: .2, horn: .8, notify: .6, ui: .05, rise: .4, ignite: .2,
  twang: .05, fire: .12, jet: .6, whistle: .3, sonic: .4, flare: .3,
  rifle: .045, mg: .045, sniper: .12, heliGun: .06, jetGun: .11, bhit: .05, bhitBig: .1, zing: .25, grenade: .15, drop: .15,
  chip: .07, crumble: .09, zap: .07, splat: .1, drum: .16, howl: .8, flutter: .3, toll: 1, hover: .045,
  heave: .3, fireball: .15, spit: .1, fireTwang: .08, rocket: .12, cannon: .15, thump: .15 };
// Häufige Töne (Massenkampf) leiser als seltene, damit Explosionen, Zauber und Tode einzelner Großer herausstechen
const BUSY = { chip: .5, crumble: .8, zap: .5, drum: .7, laser: .6, hit: .55, clink: .5, shot: .6, thunk: .55, thwip: .5, die: .7, dieBug: .5, land: .6, crackle: .5, ignite: .5,
  twang: .7, heal: .6, fire: .7, pop: .6, scribble: .55, rifle: .65, mg: .7, heliGun: .6, jetGun: .7, bhit: .5, zing: .6 };
// Familien (Schüsse-Overhaul): die Dichte zählt über alle Töne einer Familie (viele verschiedene Gewehre zusammen werden
// leiser, nicht nur viele gleiche), und je Familie klingen höchstens FAMILY_MAX Stimmen gleichzeitig
// Automatikwaffen (MG, Bordkanonen) zählen für sich: sonst drücken viele Gewehre das MG unter die Hörschwelle
const FAMILY = { rifle: 'gun', mg: 'auto', sniper: 'gun', heliGun: 'auto', jetGun: 'auto', shot: 'gun', bhit: 'tick', bhitBig: 'tick', thunk: 'tick', zing: 'tick', hit: 'tick' };
const FAMILY_MAX = { gun: 7, auto: 4, tick: 4 };
// Nur jeder so vielte Fall klingt (Zufall, nicht aus world.rng): Querschläger sonst zu häufig
const CHANCE = { zing: .18 };
const MAX_VOICES = 24;
export const DEFAULT_VOLUME = .6;
// Pentatonik für das Plopp beim Malen von Einheiten: steigt, solange schnell nacheinander gesetzt wird
const POP_SCALE = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24];

export function createAudio() {
  let AC = null, noiseB = null, mix, comp, master, sfxBus, uiBus, wetIn, hasPan = false;
  const lastT = {}, recent = {}, famEnds = {};
  let ends = [], popStep = 0, popT = -9, cam = null, rate = 1;
  let visBound = false, pending = null, resuming = false;
  const GESTURE_SOUNDS = new Set(['ui', 'tab', 'go', 'whoosh', 'pop', 'scribble', 'notify']);

  function ensureResume() {
    if (!AC || AC.state === 'running' || AC.state === 'closed' || resuming) return;
    resuming = true;
    AC.resume().then(() => {
      resuming = false;
      if (pending && AC && AC.state === 'running') {
        const p = pending; pending = null;
        audio.play(p.k, p.o);
      }
    }, () => { resuming = false; });
  }

  const audio = {
    onReady: null,   // (ctx, ausgang, stimmen()) einmal nach dem Aufbau: hier hängt sich die Musik ein (music.js)
    muted: false,
    volume: DEFAULT_VOLUME,
    init() {
      if (!AC) {
        try {
          AC = new (window.AudioContext || window.webkitAudioContext)();
          build();
          if (audio.onReady) audio.onReady(AC, master, () => { const t = AC.currentTime; let n = 0; for (const e of ends) if (e > t) n++; return n; });
        } catch (e) { AC = null; }
      }
      if (AC && !visBound && typeof document !== 'undefined') {
        visBound = true;
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') ensureResume();
        });
      }
      if (AC && AC.state !== 'running' && AC.state !== 'closed') ensureResume();
    },
    setVolume(v) {
      audio.volume = Math.max(0, Math.min(1, v));
      if (master) master.gain.setTargetAtTime(audio.volume * audio.volume, AC.currentTime, .03);
    },
    // Kamera für Stereo/Abstand und Zeitlupe (tiefer, langsamer); jedes Bild vor den Ereignissen
    setView(c, slow) { cam = c; rate = slow ? .72 : 1; },
    onEvents(ev, c, slow) {
      audio.setView(c, slow);
      if (audio.muted || !AC || AC.state !== 'running') return;
      let prev = null;
      for (let i = 0; i < ev.length; i++) {
        const e = ev[i];
        const r = resolveSound(e, prev);
        if (r) audio.play(r.k, r);
        if (e.type !== 'sound' && posOf(e)) prev = e;
      }
    },
    // Klicks auf Knöpfe (Delegation): Reiter klingen anders als normale Knöpfe, Regler und der Ton-Knopf selbst still
    bindUI(root) {
      root.addEventListener('click', ev => {
        const b = ev.target.closest && ev.target.closest('button');
        if (!b || b.disabled || b.id === 'bMute') return;
        audio.init();
        audio.play(b.getAttribute('role') === 'tab' || b.closest('.tabs, .seg') ? 'tab' : 'ui');
      });
      let over = null;   // Papierrascheln beim Zeigen auf einen Knopf (nur Maus, nur wenn der Ton schon läuft)
      root.addEventListener('pointerover', ev => {
        const b = ev.pointerType === 'mouse' && ev.target.closest ? ev.target.closest('button') : null;
        if (b === over) return; over = b;
        if (b && !b.disabled) audio.play('hover');
      });
    },
    // k: Stimme; o: { x, y, size, kind } (alles optional)
    play(k, o) {
      if (audio.muted || !AC) return;
      if (AC.state !== 'running') {
        if (AC.state !== 'closed' && GESTURE_SOUNDS.has(k)) { pending = { k, o }; ensureResume(); }
        return;
      }
      const R = RECIPES[k];
      if (!R) return;
      const now = AC.currentTime;
      if (lastT[k] && now - lastT[k] < (MIN_GAP[k] || GAP) / rate) return;
      if (CHANCE[k] && Math.random() >= CHANCE[k]) return;
      ends = ends.filter(t => t > now);
      const prio = k === 'win' || k === 'lose' || k === 'go' || k === 'notify';
      if (!prio && ends.length >= MAX_VOICES) return;
      const fam = FAMILY[k];
      let fe = null;
      if (fam) {
        fe = famEnds[fam] = (famEnds[fam] || []).filter(t => t > now);
        if (fe.length >= FAMILY_MAX[fam]) return;
      }
      lastT[k] = now;
      // Dichte: der n-te gleiche Ton (bzw. Ton derselben Familie) binnen 0,4 s ist 1/(1 + 0,6·(n−1)) so laut,
      // häufige Töne (BUSY) grundsätzlich leiser
      const rc = recent[fam || k] || (recent[fam || k] = []);
      while (rc.length && now - rc[0] > .4) rc.shift();
      rc.push(now);
      const dens = (BUSY[k] || 1) / (1 + .6 * (rc.length - 1));
      const ui = k === 'ui' || k === 'hover' || k === 'tab' || k === 'go' || k === 'notify' || k === 'pop' || k === 'scribble' || k === 'win' || k === 'lose';
      const sp = ui ? { pan: 0, gain: 1 } : spatial(cam, o && o.x, o && o.y);
      if (k === 'pop') { popStep = now - popT < .4 ? Math.min(popStep + 1, POP_SCALE.length - 1) : 0; popT = now; }
      const v = voice(ui ? uiBus : sfxBus, sp.pan, sp.gain * dens, now + (ui ? 0 : Math.random() * .012));
      R(v, o || {});
      ends.push(now + v.len + .05);
      if (fe) fe.push(now + Math.min(v.len, .25));
    },
  };

  /* ---------- Aufbau ---------- */
  function build() {
    const sr = AC.sampleRate, n = sr * 2;
    noiseB = AC.createBuffer(1, n, sr);
    const d = noiseB.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    master = AC.createGain(); master.gain.value = audio.volume * audio.volume;
    comp = AC.createDynamicsCompressor();
    comp.threshold.value = -24; comp.knee.value = 12; comp.ratio.value = 6; comp.attack.value = .003; comp.release.value = .22;
    mix = AC.createGain(); mix.gain.value = 1.5;
    // Höhen dämpfen (weniger spitz), Tiefstes unter 40 Hz weg (dröhnt nur auf großen Boxen)
    const shelf = AC.createBiquadFilter(); shelf.type = 'highshelf'; shelf.frequency.value = 3200; shelf.gain.value = -8;
    const hp = AC.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 40;
    mix.connect(shelf); shelf.connect(hp); hp.connect(comp); comp.connect(master); master.connect(AC.destination);
    sfxBus = AC.createGain(); sfxBus.gain.value = 1; sfxBus.connect(mix);
    uiBus = AC.createGain(); uiBus.gain.value = .45; uiBus.connect(mix);
    // Hall: abklingendes Rauschen als Impulsantwort (1,6 s), zweikanalig leicht verschieden
    const ir = AC.createBuffer(2, sr * 1.6 | 0, sr);
    for (let c = 0; c < 2; c++) {
      const ch = ir.getChannelData(c);
      for (let i = 0; i < ch.length; i++) ch[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / ch.length, 3.2);
    }
    const conv = AC.createConvolver(); conv.buffer = ir;
    const wetG = AC.createGain(); wetG.gain.value = .32;
    const wetLp = AC.createBiquadFilter(); wetLp.type = 'lowpass'; wetLp.frequency.value = 3500;
    wetIn = AC.createGain();
    wetIn.connect(conv); conv.connect(wetLp); wetLp.connect(wetG); wetG.connect(mix);
    hasPan = typeof AC.createStereoPanner === 'function';
  }

  /* ---------- Bausteine ---------- */
  // Eine Stimme: eigener Ausgang (Pegel g) -> Panner -> Bus; v.wet(a) schickt a davon in den Hall.
  function voice(bus, pan, g, t0) {
    const out = AC.createGain(); out.gain.value = g;
    if (hasPan && pan) { const p = AC.createStereoPanner(); p.pan.value = pan; out.connect(p); p.connect(bus); }
    else out.connect(bus);
    const v = {
      out, t0, len: 0,
      // Tonhöhe: Grundwert × Zeitlupe × Zufall ±amt
      f: (hz, amt = .06) => hz * rate * (1 + (Math.random() * 2 - 1) * amt),
      d: s => s / rate,
      wet(a) { const s = AC.createGain(); s.gain.value = a; out.connect(s); s.connect(wetIn); },
    };
    return v;
  }
  // Hüllkurve: Anstieg a, Abfall auf 0 bis t + dur
  function env(g, t, a, dur, vol) {
    a = Math.max(a, .006);   // kein harter Klick am Anfang
    g.gain.setValueAtTime(.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + a);
    g.gain.exponentialRampToValueAtTime(.0001, t + Math.max(a + .005, dur));
  }
  // Oszillator f0 -> f1 über dur, Start nach dt
  function osc(v, type, f0, f1, dur, vol, o = {}) {
    const t = v.t0 + (o.dt || 0), D = v.d(dur);
    const os = AC.createOscillator(), g = AC.createGain();
    os.type = type;
    os.frequency.setValueAtTime(Math.max(20, f0), t);
    if (f1 !== f0) os.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + D * (o.bend || 1));
    if (o.vib) { // Vibrato: LFO auf die Frequenz
      const l = AC.createOscillator(), lg = AC.createGain();
      l.frequency.value = o.vib[0] * rate; lg.gain.value = o.vib[1]; l.connect(lg); lg.connect(os.frequency);
      l.start(t); l.stop(t + D + .05);
    }
    let node = os;
    if (o.lp) { const f = AC.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = o.lp; f.Q.value = o.q || .7; os.connect(f); node = f; }
    if (o.bp) { const f = AC.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = o.bp; f.Q.value = o.q || 3; os.connect(f); node = f; }
    node.connect(g); g.connect(v.out);
    env(g, t, o.a || .003, D, vol);
    os.start(t); os.stop(t + D + .05);
    v.len = Math.max(v.len, (o.dt || 0) + D);
  }
  // Gefiltertes Rauschen; Filter fährt von f0 nach f1
  function noise(v, type, f0, f1, dur, vol, o = {}) {
    const t = v.t0 + (o.dt || 0), D = v.d(dur);
    const s = AC.createBufferSource(); s.buffer = noiseB; s.loop = true; s.playbackRate.value = rate;
    const f = AC.createBiquadFilter(), g = AC.createGain();
    f.type = type; f.Q.value = o.q || (type === 'bandpass' ? 1.4 : .7);
    f.frequency.setValueAtTime(f0 * rate, t);
    if (f1 !== f0) f.frequency.exponentialRampToValueAtTime(Math.max(30, f1 * rate), t + D);
    s.connect(f); f.connect(g); g.connect(v.out);
    env(g, t, o.a || .002, D, vol);
    s.start(t, Math.random() * 1.4); s.stop(t + D + .05);
    v.len = Math.max(v.len, (o.dt || 0) + D);
  }
  // Metall: unharmonische Teiltöne (Glocke/Klinge)
  function metal(v, base, dur, vol, parts = [1, 2.76, 5.4, 8.93]) {
    parts.forEach((p, i) => osc(v, 'sine', base * p, base * p * .998, dur / (1 + i * .6), vol / (1 + i * .8)));
  }
  // Knistern: n kurze Klicks zufällig über span s verteilt
  function crackle(v, n, span, vol) {
    for (let i = 0; i < n; i++) noise(v, 'highpass', 2500 + Math.random() * 3000, 2000, .012 + Math.random() * .02, vol * (.4 + Math.random() * .6), { dt: Math.random() * span });
  }
  // Explosion nach Größe s (1 = Granate)
  function explosion(v, s, vol) {
    const L = Math.min(1.6, .5 + s * .35);
    osc(v, 'sine', v.f(75 / Math.sqrt(s), .15), 28, L * .8, vol * .9, { a: .004 });
    noise(v, 'lowpass', 1800, 140, L, vol, { a: .003, q: .9 });
    noise(v, 'highpass', 1800, 1200, .06, vol * .3);
    crackle(v, 4 + s * 3 | 0, L * .7, vol * .12);
    v.wet(.45);
  }
  const notes = (v, type, seq, vol, o = {}) => seq.forEach(([hz, dt, dur, vv]) => osc(v, type, hz * rate, hz * rate * (o.glide || 1), dur, vol * (vv || 1), { ...o, dt: v.d(dt) }));

  /* ---------- Rezepte ---------- */
  const SCRIB = {
    wasser: v => { noise(v, 'bandpass', v.f(700, .2), 1300, .1, .08); osc(v, 'sine', v.f(380, .25), 760, .06, .056, { dt: .02 }); },
    lava: v => { noise(v, 'lowpass', 500, 250, .12, .096); osc(v, 'sine', v.f(140, .3), 260, .07, .096, { dt: .03 }); },
    wald: v => { noise(v, 'highpass', v.f(3500, .2), 3000, .05, .08); noise(v, 'highpass', 4500, 4000, .04, .056, { dt: .04 }); },
    dornen: v => { noise(v, 'highpass', v.f(5000, .2), 4200, .04, .07); osc(v, 'triangle', v.f(1300, .2), 900, .03, .03, { dt: .02 }); },
    eis: v => { osc(v, 'sine', v.f(1900, .2), 2500, .05, .035); noise(v, 'highpass', v.f(6000, .15), 5200, .05, .05, { dt: .02 }); },
    mauer: v => { osc(v, 'sine', v.f(95, .15), 60, .07, .16); noise(v, 'bandpass', v.f(700, .2), 500, .06, .096); },
    radierer: v => { osc(v, 'triangle', v.f(950, .15), 760, .06, .032); noise(v, 'bandpass', v.f(2400, .2), 2000, .05, .056); },
  };
  const RECIPES = {
    /* Malen und Oberfläche */
    pop(v) {
      const f = 392 * Math.pow(2, POP_SCALE[popStep] / 12) * rate;
      osc(v, 'sine', f * .8, f, .09, .13, { bend: .3 });
      osc(v, 'triangle', f * 2, f * 2, .05, .03);
    },
    scribble(v, o) { (SCRIB[o.kind] || SCRIB.radierer)(v); },
    ui(v) { noise(v, 'bandpass', v.f(1900, .1), 900, .045, .075, { q: 1.1 }); osc(v, 'sine', v.f(320, .06), 190, .05, .06); },   // Papier und Tischplatte
    hover(v) { noise(v, 'bandpass', v.f(3300, .12), 2300, .03, .016, { q: 1.2 }); },   // Fingerspitze auf Papier
    tab(v) { osc(v, 'sine', v.f(660, .02), 660, .05, .045); osc(v, 'sine', v.f(990, .02), 990, .07, .04, { dt: .045 }); },
    // Online-Hinweis (Gegner will Revanche, ist fertig …): weiche Glocke, zwei oder drei Töne aufwärts
    notify(v, o) {
      const seq = o.kind === 'big' ? [[659, 0, .5], [880, .14, .5], [1175, .28, .9, 1.1]] : [[784, 0, .45], [1046, .13, .7]];
      notes(v, 'sine', seq, .11);
      notes(v, 'triangle', seq.map(([hz, dt, d]) => [hz * 2, dt, d * .5, .25]), .05);
      v.wet(.35);
    },
    go(v) { // Kampfbeginn: kurzer Trommelwirbel und Signal
      for (let i = 0; i < 4; i++) noise(v, 'bandpass', 900, 600, .05, .05 + i * .015, { dt: i * .05 });
      notes(v, 'square', [[392, .2, .12], [392, .33, .1], [523, .45, .35, 1.3]], .028, { lp: 1800 });
      osc(v, 'sine', 70, 40, .35, .14, { dt: .45 });
      v.wet(.3);
    },
    win(v) {
      notes(v, 'triangle', [[523, 0, .16], [659, .12, .16], [784, .24, .16], [1046, .36, .7, 1.2]], .08);
      notes(v, 'square', [[523, .36, .7], [659, .36, .7], [784, .36, .7]], .018, { lp: 2200 });
      osc(v, 'sine', 130, 130, .9, .08, { dt: .36 });
      for (let i = 0; i < 6; i++) osc(v, 'sine', v.f(2093 + i * 330, .05), 2600, .12, .02, { dt: .5 + i * .07 });
      v.wet(.5);
    },
    lose(v) { // traurige Posaune: vier fallende Töne, der letzte mit Vibrato
      notes(v, 'sawtooth', [[196, 0, .3], [185, .32, .3], [175, .64, .3]], .06, { lp: 900, a: .03 });
      osc(v, 'sawtooth', 165 * rate, 160 * rate, 1.0, .065, { dt: v.d(.96), lp: 900, a: .03, vib: [5.5, 6] });
      v.wet(.35);
    },

    /* Nahkampf */
    hit(v) { // Hieb: Klatsch + dumpfer Körper
      noise(v, 'bandpass', v.f(1300, .25), 700, .07, .09, { q: 1.2 });
      osc(v, 'sine', v.f(170, .2), 70, .09, .1);
    },
    clink(v) { // Klinge auf Schild/Rüstung
      noise(v, 'highpass', 3500, 3500, .02, .035);
      metal(v, v.f(1250, .12), .22, .05);
      osc(v, 'sine', v.f(220, .2), 90, .05, .05);
      v.wet(.2);
    },
    thud(v) { osc(v, 'sine', v.f(120, .15), 45, .2, .16); noise(v, 'lowpass', 400, 150, .12, .09); },
    impact(v) { osc(v, 'sine', v.f(105, .12), 32, .28, .2); noise(v, 'lowpass', 700, 120, .2, .12); crackle(v, 3, .12, .03); },
    land(v) { osc(v, 'sine', v.f(150, .2), 80, .08, .06); noise(v, 'lowpass', 500, 200, .05, .04); },
    horn(v) { // Reiter-Angriff: zweitöniges Horn
      notes(v, 'sawtooth', [[233, 0, .25], [349, .22, .55, 1.15]], .032, { lp: 1100, a: .04, glide: 1.003 });
      v.wet(.4);
    },

    chip(v) { noise(v, 'bandpass', v.f(2300, .2), 1300, .03, .055, { q: 2 }); osc(v, 'triangle', v.f(520, .2), 300, .035, .03); },
    crumble(v) { // Mauer bricht: dumpfer Stoß, dann rollen Steine nach
      osc(v, 'sine', v.f(95, .15), 42, .22, .13); noise(v, 'lowpass', 900, 220, .3, .10);
      for (let i = 0; i < 5; i++) noise(v, 'bandpass', v.f(900, .4), 500, .04, .05 * Math.random() + .02, { dt: .06 + Math.random() * .32, q: 2 });
      v.wet(.15);
    },
    zap(v) { osc(v, 'sawtooth', v.f(1500, .3), 240, .07, .028, { lp: 3000 }); crackle(v, 4, .07, .05); },
    splat(v) { noise(v, 'bandpass', v.f(900, .2), 420, .08, .06, { q: 1.5 }); osc(v, 'sine', v.f(420, .2), 170, .06, .035); },
    drum(v) { osc(v, 'sine', v.f(150, .06), 78, .16, .12); noise(v, 'bandpass', v.f(420, .1), 260, .05, .05); },
    howl(v) { osc(v, 'sine', v.f(330, .05), 560, .4, .035, { a: .1 }); osc(v, 'sine', v.f(560, .04), 370, .7, .035, { dt: v.d(.38), a: .05, vib: [5, 7] }); v.wet(.5); },
    flutter(v) { for (let i = 0; i < 6; i++) noise(v, 'bandpass', v.f(1100, .2), 700, .03, .035, { dt: v.d(i * .05), q: 1.3 }); },
    toll(v) { metal(v, 196 * rate, 1.6, .07, [1, 2.4, 3.9]); v.wet(.6); },

    /* Fernkampf */
    twang(v) { // Bogensehne + Schwirren
      osc(v, 'triangle', v.f(300, .1), 270, .12, .07, { bend: .2 });
      noise(v, 'bandpass', 2600, 2600, .025, .04, { q: 2 });
      noise(v, 'bandpass', 3200, 1200, .16, .018, { dt: .03, q: 2 });
    },
    thunk(v) { noise(v, 'bandpass', v.f(1900, .2), 1200, .025, .05, { q: 2 }); osc(v, 'sine', v.f(260, .15), 140, .05, .045); },
    thwip(v) { noise(v, 'bandpass', v.f(1500, .2), 800, .05, .09, { q: 1.2 }); },
    throw(v) { noise(v, 'bandpass', v.f(450, .15), 1500, .2, .085, { a: .06, q: 1.4 }); },
    thump(v) { // Mörser: hohles Rohr-Plopp und tiefer Stoß
      osc(v, 'sine', v.f(90, .1), 40, .25, .15); noise(v, 'lowpass', 300, 100, .2, .09); noise(v, 'highpass', 2000, 1500, .03, .04);
      noise(v, 'bandpass', v.f(420, .08), 300, .16, .05, { q: 6 });
      v.wet(.3);
    },
    // Schüsse-Overhaul (18.11.): je Waffe ein eigener, kurzer Klang; Knall oben, Körper unten, Nachhall nur bei großen
    rifle(v) { // Sturmgewehr: trockener Knall, Körper, kurzer Nachhall übers Feld
      noise(v, 'highpass', v.f(2200, .15), 1300, .028, .05);
      noise(v, 'bandpass', v.f(1100, .15), 600, .06, .05, { q: 1.1 });
      osc(v, 'sine', v.f(170, .12), 60, .06, .06);
      noise(v, 'lowpass', 900, 250, .2, .012, { dt: .03, a: .02 });
      v.wet(.15);
    },
    mg(v) { // MG: kurzer, harter Tackerschlag (viele hintereinander). Knall und Körper im Mittenbereich, damit er auch auf
      // Laptop-Lautsprechern hörbar bleibt (ein reiner Tiefton um 130 Hz verschwindet dort, Rückmeldung Silas 18.11.)
      noise(v, 'highpass', v.f(2400, .12), 1600, .022, .055);
      noise(v, 'bandpass', v.f(1100, .12), 700, .05, .06, { q: 1.1 });
      osc(v, 'triangle', v.f(320, .1), 140, .05, .035);
      osc(v, 'sine', v.f(120, .1), 60, .05, .04);
      v.wet(.1);
    },
    sniper(v) { // Scharfschütze: scharfer Knall, Überschall-Peitsche, langer Nachhall
      noise(v, 'highpass', v.f(3200, .1), 2200, .02, .08);
      noise(v, 'bandpass', v.f(1900, .1), 650, .11, .065, { q: 1 });
      osc(v, 'sine', v.f(125, .1), 38, .14, .1, { a: .003 });
      noise(v, 'lowpass', 1100, 180, .6, .028, { dt: .07, a: .03 });
      v.wet(.45);
    },
    heliGun(v) { // Bordkanone des Hubschraubers: dumpfes Wummern mit hörbarem Knall in der Mitte
      noise(v, 'bandpass', v.f(1300, .12), 900, .035, .065, { q: 1.2 });
      osc(v, 'triangle', v.f(260, .1), 120, .06, .03);
      osc(v, 'sine', v.f(105, .1), 48, .08, .075);
      noise(v, 'bandpass', v.f(750, .15), 450, .05, .05, { q: 1.2 });
      v.wet(.12);
    },
    jetGun(v) { // Bordkanone des Jets: kurzes Brrrt aus fünf schnellen Schlägen
      for (let i = 0; i < 5; i++) {
        noise(v, 'bandpass', v.f(1200, .1), 800, .02, .048, { dt: v.d(i * .021), q: 1.4 });
        noise(v, 'highpass', v.f(2600, .1), 1800, .012, .03, { dt: v.d(i * .021) });
        osc(v, 'sine', v.f(95, .08), 60, .025, .03, { dt: v.d(i * .021) });
      }
      v.wet(.15);
    },
    bhit(v) { // Kugel im Körper: leises Klopfen
      noise(v, 'bandpass', v.f(1700, .2), 1100, .02, .03, { q: 2 });
      osc(v, 'sine', v.f(280, .15), 140, .03, .024);
    },
    bhitBig(v) { // Scharfschütze trifft: kräftiger Klatsch
      noise(v, 'bandpass', v.f(1200, .15), 600, .06, .07, { q: 1.2 });
      osc(v, 'sine', v.f(180, .1), 55, .11, .08);
    },
    zing(v) { // Querschläger: kurzes, leises Sirren
      osc(v, 'sine', v.f(2700, .15), 1300, .15, .012, { a: .004 });
      noise(v, 'highpass', 3500, 3000, .015, .015);
    },
    fireTwang(v) { RECIPES.twang(v); noise(v, 'lowpass', 300, 1500, .2, .045, { a: .04, dt: .01 }); },
    grenade(v) { // Granate: Wurf und zischende Lunte
      RECIPES.throw(v);
      noise(v, 'highpass', 4200, 5000, .35, .014, { a: .03, dt: .02 });
    },
    drop(v) { noise(v, 'bandpass', v.f(500, .15), 1100, .18, .05, { a: .05, q: 1.4 }); },   // Flugsaurier lässt den Stein los
    heave(v) { // Zyklop wirft: Ächzen und schwerer Luftzug
      osc(v, 'sawtooth', v.f(95, .1), 70, .22, .03, { lp: 500, a: .03 });
      noise(v, 'bandpass', v.f(260, .1), 800, .38, .09, { a: .06, q: 1.2 });
    },
    fireball(v) { // Feuerball: Wuff und Knistern
      noise(v, 'lowpass', 300, 1400, .28, .06, { a: .025 });
      osc(v, 'sine', v.f(120, .1), 210, .22, .04, { a: .02 });
      crackle(v, 4, .25, .03);
      v.wet(.25);
    },
    spit(v) { // Lama: "Ptui" mit kleinem Blubb
      noise(v, 'bandpass', v.f(2400, .15), 1100, .05, .055, { q: 2 });
      osc(v, 'sine', v.f(850, .12), 380, .045, .022);
      osc(v, 'sine', v.f(480, .15), 950, .035, .018, { dt: .035 });
    },
    shot(v) { // Gewehr: Knall, Körper, kurzer Nachklang
      noise(v, 'highpass', v.f(1400, .2), 900, .035, .06);
      noise(v, 'bandpass', v.f(2600, .2), 1400, .07, .06, { q: 1 });
      osc(v, 'sine', v.f(190, .15), 60, .05, .07);
      v.wet(.15);
    },
    cannon(v) { // Panzerkanone: scharfer Knall vorn, dann tiefer Donner
      noise(v, 'highpass', 3000, 2000, .02, .06);
      noise(v, 'highpass', 2000, 1000, .05, .07);
      osc(v, 'sine', v.f(70, .1), 28, .55, .3, { a: .004 });
      noise(v, 'lowpass', 1100, 160, .65, .26, { a: .003 });
      v.wet(.4);
    },
    rocket(v) { // Rakete: Zündknall, dann Fauchen, das sich entfernt
      noise(v, 'highpass', 2500, 1800, .025, .05);
      osc(v, 'sine', v.f(140, .1), 70, .06, .05);
      noise(v, 'bandpass', v.f(1400, .15), 2600, .45, .06, { a: .03, q: 1.2, dt: .015 });
      noise(v, 'lowpass', 400, 200, .45, .07);
      v.wet(.2);
    },
    hex(v) { osc(v, 'sine', v.f(520, .1), 880, .3, .04, { vib: [11, 25] }); noise(v, 'bandpass', 900, 1600, .25, .025); v.wet(.4); },

    /* Explosionen, Feuer, Elemente */
    boom(v, o) { explosion(v, Math.max(.7, (o.size || 40) / 40), .3); },
    fire(v) { noise(v, 'bandpass', v.f(650, .2), 900, .3, .07, { a: .03, q: .9 }); crackle(v, 5, .3, .035); },
    breath(v) { noise(v, 'lowpass', 900, 500, .5, .1, { a: .05 }); osc(v, 'sawtooth', v.f(70, .1), 55, .5, .03, { lp: 300, a: .05 }); crackle(v, 6, .45, .035); },
    ignite(v) { noise(v, 'lowpass', 200, 1600, .3, .09, { a: .06 }); osc(v, 'sine', 90, 180, .25, .05, { a: .05 }); },
    crackle(v) { crackle(v, 2, .08, .025); },
    hiss(v) { noise(v, 'highpass', 2200, 3500, .35, .045, { a: .02 }); },
    sizzle(v) { noise(v, 'highpass', 3000, 4500, .45, .025, { a: .04 }); crackle(v, 5, .4, .015); osc(v, 'sine', v.f(150, .3), 260, .08, .03, { dt: .1 }); },
    splash(v) {
      noise(v, 'bandpass', v.f(1100, .2), 2600, .12, .08, { q: .8 });
      noise(v, 'highpass', 3000, 2000, .3, .03, { dt: .04 });
      for (let i = 0; i < 3; i++) osc(v, 'sine', v.f(420 + i * 160, .3), 900, .05, .03, { dt: .08 + i * .06 });
    },
    whoosh(v) { noise(v, 'bandpass', v.f(400, .15), 1500, .32, .07, { a: .1, q: 1.5 }); },
    // Lufteinheiten (18.11.): Bombe pfeift im Fall (fallender Sinus), Jet donnert im Überflug vorbei
    whistle(v) { osc(v, 'sine', v.f(1500, .08), 520, .7, .035, { a: .05, vib: [7, 12] }); },
    jet(v) { noise(v, 'bandpass', v.f(1800, .1), 380, 1.1, .08, { a: .25, q: .7 }); noise(v, 'lowpass', 500, 160, 1.0, .07, { a: .3 }); },
    // Jet-Rework (25.11.): Überschallknall (doppelter Peitschenknall, dann Donnergrollen und Nachbrenner-Fauchen),
    // Täuschkörper (drei kurze Zisch-Plopps)
    sonic(v) {
      noise(v, 'highpass', 900, 600, .05, .16); noise(v, 'highpass', 900, 600, .05, .13, { dt: .09 });
      noise(v, 'lowpass', 420, 60, 1.4, .14, { a: .03, dt: .02 });
      noise(v, 'bandpass', v.f(1400, .1), 300, 1.2, .07, { a: .1, q: .6, dt: .05 });
      v.wet(.4);
    },
    flare(v) { for (let i = 0; i < 3; i++) { noise(v, 'highpass', 2600, 1600, .14, .045, { dt: i * .08, a: .01 }); osc(v, 'sine', v.f(700, .2), 300, .08, .02, { dt: i * .08 }); } },
    wind(v) { noise(v, 'bandpass', 300, 900, .8, .08, { a: .25, q: 1.2 }); noise(v, 'bandpass', 900, 400, .7, .05, { a: .3, dt: .1, q: 2 }); },
    crash(v) { explosion(v, 1.4, .3); metal(v, v.f(380, .1), .5, .04); },

    /* Zauber */
    laser(v) { // Laserbot: hohes, schnell fallendes Sirren
      osc(v, 'sawtooth', v.f(1900, .12), 320, .14, .028, { lp: 4200 });
      noise(v, 'highpass', 3200, 2400, .05, .03);
    },
    zap(v) { // Blitz: Knall, elektrisches Sirren, Donner
      noise(v, 'highpass', 2500, 1800, .06, .1);
      osc(v, 'square', v.f(140, .2), 70, .16, .035, { lp: 2500, vib: [60, 80] });
      noise(v, 'lowpass', 500, 80, 1.1, .13, { dt: .06, a: .08 });
      v.wet(.5);
    },
    meteor(v) { explosion(v, 3, .34); noise(v, 'lowpass', 300, 60, 1.6, .12, { a: .2 }); },
    wall(v) { osc(v, 'sine', v.f(80, .1), 40, .3, .16); noise(v, 'bandpass', 600, 250, .45, .08, { a: .05 }); crackle(v, 5, .3, .03); },
    fizzle(v) { osc(v, 'sine', v.f(700, .1), 180, .18, .03); noise(v, 'highpass', 3000, 3000, .08, .02); },
    heal(v) { osc(v, 'sine', v.f(880, .03), 880, .3, .025, { a: .02 }); osc(v, 'sine', v.f(1320, .03), 1320, .35, .018, { dt: .06, a: .02 }); v.wet(.5); },
    rise(v) { osc(v, 'sine', v.f(95, .1), 70, .7, .035, { a: .2, vib: [4, 5] }); noise(v, 'lowpass', 500, 200, .6, .04, { a: .2 }); v.wet(.6); },

    /* Tode */
    die(v, o) { // "Uff": Sägezahn durch zwei Formanten, kleinere Einheiten etwas höher
      const f = v.f(210 * 9 / Math.max(6, o.size || 9), .18);
      osc(v, 'sawtooth', f, f * .6, .17, .22, { bp: v.f(750, .1), q: 4, a: .01 });
      osc(v, 'sawtooth', f, f * .6, .17, .11, { bp: v.f(1150, .1), q: 5, a: .01 });
      noise(v, 'lowpass', 400, 200, .07, .05, { dt: .05 });
    },
    dieBeast(v, o) { // Jaulen (klein) bis Brüllen (groß)
      const s = Math.max(6, o.size || 12), f = v.f(520 * 8 / s, .15);
      osc(v, 'sawtooth', f * 1.15, f * .55, .28 + s * .012, .045, { lp: 1600, a: .015, vib: [7, f * .03] });
      if (s > 13) noise(v, 'lowpass', 400, 150, .3, .06);
    },
    dieBug(v) { osc(v, 'sine', v.f(1400, .2), 500, .07, .02); },
    dieSpirit(v) { osc(v, 'sine', v.f(820, .1), 220, .6, .04, { vib: [6, 20], a: .03 }); v.wet(.7); },
    dieMetal(v) { explosion(v, 1.3, .26); metal(v, v.f(300, .15), .6, .045); crackle(v, 8, .5, .04); },
  };

  return audio;
}
