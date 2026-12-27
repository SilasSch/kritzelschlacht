// Umgebungsgeräusche (Overhaul 27.12.): leiser Wind in Böen, Vögel im Wald, Plätschern am Wasser, Feuerknistern, Blubbern
// der Lava, Regen, eisiger Wind im Winter. Alles berechnet, keine Audiodateien. Der Pegel folgt dem, was im Bild ist
// (Kamera); im Kampf treten Vögel und Wind zurück. Hängt sich wie die Musik an den laufenden AudioContext.
const LEVEL = { wind: .05, water: .055, fire: .075, rain: .09, lava: .035 };
const STEP = 18;   // Abtastschritt der Karte in Zellen-px beim Mischen

// Anteile der Geländearten im Kameraausschnitt (rein, getestet)
export function scenery(world, cam, burning = 0) {
  const n = { 1: 0, 2: 0, 3: 0 }; let all = 0;
  const x0 = Math.max(0, cam.x), y0 = Math.max(0, cam.y), x1 = Math.min(world.W, cam.x + cam.viewW / cam.zoom), y1 = Math.min(world.H, cam.y + cam.viewH / cam.zoom);
  for (let y = y0 + 5; y < y1; y += STEP * 2) for (let x = x0 + 5; x < x1; x += STEP * 2) { const t = world.terr[(y / 10 | 0) * world.GW + (x / 10 | 0)]; all++; if (t in n) n[t]++; }
  const f = v => Math.min(1, Math.sqrt(v / Math.max(1, all)) * 1.7);
  return { water: f(n[1]), lava: f(n[2]), wood: f(n[3]), fire: Math.min(1, burning / 14), rain: world.weather === 'regen' ? 1 : 0, winter: world.winter === true ? 1 : 0 };
}

export function createAmbience() {
  let AC = null, bus, ch = {}, nextBird = 0, nextPop = 0, on = true, last = 0;
  function loop(type, f, q, rate = 1) {
    const s = AC.createBufferSource(); s.buffer = noise; s.loop = true; s.playbackRate.value = rate;
    const b = AC.createBiquadFilter(), g = AC.createGain(); b.type = type; b.frequency.value = f; b.Q.value = q; g.gain.value = 0;
    s.connect(b); b.connect(g); g.connect(bus); s.start(0, Math.random() * 3); return { b, g };
  }
  let noise;
  function attach(ctx, dest) {
    if (AC) return; AC = ctx;
    noise = AC.createBuffer(1, AC.sampleRate * 4, AC.sampleRate); const d = noise.getChannelData(0); let br = 0;
    for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1; br = br * .97 + w * .03; d[i] = w * .35 + br * 3; }
    for (let i = 0, n = AC.sampleRate * .05 | 0; i < n; i++) { const k = i / n; d[i] = d[i] * k + d[d.length - n + i] * (1 - k); }   // Naht der Schleife weich
    bus = AC.createGain(); bus.gain.value = 1; bus.connect(dest);
    ch = { wind: loop('bandpass', 420, .8), water: loop('bandpass', 900, .7, .8), fire: loop('lowpass', 700, .6, .7), rain: loop('highpass', 1800, .4, 1.1), lava: loop('lowpass', 130, 1.2, .5) };
  }
  function chirp(t, vol) {   // Vogel: zwei bis fünf kurze, gleitende Pfiffe
    const base = 2300 + Math.random() * 1700, n = 2 + (Math.random() * 4 | 0), up = Math.random() < .5 ? 1.25 : .8, p = AC.createStereoPanner ? AC.createStereoPanner() : null;
    if (p) { p.pan.value = Math.random() * 1.4 - .7; p.connect(bus); }
    for (let i = 0; i < n; i++) {
      const o = AC.createOscillator(), g = AC.createGain(), a = t + i * (.09 + Math.random() * .05); o.type = 'sine';
      o.frequency.setValueAtTime(base * (1 + (i % 2) * .12), a); o.frequency.exponentialRampToValueAtTime(base * up, a + .07);
      g.gain.setValueAtTime(.0001, a); g.gain.linearRampToValueAtTime(vol, a + .015); g.gain.exponentialRampToValueAtTime(.0001, a + .085);
      o.connect(g); g.connect(p || bus); o.start(a); o.stop(a + .1);
    }
  }
  function blip(t, f0, f1, dur, vol) { const o = AC.createOscillator(), g = AC.createGain(); o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur); g.gain.setValueAtTime(.0001, t); g.gain.linearRampToValueAtTime(vol, t + .01); g.gain.exponentialRampToValueAtTime(.0001, t + dur); o.connect(g); g.connect(bus); o.start(t); o.stop(t + dur + .02); }
  // etwa viermal je Sekunde; fight: gerade Kampf, paused: Pause
  function update(world, cam, { fight = false, paused = false } = {}) {
    if (!AC || AC.state !== 'running') return;
    const t = AC.currentTime; if (t - last < .25) return; last = t;
    let burning = 0; for (const u of world.units) if (u.alive && u.burnT > 0) burning++;
    const s = scenery(world, cam, burning + (world.fires ? world.fires.size || world.fires.length || 0 : 0) * .4), k = on && !paused ? 1 : 0, duck = fight ? .45 : 1;
    const gust = .55 + .45 * Math.sin(t * .37) * Math.sin(t * .13 + 1), set = (c, v, tc = .5) => c.g.gain.setTargetAtTime(v * k, t, tc);
    set(ch.wind, LEVEL.wind * (s.winter ? 1.9 : .7) * gust * duck); ch.wind.b.frequency.setTargetAtTime((s.winter ? 620 : 380) + 260 * gust, t, .8);
    set(ch.water, LEVEL.water * s.water * (.8 + .2 * Math.sin(t * 1.1)) * duck); set(ch.fire, LEVEL.fire * s.fire, .25); set(ch.rain, LEVEL.rain * s.rain); set(ch.lava, LEVEL.lava * s.lava * 2);
    if (!k) return;
    if (t > nextBird) { nextBird = t + 2.5 + Math.random() * (fight ? 14 : 7); if (!s.winter && !s.rain && !fight && Math.random() < .35 + .65 * s.wood) chirp(t + .05, .012 + .014 * s.wood); }
    if (t > nextPop) { nextPop = t + .3 + Math.random() * 1.1; if (s.lava > .1) blip(t, 70 + Math.random() * 60, 190, .12, .05 * s.lava); if (s.water > .1 && Math.random() < .5) blip(t + .1, 420 + Math.random() * 300, 900, .05, .012 * s.water); }
  }
  return { attach, update, setOn(v) { on = v; } };
}
