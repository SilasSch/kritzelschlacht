// Die Noten der Kritzel-Musik (rein, kein WebAudio). Zwei Stücke mit demselben Motiv: 'plan' (G-Dur, gemütlich, Ukulele,
// Glockenspiel, gepfiffen, der Bleistift ist der Shaker) und 'fight' (e-Moll, schneller, mit Trommeln). Im Kampf spielt je
// nach Armee ein anderes Instrument die Melodie (BANDS, nach UNITS.cat).
//
// Schreibweise: Melodie je Takt als "ton:achtel", '-' = Pause (Summe 8). Trommeln: 16 Schritte je Takt, 0–9 = Lautstärke.

const NOTE = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
export function midi(s) {
  const m = /^([a-g])(#?)(\d)$/.exec(s);
  if (!m) throw new Error('Note? ' + s);
  return 12 * (+m[3] + 1) + NOTE[m[1]] + (m[2] ? 1 : 0);
}
export function parseBar(txt) {
  const out = []; let t = 0;
  for (const tok of txt.trim().split(/\s+/)) {
    const [n, l] = tok.split(':'), len = +l || 1;
    if (n !== '-') out.push({ t, len, midi: midi(n) });
    t += len;
  }
  return { notes: out, len: t };
}

// Griffe der Ukulele (vier Saiten), Grundton für den Bass
export const CHORDS = {
  G: { root: 'g2', uke: ['g4', 'd4', 'g4', 'b4'] }, Em: { root: 'e2', uke: ['g4', 'e4', 'g4', 'b4'] },
  C: { root: 'c3', uke: ['g4', 'c4', 'e4', 'c5'] }, D: { root: 'd3', uke: ['a4', 'd4', 'f#4', 'a4'] },
  Am: { root: 'a2', uke: ['a4', 'c4', 'e4', 'a4'] }, Bm: { root: 'b2', uke: ['b4', 'd4', 'f#4', 'b4'] },
  B: { root: 'b2', uke: ['b4', 'd#4', 'f#4', 'b4'] },
};

const PLAN_A = {
  chords: ['G', 'Em', 'C', 'D', 'G', 'Em', 'Am D', 'G'],
  tune: ['d5 g5 b5:2 a5 g5 d5:2', 'e5 g5 b5:2 a5 g5 e5:2', 'c5 e5 g5:2 e5 g5 a5 g5', 'f#5 g5 a5:4 -:2',
    'd5 g5 b5:2 d6 b5 d6:2', 'b5 a5 g5:2 e5 g5 e5:2', 'a5 g5 e5:2 f#5 g5 a5:2', 'g5:4 -:4'],
};
const PLAN_B = {
  chords: ['C', 'D', 'Bm', 'Em', 'C', 'D', 'G', 'D'],
  tune: ['e5:2 g5:2 c6:3 b5', 'a5:2 f#5:2 d5:4', 'd5:2 f#5:2 b5:3 a5', 'g5:2 e5:2 b4:4',
    'c5 e5 g5 c6 b5:2 g5:2', 'a5 b5 a5 f#5 d5:4', 'b5:2 d5:2 g5:4', 'f#5 e5 d5:2 -:4'],
};
const REST = n => Array(n).fill('-:8');
const FIGHT_A = {
  chords: ['Em', 'Em', 'C', 'D', 'Em', 'Em', 'C', 'B'],
  tune: ['b4 e5 g5:2 f#5 e5 b4:2', 'b4 e5 g5:2 a5 g5 e5:2', 'c5 e5 g5:2 e5 g5 c6:2', 'b5 a5 f#5:2 d5:2 -:2',
    'b4 e5 g5:2 b5 g5 b5:2', 'e6:2 d6 b5 g5:2 e5:2', 'c6:2 b5 a5 g5:2 e5:2', 'f#5:2 d#5:2 b4:4'],
};
const FIGHT_B = {
  chords: ['Am', 'Em', 'Am', 'B', 'C', 'D', 'Am', 'B'],
  tune: ['a5:3 b5 c6:2 a5:2', 'g5:3 a5 b5:4', 'c6:2 a5:2 e5:2 a5:2', 'b5:2 a5 f#5 d#5:4',
    'e5 g5 c6:2 g5 c6 e6:2', 'd6:2 c6 a5 f#5:4', 'c6 b5 a5:2 e5:2 c5:2', 'd#5:2 f#5:2 b5:4'],
};

// Abschnitte: lead = Instrument der Melodie ('*' = Instrument der Armee), dbl = zweite Stimme eine Oktave versetzt
export const SONGS = {
  plan: {
    bpm: 104, swing: .6,
    sections: [
      { chords: ['G', 'C', 'G', 'D'], tune: REST(4), uke: 'pick' },
      { ...PLAN_A, lead: 'glock', uke: 'pick' },
      { ...PLAN_A, lead: 'whistle', uke: 'strum', drums: 1 },
      { ...PLAN_B, lead: 'whistle', uke: 'strum', drums: 1 },
      { chords: ['Em', 'C', 'G', 'D', 'Em', 'C', 'Am', 'D'], tune: REST(8), uke: 'pick', drums: 1, sparkle: 1 },
      { ...PLAN_A, lead: 'whistle', dbl: 'glock', uke: 'strum', drums: 1 },
    ],
    drums: { scratch: '0030504030305040', tap: '0000500000005000' },
  },
  fight: {
    bpm: 128, swing: .5,
    sections: [
      { chords: ['Em', 'Em'], tune: REST(2), drums: 1, fill: 1 },
      { ...FIGHT_A, lead: '*', drums: 1, fill: 1 },
      { ...FIGHT_B, lead: '*', drums: 1, uke: 'chop', fill: 1 },
      { chords: ['Em', 'C', 'D', 'B'], tune: REST(4), drums: 1, fill: 1 },
      { ...FIGHT_A, lead: '*', dbl: 'uke', drums: 1, uke: 'chop', fill: 1 },
    ],
  },
};
// Kampf je Einheiten-Kategorie: Melodie-Instrument, Oktave dazu, Trommeln
export const BANDS = {
  armee: { lead: 'fife', oct: 0, drums: { snare: '7003500370035033', roll: '0020022000200200', kick: '8000000080000000' } },
  tiere: { lead: 'marimba', oct: 0, drums: { bongoLo: '8000060080000600', bongoHi: '0030500300305033', kick: '7000000070000000' } },
  mythisch: { lead: 'box', oct: 0, drums: { tomLo: '8000008000800000', tomHi: '0000500000005050', hat: '3030303030303030' } },
  modern: { lead: 'gtr', oct: -12, drums: { kick: '9000009090000000', snare: '0000800000008000', hat: '5030503050305033' } },
  schrott: { lead: 'chip', oct: 0, drums: { kick: '9000900090009000', clank: '0000500300005030', hat: '0050005000500050' } },
  urzeit: { lead: 'ocarina', oct: -12, drums: { tomLo: '9000009000900000', tomHi: '0000600600006000', tap: '0030003000300030' } },
};
export const bandOf = cat => BANDS[cat] || BANDS.armee;

// Grundpegel je Instrument (Spitze der Wellenform ist 1)
export const LEVEL = { uke: .17, bass: .3, glock: .13, whistle: .13, fife: .1, ocarina: .17, marimba: .24, box: .15, gtr: .1, chip: .085,
  scratch: .1, tap: .09, kick: .34, snare: .15, roll: .07, hat: .06, tomLo: .32, tomHi: .22, bongoLo: .17, bongoHi: .13, clank: .06 };
const PAN = { uke: -.3, glock: .3, box: .15, scratch: .35, hat: .3, tap: -.2, tomHi: .25, tomLo: -.15, bongoHi: .25, bongoLo: -.2, clank: .3, roll: -.1 };

export const barSeconds = song => 240 / SONGS[song].bpm;

// Ein Takt -> [{ t, dur (Sekunden ab Taktbeginn), inst, midi, g, pan }], nach t sortiert
export function barEvents(song, si, bar, cat) {
  const S = SONGS[song], sec = S.sections[si], band = bandOf(cat), e8 = 30 / S.bpm, out = [];
  // Swing: das zweite Achtel jedes Paars kommt später (at rechnet in Achteln, auch gebrochen)
  const at = x => { const p = Math.floor(x / 2), r = (x - p * 2) / 2; return (p * 2 + 2 * (r < .5 ? r * 2 * S.swing : S.swing + (r - .5) * 2 * (1 - S.swing))) * e8; };
  const add = (x, len, inst, m, v = 1) => out.push({ t: at(x), dur: len * e8 * .92, inst, midi: m, g: LEVEL[inst] * v, pan: PAN[inst] || 0 });
  // Melodie
  const lead = sec.lead === '*' ? band.lead : sec.lead, oct = sec.lead === '*' ? band.oct : 0;
  if (lead) for (const n of parseBar(sec.tune[bar]).notes) {
    add(n.t, n.len, lead, n.midi + oct, n.t % 4 === 0 ? 1 : .85);
    if (sec.dbl) add(n.t, n.len, sec.dbl, n.midi + (sec.dbl === 'uke' ? 0 : 12), .5);
  }
  // Akkorde: ein oder zwei je Takt
  const ch = sec.chords[bar].split(' ').map(c => CHORDS[c]), half = 8 / ch.length;
  ch.forEach((c, ci) => {
    const x0 = ci * half, root = midi(c.root), strings = c.uke.map(midi);
    if (song === 'plan') { add(x0, 2, 'bass', root); if (half > 4) add(4, 2, 'bass', root + (root > 45 ? -5 : 7), .8); }
    else for (let i = 0; i < half; i++) add(x0 + i, 1, 'bass', root + (i % 4 === 3 ? 12 : 0), i % 2 ? .6 : .9);
    if (sec.uke === 'pick') for (let i = 0; i < half; i++) add(x0 + i, 2, 'uke', strings[[1, 2, 3, 0, 1, 3, 2, 0][i]], i % 4 ? .7 : .95);
    if (sec.uke === 'strum') for (const [x, up, v] of [[2, 0, .6], [3, 1, .4], [6, 0, .6], [7, 1, .4]]) if (x >= x0 && x < x0 + half)
      (up ? [...strings].reverse() : strings).forEach((m, k) => add(x + k * .05, 2, 'uke', m, v));
    if (sec.uke === 'chop') for (const x of [2, 6]) strings.forEach((m, k) => add(x + k * .03, 1, 'uke', m, .45));
  });
  if (sec.sparkle && bar % 2) strandOf(sec.chords[bar]).forEach((m, k) => add(4 + k, 1, 'glock', m, .6));
  // Trommeln; letzter Takt eines Abschnitts im Kampf: Wirbel in den nächsten Abschnitt
  if (sec.drums) {
    const D = S.drums || band.drums, last = sec.fill && bar === sec.chords.length - 1;
    for (const inst of Object.keys(D)) for (let i = 0; i < 16; i++) if (+D[inst][i] && !(last && i >= 12)) add(i / 2, 1, inst, 0, D[inst][i] / 8);
    if (last) { const f = 'snare' in D ? 'snare' : 'tomHi' in D ? 'tomHi' : 'bongoHi' in D ? 'bongoHi' : 'clank'; for (let i = 12; i < 16; i++) add(i / 2, 1, f, 0, .5 + (i - 12) * .15); }
  }
  return out.sort((a, b) => a.t - b.t);
}
const strandOf = c => { const s = CHORDS[c.split(' ')[0]].uke.map(midi).sort((a, b) => a - b); return [s[1] + 12, s[2] + 12, s[3] + 12, s[1] + 24]; };
