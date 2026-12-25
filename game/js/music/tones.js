// Instrumente der Kritzel-Band: jede Note wird einmal als kurze Wellenform berechnet (rein, kein WebAudio, keine
// Audiodateien) und dann nur noch abgespielt. Das kostet im Kampf fast nichts und läuft auch im Claude-Artifact.
// renderTone(inst, midi, dur) -> Float32Array mit SR Abtastwerten je Sekunde, Spitze höchstens 1.
export const SR = 24000;
export const hz = midi => 440 * Math.pow(2, (midi - 69) / 12);

// Eigener kleiner Zufall: gleiche Note klingt immer gleich (und Math.random/world.rng bleiben unberührt)
function noiseGen(seed) {
  let s = (seed * 7919 + 17) >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 2147483648 - 1; };
}
const buf = sec => new Float32Array(Math.max(1, Math.round(sec * SR)));

// Teiltöne [Vielfaches, Pegel, Abklingzeit s]: Glocken, Stäbe, Bass
function partials(f, sec, parts, attack = .002) {
  const out = buf(sec);
  for (const [m, a, d] of parts) {
    if (f * m > SR * .45) continue;
    const w = 2 * Math.PI * f * m / SR;
    for (let i = 0; i < out.length; i++) out[i] += Math.sin(w * i) * a * Math.exp(-i / (SR * d));
  }
  for (let i = 0, n = attack * SR; i < n && i < out.length; i++) out[i] *= i / n;
  return out;
}
// Gezupfte Saite (Karplus-Strong): Rauschen läuft durch eine Schleife von einer Schwingung Länge und wird dabei weicher
function pluck(f, sec, { damp = .5, decay = .996, soft = .5, seed = 1 } = {}) {
  const out = buf(sec), rnd = noiseGen(seed);
  // Schleifenlänge = ganze Takte + Mittelung (damp) + Allpass für den Rest, sonst wären hohe Töne verstimmt
  const period = SR / f - damp;
  let N = Math.floor(period), frac = period - N;
  if (frac < .2) { N--; frac++; }
  const c = (1 - frac) / (1 + frac), line = new Float32Array(N);
  let lp = 0, mean = 0;
  for (let i = 0; i < N; i++) { lp += (rnd() - lp) * soft; line[i] = lp; mean += lp / N; }
  for (let i = 0; i < N; i++) line[i] -= mean;
  let p = 0, prev = 0, apX = 0, apY = 0;
  for (let i = 0; i < out.length; i++) {
    const x = line[p];
    out[i] = x;
    const y = ((1 - damp) * x + damp * prev) * decay; prev = x;
    const a = c * y + apX - c * apY; apX = y; apY = a;
    line[p] = a; p = (p + 1) % N;
  }
  return out;
}
// Geblasener Ton: Obertöne, Atemrauschen, einsetzendes Vibrato, kleiner Anlauf von unten
function blown(f, dur, { harm, breath = .03, vib = .006, scoop = .03, attack = .035, seed = 3 }) {
  const rel = .09, out = buf(dur + rel), rnd = noiseGen(seed);
  let ph = 0, n1 = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / SR, v = Math.min(1, Math.max(0, (t - .18) / .2)) * vib * Math.sin(2 * Math.PI * 5.4 * t);
    ph += 2 * Math.PI * f * (1 + v - scoop * Math.exp(-t / .02)) / SR;
    let s = 0;
    for (let h = 0; h < harm.length; h++) if (f * (h + 1) < SR * .45) s += harm[h] * Math.sin(ph * (h + 1));
    n1 += (rnd() - n1) * .35;
    const e = Math.min(1, t / attack) * (t > dur ? Math.max(0, 1 - (t - dur) / rel) : 1) * (.8 + .2 * Math.exp(-t / .15));
    out[i] = (s + n1 * breath) * e;
  }
  return out;
}
// Rauschen durch einen Bandpass (zweipolig), Hüllkurve env(t)
function noiseBand(sec, f, q, env, seed) {
  const out = buf(sec), rnd = noiseGen(seed), k = 2 * Math.sin(Math.PI * Math.min(f, SR / 6.5) / SR);
  let lo = 0, bp = 0;
  for (let i = 0; i < out.length; i++) {
    lo += k * bp; bp += k * (rnd() - lo - bp / q);
    out[i] = bp * env(i / SR);
  }
  return out;
}
const drop = (f0, f1, sec, bend, dec) => {   // Trommelfell: Ton fällt von f0 auf f1
  const out = buf(sec); let ph = 0;
  for (let i = 0; i < out.length; i++) { const t = i / SR; ph += 2 * Math.PI * (f1 + (f0 - f1) * Math.exp(-t / bend)) / SR; out[i] = Math.sin(ph) * Math.exp(-t / dec) * Math.min(1, t / .002); }
  return out;
};
const mixIn = (a, b, g) => { for (let i = 0; i < b.length && i < a.length; i++) a[i] += b[i] * g; return a; };
const decay = d => t => Math.exp(-t / d) * Math.min(1, t / .001);

// Töne: (Frequenz, Dauer s) -> Wellenform
const PITCHED = {
  uke: f => pluck(f, .9, { damp: .5, decay: .994, soft: .55 }),
  bass: f => partials(f, .7, [[1, 1, .26], [2, .45, .16], [3, .18, .09], [4, .08, .05]], .005),
  glock: f => partials(f, 1.1, [[1, 1, .32], [2.76, .3, .12], [5.4, .12, .05]]),
  whistle: (f, d) => blown(f, d, { harm: [1, .06, .03], breath: .1 }),
  fife: (f, d) => blown(f, d, { harm: [1, .4, .22, .1, .05], breath: .08, vib: .004, attack: .02 }),
  ocarina: (f, d) => blown(f, d, { harm: [1, .04, .14], breath: .16, scoop: .05, vib: .009 }),
  marimba: f => partials(f, .6, [[1, 1, .16], [3.93, .28, .05], [9.2, .08, .02]], .001),
  box: f => partials(f, 1.2, [[1, 1, .38], [2, .25, .3], [3.01, .18, .14], [6.2, .08, .04]], .001),
  gtr: (f, d) => { const a = pluck(f, d + .06, { damp: .35, decay: .998, soft: .8, seed: 5 }); for (let i = 0; i < a.length; i++) a[i] = Math.tanh(a[i] * 5) * Math.min(1, (a.length - i) / (SR * .05)); return lowpass(a, .45); },
  chip: (f, d) => {   // Rechteck 25 %, aus Teiltönen gebaut (kein Aliasing)
    const out = buf(d + .03);
    for (let h = 1; h <= 14 && f * h < SR * .45; h++) { const a = Math.sin(Math.PI * h * .25) / h, w = 2 * Math.PI * f * h / SR; for (let i = 0; i < out.length; i++) out[i] += a * Math.sin(w * i); }
    for (let i = 0; i < out.length; i++) out[i] *= Math.min(1, i / 60, (out.length - i) / 500) * (.55 + .45 * Math.exp(-i / (SR * .08)));
    return out;
  },
};
function lowpass(a, k) { let y = 0; for (let i = 0; i < a.length; i++) { y += (a[i] - y) * k; a[i] = y; } return a; }

const DRUMS = {
  // Bleistift: zwei kurze Striche hin und her (der Shaker der Band)
  scratch: () => noiseBand(.13, 3300, 1.6, t => Math.sin(Math.PI * Math.min(1, t / .05)) * (t < .05 ? .7 : 0) + (t > .06 ? Math.sin(Math.PI * Math.min(1, (t - .06) / .07)) : 0), 11),
  tap: () => partials(820, .1, [[1, 1, .02], [1.52, .6, .014]], .001),               // Finger auf der Tischplatte
  kick: () => drop(150, 52, .3, .03, .1),
  snare: () => mixIn(noiseBand(.2, 2600, .8, decay(.05), 21), drop(260, 180, .12, .02, .04), .7),
  roll: () => mixIn(noiseBand(.1, 2600, .8, decay(.025), 22), drop(240, 180, .08, .02, .02), .4),
  hat: () => noiseBand(.06, 3600, .7, decay(.014), 23),
  tomLo: () => mixIn(drop(150, 74, .45, .04, .15), noiseBand(.05, 500, 1, decay(.012), 24), .5),
  tomHi: () => mixIn(drop(230, 118, .35, .03, .11), noiseBand(.05, 700, 1, decay(.012), 25), .5),
  bongoLo: () => drop(290, 210, .2, .01, .06),
  bongoHi: () => drop(430, 330, .15, .008, .04),
  clank: () => partials(610, .3, [[1, .7, .06], [1.83, .7, .05], [2.91, .5, .07], [4.7, .4, .03]], .001),
};
export const isDrum = inst => inst in DRUMS;
export const INSTRUMENTS = [...Object.keys(PITCHED), ...Object.keys(DRUMS)];
// Nur geblasene und elektrische Töne hängen von der Dauer ab, gezupfte und geschlagene klingen aus
const SUSTAINED = new Set(['whistle', 'fife', 'ocarina', 'gtr', 'chip']);
export const toneKey = (inst, midi, dur) => isDrum(inst) ? inst : SUSTAINED.has(inst) ? `${inst}:${midi}:${dur.toFixed(2)}` : `${inst}:${midi}`;

export function renderTone(inst, midi, dur = .3) {
  const a = isDrum(inst) ? DRUMS[inst]() : PITCHED[inst](hz(midi), Math.max(.06, dur));
  let pk = 0;
  for (let i = 0; i < a.length; i++) pk = Math.max(pk, Math.abs(a[i]));
  const n = Math.min(a.length, SR * .012 | 0), g = pk ? 1 / pk : 0;
  for (let i = 0; i < a.length; i++) a[i] *= g;
  for (let i = 0; i < n; i++) a[a.length - 1 - i] *= i / n;   // kein Knacks am Ende
  return a;
}
