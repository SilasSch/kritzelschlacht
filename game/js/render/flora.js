// Pflanzen und Steine auf dem Blatt (Overhaul 27.12.): Bäume mit Stamm und Krone im Wald, verkohlte Stümpfe in der
// Asche, Schilf und Seerosen am Wasser, Ranken in den Dornen, Brocken im Geröll, Grasbüschel und Blümchen auf freiem
// Papier. Alles wiegt sich im selben Wind: Böen laufen als Welle von links nach rechts übers Feld.
// Reine Optik aus world.terr (festes, verwürfeltes Raster): dieselbe Karte sieht immer gleich aus. Hohe Pflanzen sortiert
// der Renderer mit den Einheiten nach y (tall); flache liegen in einer eigenen Liste direkt auf dem Boden (flat).
/* global PIXI */
import { CELL } from '../data.js';

const O = '#2a2a33', TAU = Math.PI * 2, S = 4;
export const GRID = 28;   // Raster der Bäume in Welt-px
const hh = (x, y, k = 0) => { const s = Math.sin(x * 127.1 + y * 311.7 + k * 74.7) * 43758.5453; return s - Math.floor(s); };

// Wind an der Stelle (x, y): -1..1, ruhige Grundbewegung plus durchlaufende Böe
export function windAt(x, y, t) {
  const gust = Math.max(0, Math.sin(t * .55 - x * .0042 + Math.sin(y * .006) * .8));
  return .30 * Math.sin(t * 1.7 + x * .021 + y * .013) + gust * gust * (.55 + .25 * Math.sin(t * 5.2 + x * .05));
}

// Baumgröße: meist mittel, dazwischen Schösslinge und einzelne alte Bäume (Waldfotos: nie alle gleich hoch)
const treeSize = (h, h2) => (h2 < .16 ? .58 + .2 * h : h2 > .86 ? 1.22 + .22 * h : .82 + .34 * h);
// Farbstich je Baum: kein Grün wie das andere
const TINTS = [0xffffff, 0xf4f7e2, 0xe4efe6, 0xfff6dc, 0xdfe9dc, 0xeef6ea];

// Was wächst im Feld (i, j)? Liefert Einträge { x, y, k (Art), v (Variante), s (Größe), tall } (rein, getestet)
export function growAt(terrAt, i, j, winter) {
  const h = hh(i, j), h2 = hh(i, j, 1), h3 = hh(i, j, 2);
  const x = (i + .5 + (h - .5) * .72) * GRID, y = (j + .5 + (h2 - .5) * .72) * GRID, t = terrAt(x, y);
  const around = d => [terrAt(x - d, y), terrAt(x + d, y), terrAt(x, y - d), terrAt(x, y + d)];
  if (t === 3) return h3 < .93 ? { x, y, k: 'tree', v: h3 < .34 ? 0 : h3 < .60 ? 1 : h3 < .84 ? 2 : 3, s: treeSize(h, h2), tall: true } : { x, y, k: 'bush', v: 0, s: .8 + .4 * h, tall: true };
  if (t === 5) return h3 < .7 ? { x, y, k: 'stump', v: h < .5 ? 0 : 1, s: .8 + .4 * h2, tall: true } : null;
  if (t === 6) return h3 < .85 ? { x, y, k: 'briar', v: h < .5 ? 0 : 1, s: .85 + .4 * h2, tall: true } : null;
  if (t === 7) return { x, y, k: 'stone', v: h3 < .4 ? 0 : h3 < .75 ? 1 : 2, s: .8 + .6 * h2, tall: false };
  if (t === 1) {
    const shore = around(16).some(a => a !== 1), wide = around(48).every(a => a === 1);
    if (shore) return h3 < .30 ? { x, y, k: 'reed', v: h < .5 ? 0 : 1, s: .8 + .4 * h2, tall: true } : null;
    return !wide && h3 < .16 ? { x, y, k: 'lily', v: h < .3 ? 1 : 0, s: .8 + .5 * h2, tall: false } : null;
  }
  if (t === 9) return h3 < .4 ? { x, y, k: 'tuft', v: 3, s: .8 + .4 * h2, tall: false } : null;
  if (t === 0) {
    if (around(20).some(a => a === 2 || a === 4 || a === 8)) return null;
    // Gras wächst in Flecken: weiches Rauschen über das Feld entscheidet, wo überhaupt etwas steht
    const patch = Math.sin(x * .0113 + 1.3) * Math.sin(y * .0157 + .6) + .55 * Math.sin(x * .023 - y * .019);
    if (patch < .5) return h3 < .006 ? { x, y, k: 'tuft', v: winter ? 4 : 0, s: .8, tall: false } : null;
    if (h3 < .30) return { x, y, k: 'tuft', v: winter ? 4 : (h * 3) | 0, s: .75 + .5 * h2, tall: false };
    if (!winter && h3 > .93) return { x, y, k: 'flower', v: (h * 3) | 0, s: .8 + .3 * h2, tall: false };
    if (h3 > .90 && h3 < .92) return { x, y, k: 'pebble', v: 0, s: .7 + .5 * h2, tall: false };
  }
  return null;
}

// Plätze der Kritzeleien: ein verwürfeltes 4 × 3-Raster, je Karte (seed) eine andere Auswahl (rein, getestet)
export function doodles(W, H, seed = 0) {
  const out = [];
  for (let j = 0; j < 3; j++) for (let i = 0; i < 4; i++) {
    const h = hh(i + seed * 7, j, 11), a = hh(i, j + seed * 5, 12), b = hh(i + 3, j + seed, 13); if (h < .38) continue;
    const v = Math.floor(hh(i + j * 4, seed, 14) * 7), s = v === 6 ? 1 : .9 + a * .5;
    if (out.some(d => d.v === v)) continue;
    out.push({ x: (i + .22 + a * .56) / 4 * W, y: (j + .4 + b * .5) / 3 * H, k: 'doodle', v, s, r: (v === 6 ? 50 : 30) * s, tall: false });
  }
  return out;
}

/* ---------- Zeichnungen (Sticker-Stil der Figuren: Umriss O, flache Farbe, ein Glanzlicht) ---------- */
function tex(w, h, paint) {   // Ursprung = Fußpunkt (Mitte unten, 3 px über der Kante)
  const cv = document.createElement('canvas'); cv.width = Math.ceil(w * S); cv.height = Math.ceil(h * S);
  const c = cv.getContext('2d'); c.scale(S, S); c.translate(w / 2, h - 3); c.lineJoin = c.lineCap = 'round'; paint(c);
  const t = PIXI.Texture.from(cv, { mipmap: PIXI.MIPMAP_MODES.ON }); t._foot = (h - 3) / h; return t;
}
function blob(c, pts, fill, lw = 1.7, stroke = O) {   // geschlossene weiche Form durch Punkte
  c.beginPath();
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length], mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
    if (!i) { const z = pts[pts.length - 1]; c.moveTo((z[0] + a[0]) / 2, (z[1] + a[1]) / 2); }
    c.quadraticCurveTo(a[0], a[1], mx, my);
  }
  c.closePath(); c.fillStyle = fill; c.fill(); if (lw) { c.lineWidth = lw; c.strokeStyle = stroke; c.stroke(); }
}
// Laubkrone: Wolkenrand aus Bögen um die Ellipse
function crown(c, x, y, rx, ry, n, ph, fill, lw = 1.8) {
  c.beginPath();
  for (let i = 0; i <= n; i++) {
    const a = ph + i / n * TAU, k = 1 + .07 * Math.sin(i * 2.4 + ph * 3), px = x + Math.cos(a) * rx * k, py = y + Math.sin(a) * ry * k;
    if (!i) c.moveTo(px, py); else { const m = ph + (i - .5) / n * TAU; c.quadraticCurveTo(x + Math.cos(m) * rx * 1.24, y + Math.sin(m) * ry * 1.24, px, py); }
  }
  c.closePath(); c.fillStyle = fill; c.fill(); if (lw) { c.lineWidth = lw; c.strokeStyle = LEAF; c.stroke(); }
}
const LEAF = '#2c5238';   // Umriss der Pflanzen: dunkelgrün statt Tinte, damit die Figuren vorn bleiben
const line = (c, w, col, ...p) => { c.lineWidth = w; c.strokeStyle = col; c.beginPath(); c.moveTo(p[0], p[1]); if (p.length === 6) c.quadraticCurveTo(p[2], p[3], p[4], p[5]); else for (let i = 2; i < p.length; i += 2) c.lineTo(p[i], p[i + 1]); c.stroke(); };
function trunk(c, h, w, col) { blob(c, [[-w * 1.5, 1], [-w * .7, -h * .3], [-w * .6, -h], [w * .6, -h], [w * .7, -h * .3], [w * 1.5, 1], [0, 1.6]], col, 1.5); }
function leafTree(c, winter, G, L, D, wob) {
  trunk(c, 14, 2, '#8a6242');
  if (winter) {   // kahl: Äste mit Schnee
    for (const [x, y, q] of [[-9, -25, -3], [8, -27, 3], [-4, -32, -1], [4, -33, 2], [-11, -18, -5], [11, -19, 5]]) line(c, 3.4, O, 0, -11, q, -18, x, y);
    for (const [x, y, q] of [[-9, -25, -3], [8, -27, 3], [-4, -32, -1], [4, -33, 2], [-11, -18, -5], [11, -19, 5]]) line(c, 1.5, '#8a6242', 0, -11, q, -18, x, y);
    for (const [x, y] of [[-8, -24.5], [7, -26.5], [-3.5, -31], [-9.5, -18.5], [9.5, -19.5]]) blob(c, [[x - 3.6, y], [x, y - 3], [x + 3.6, y], [x, y + 1]], '#fff', .9, '#8fb0c8');
    return;
  }
  crown(c, 0, -22, 11, 10.5, 9, wob, G);
  c.save(); c.beginPath(); c.ellipse(0, -22, 11.4, 10.8, 0, 0, TAU); c.clip();
  c.fillStyle = D; c.beginPath(); c.ellipse(4, -15, 14, 8, -.25, 0, TAU); c.fill(); c.fillStyle = G; c.beginPath(); c.ellipse(-2, -23, 11.5, 9, -.2, 0, TAU); c.fill();
  c.restore();
  crown(c, -3.4, -26, 4.6, 3.4, 6, 1 + wob, L, 0);
  for (const [x, y] of [[2, -19], [-5, -18], [6, -25], [0, -29]]) line(c, 1, D, x - 1.8, y, x, y + 1.8, x + 1.8, y);
}
function pine(c, winter) {
  trunk(c, 7, 1.8, '#7a5236');
  const tier = (y, w, h, f) => { blob(c, [[0, y - h], [-w * .45, y - h * .35], [-w, y], [-w * .5, y + 1.6], [0, y + .2], [w * .5, y + 1.6], [w, y], [w * .45, y - h * .35]], f, 1.7, '#214536'); };
  tier(-6, 11, 13, '#3c7f5b'); tier(-14, 9, 12, '#438a63'); tier(-22, 6.8, 12, '#4c966c');
  if (winter) for (const [y, w] of [[-6, 9], [-14, 7.2], [-22, 5]]) blob(c, [[-w, y - .6], [-w * .4, y - 5], [0, y - 7.5], [w * .4, y - 5], [w * .5, y - 1.6], [0, y - 3]], '#fff', .8, '#a7c2d4');
  else for (const [y, w] of [[-8, 5], [-16, 4], [-24, 2.6]]) line(c, 1.3, '#7cc095', -w, y, -w * .6, y - 3, -w * .1, y - 5.5);
}
function birch(c, winter) {
  blob(c, [[-2.2, 1], [-1.5, -10], [-1.1, -22], [1.1, -22], [1.4, -10], [2.2, 1]], '#f4f1ea', 1.5);
  for (const [y, s] of [[-4, 1], [-8, -1], [-12, 1]]) line(c, 1.1, O, s * 1.3, y, s * -.2, y + .3);
  if (winter) { for (const [x, y] of [[-7, -27], [6, -29], [0, -34], [-5, -20], [7, -21]]) { line(c, 2.8, O, 0, -14, x * .3, -21, x, y); line(c, 1.1, '#f4f1ea', 0, -14, x * .3, -21, x, y); } return; }
  crown(c, -3.5, -20, 6.5, 5.5, 7, .4, '#94b84f'); crown(c, 4, -25, 6.4, 6.4, 7, 1.2, '#a2c459'); crown(c, -1.5, -29, 5.4, 4.8, 6, 2, '#b4d16b');
  line(c, 1, '#7f9a36', 2, -23, 4, -21.5, 6, -23); line(c, 1, '#7f9a36', -6, -19, -4, -17.5, -2, -19);
}

export function bakeFlora() {
  const T = {}, two = f => [f(false), f(true)];
  T.tree = [
    two(w => tex(34, 42, c => leafTree(c, w, '#5aa75c', '#93d07f', '#3f8449', .2))),
    two(w => tex(30, 42, c => pine(c, w))),
    two(w => tex(34, 42, c => leafTree(c, w, '#74b451', '#b2dd7a', '#548f3c', 1.1))),
    two(w => tex(30, 44, c => birch(c, w)))];
  T.bush = [two(w => tex(26, 20, c => { crown(c, 0, -6.5, 9.5, 6, 8, .3, w ? '#dfeaf0' : '#5a9f55'); crown(c, -2.5, -8.5, 4.2, 2.4, 5, 1, w ? '#fff' : '#8cc97b', 0); if (!w) for (const [x, y] of [[4, -6], [-5, -4], [0, -3]]) { c.fillStyle = '#e5574f'; c.beginPath(); c.arc(x, y, 1.3, 0, TAU); c.fill(); } }))];
  T.stump = [
    [tex(24, 30, c => { blob(c, [[-3.6, 1], [-2, -8], [-1.4, -20], [.4, -17], [1.4, -22], [2, -9], [3.6, 1]], '#3a3436', 1.5); line(c, 2.4, O, 1, -10, 5, -13, 7, -17); line(c, 1.2, '#4b4446', 1, -10, 5, -13, 7, -17); line(c, 1, '#6b6264', -1, -4, -.6, -14); })],
    [tex(20, 18, c => { blob(c, [[-4.6, 1], [-3.4, -4], [-3.2, -9], [-.8, -7], [.6, -10], [3, -7.5], [3.6, -3], [4.8, 1]], '#413a3b', 1.5); line(c, 1, '#6b6264', -1, -2, -.8, -6); })]];
  const briar = (c, m) => {
    for (const [x0, x1, y1, x2] of [[-8, -4, -15, 4], [8, 3, -14, -5], [-3, 1, -10, 9]]) { line(c, 3, O, x0 * m, 0, x1 * m, y1, x2 * m, -1); line(c, 1.4, '#7f8c3f', x0 * m, 0, x1 * m, y1, x2 * m, -1); }
    for (const [x, y, a] of [[-6, -4.5, -2.4], [-2.6, -8, -1.6], [1.6, -5.6, -.7], [6, -4.4, -.6], [3.4, -7.4, -1.4], [-1, -5, -2.2], [5, -5.4, -1]]) line(c, 1.3, O, x * m, y, x * m + Math.cos(a) * 3 * m, y + Math.sin(a) * 3);
    c.fillStyle = '#d8567f'; c.strokeStyle = O; c.lineWidth = .9; c.beginPath(); c.arc(-3.4 * m, -8.4, 1.9, 0, TAU); c.fill(); c.stroke();
  };
  // Häuschen mit Licht im Fenster (nur Titelbild, world.props)
  T.hut = [[tex(84, 82, c => {
    c.beginPath(); c.rect(13, -66, 9, 26); c.fillStyle = '#b4836a'; c.fill(); c.lineWidth = 1.8; c.strokeStyle = O; c.stroke(); c.beginPath(); c.rect(11.5, -68, 12, 4); c.fill(); c.stroke(); line(c, 1, '#7d5344', 14, -58, 21, -58); line(c, 1, '#7d5344', 14, -51, 21, -51);
    c.beginPath(); c.moveTo(-27, 0); c.lineTo(-26, -31); c.lineTo(26, -31); c.lineTo(27, 0); c.closePath(); c.fillStyle = '#efe2c8'; c.fill(); c.lineWidth = 2; c.strokeStyle = O; c.stroke();
    for (const [x, y] of [[-20, -5], [-6, -25], [21, -6], [4, -4], [-23, -26]]) line(c, 1, 'rgba(120,96,70,.45)', x, y, x + 4, y);
    c.beginPath(); c.moveTo(-35, -28); c.quadraticCurveTo(-18, -42, -1, -60); c.quadraticCurveTo(16, -43, 35, -28); c.quadraticCurveTo(0, -31.5, -35, -28); c.closePath(); c.fillStyle = '#c8583f'; c.fill(); c.lineWidth = 2; c.strokeStyle = O; c.stroke();
    for (let r = 0; r < 4; r++) for (let i = -r - 1; i <= r + 1; i++) line(c, 1, 'rgba(90,30,24,.6)', i * 7 - 3, -52 + r * 6.4, i * 7, -49.6 + r * 6.4, i * 7 + 3, -52 + r * 6.4);
    c.beginPath(); c.moveTo(-6, 0); c.lineTo(-6, -15); c.quadraticCurveTo(0, -21, 6, -15); c.lineTo(6, 0); c.closePath(); c.fillStyle = '#8a5a34'; c.fill(); c.lineWidth = 1.6; c.strokeStyle = O; c.stroke(); c.fillStyle = '#ffd34d'; c.beginPath(); c.arc(3, -7, 1.1, 0, TAU); c.fill();
    for (const x of [-17, 16]) { c.fillStyle = '#ffc94f'; c.fillRect(x - 5, -22, 10, 10); c.fillStyle = '#fff0b0'; c.fillRect(x - 4, -18, 8, 5); c.lineWidth = 1.6; c.strokeStyle = O; c.strokeRect(x - 5, -22, 10, 10); line(c, 1.2, O, x, -22, x, -12); line(c, 1.2, O, x - 5, -17, x + 5, -17); }
  })]];
  // Bleistiftkritzeleien und ein Kaffeerand auf dem freien Papier (nur Deko, blass: sie dürfen nie wie Gelände aussehen)
  const P = '#77747f', sk = (w, h, f) => [tex(w, h, c => { c.globalAlpha = .8; f((...p) => line(c, 1.3, P, ...p), (x, y, r, a = 0, b = TAU) => { c.lineWidth = 1.3; c.strokeStyle = P; c.beginPath(); c.arc(x, y, r, a, b); c.stroke(); }, c); })];
  T.doodle = [
    sk(56, 56, (l, o) => { o(0, -24, 9); for (let i = 0; i < 9; i++) { const a = i / 9 * TAU; l(Math.cos(a) * 13, -24 + Math.sin(a) * 13, Math.cos(a) * (18 + i % 2 * 3), -24 + Math.sin(a) * (18 + i % 2 * 3)); } o(-3, -26, .8); o(3, -26, .8); o(0, -24, 4, .4, 2.7); }),
    sk(84, 66, l => { l(-32, 0, -32, -34, -20, -34, -20, 0); l(20, 0, 20, -34, 32, -34, 32, 0); l(-20, -22, 20, -22); l(-34, 0, 34, 0); l(-34, -34, -34, -40, -29, -40, -29, -36, -24, -36, -24, -40, -18, -40, -18, -34); l(18, -34, 18, -40, 23, -40, 23, -36, 28, -36, 28, -40, 34, -40, 34, -34); l(-6, 0, -6, -10, 0, -15, 6, -10, 6, 0); l(-26, -40, -26, -56, -14, -52, -26, -48); }),
    sk(60, 60, (l, o) => { l(-9, -2, -8, -50); l(9, -2, 9, -51); l(-26, -18, 26, -17); l(-25, -35, 26, -34); l(-22, -49, -13, -40); l(-13, -49, -22, -40); o(0, -26, 5); l(13, -13, 22, -4); l(22, -13, 13, -4); o(-17, -9, 5); l(14, -48, 23, -40); l(23, -48, 14, -40); }),
    sk(96, 40, l => { l(-42, -14, -10, -30, 26, -14); l(26, -14, 14, -14); l(26, -14, 22, -25); l(34, -8, 42, -18); l(34, -18, 42, -8); }),
    sk(46, 46, l => { l(0, -40, 5, -26, 19, -26, 8, -17, 13, -3, 0, -12, -13, -3, -8, -17, -19, -26, -5, -26, 0, -40); }),
    sk(70, 50, (l, o) => { o(-14, -16, 13); o(-18, -19, 1); o(-10, -19, 1); l(-1, -14, 24, -34); l(24, -34, 28, -40, 20, -37, 24, -34); l(2, -20, 7, -13); l(-27, -22, -14, -32, -1, -22); }),
    [tex(120, 116, c => { c.lineCap = 'butt'; for (let i = 0; i < 46; i++) { const a = i / 46 * TAU; c.globalAlpha = .10 + .16 * hh(i, 3) + (a > 3.6 && a < 5 ? -.08 : .05); c.strokeStyle = '#8a5a30'; c.lineWidth = 2.6 + 2 * hh(i, 4); c.beginPath(); c.arc(0, -56, 46 + hh(i, 5) * .8, a, a + TAU / 46 + .02); c.stroke(); } c.globalAlpha = .06; c.fillStyle = '#8a5a30'; c.beginPath(); c.arc(0, -56, 45, 0, TAU); c.fill(); })],
  ];
  T.briar = [[tex(26, 18, c => briar(c, 1))], [tex(26, 18, c => briar(c, -1))]];
  const stone = (w, h, f) => tex(w + 6, h + 7, c => { blob(c, [[-w / 2, 0], [-w * .42, -h * .7], [-w * .05, -h], [w * .38, -h * .75], [w / 2, -h * .1], [w * .2, 1]], f, 1.4); line(c, 1.2, 'rgba(255,255,255,.7)', -w * .28, -h * .62, -w * .1, -h * .8); line(c, .9, 'rgba(42,42,51,.45)', w * .1, -h * .55, w * .2, -h * .2); });
  T.stone = [[stone(11, 7, '#b3aea6')], [stone(8, 6, '#9b9aa0')], [stone(14, 9, '#c4b9a8')]];
  T.pebble = [[stone(5, 3.2, '#cfc8ba')]];
  const reed = (c, m) => {
    for (const [x, y] of [[-5, -13], [-1.5, -18], [2.5, -15], [5.5, -10]]) line(c, 1.7, '#5d8a45', x * .5 * m, 0, x * .6 * m, y * .5, x * m, y);
    for (const [x, y] of [[-1.5, -19.5], [2.5, -16.5]]) { c.save(); c.translate(x * m, y); blob(c, [[-1.4, 2.6], [-1.4, -2.6], [1.4, -2.6], [1.4, 2.6]], '#8a5a34', 1.1); c.restore(); }
  };
  T.reed = [[tex(18, 28, c => reed(c, 1))], [tex(18, 28, c => reed(c, -1))]];
  const pad = f => tex(20, 14, c => { c.beginPath(); c.moveTo(0, -4.5); c.ellipse(0, -4.5, 7.4, 4, 0, .25, TAU - .25); c.closePath(); c.fillStyle = '#5fae62'; c.fill(); c.lineWidth = 1.3; c.strokeStyle = '#2d5a41'; c.stroke(); line(c, .9, '#3f8a4c', -1, -4.6, -5.6, -5.6); line(c, .9, '#3f8a4c', -1, -4.4, -4, -2.4);
    if (f) { for (const [x, y] of [[-3.4, -6], [3.4, -6], [-1.8, -8.4], [1.8, -8.4], [0, -5.4]]) blob(c, [[x - 1.6, y + 1], [x, y - 2], [x + 1.6, y + 1], [x, y + 2]], '#fbd3e0', .9, '#b9688a'); c.fillStyle = '#ffd34d'; c.beginPath(); c.arc(0, -6.4, 1.1, 0, TAU); c.fill(); } });
  T.lily = [[pad(false)], [pad(true)]];
  const tuft = (bl, col) => tex(16, 14, c => { for (const [x, y, q] of bl) line(c, 1.35, col, x * .25, 0, x * .3 + q, y * .55, x, y); });
  T.tuft = [[tuft([[-5, -6, -.4], [-1.6, -9.5, -.2], [2, -8, .2], [5, -5, .6]], '#7fa66a')], [tuft([[-4, -5, 0], [0, -8, 0], [4, -6, 0]], '#94b077')], [tuft([[-5.6, -4, 0], [-2.6, -7.6, 0], [.6, -10, 0], [3, -7, .4], [6, -4.6, .5]], '#86a872')], [tuft([[-4, -5, 0], [0, -8.5, 0], [4, -5.5, 0]], '#a88f45')], [tuft([[-4, -5, 0], [0, -8, 0], [4, -6, 0]], '#9fb2bf')]];
  const flower = f => tex(12, 17, c => { line(c, 1.3, '#7fa66a', 0, 0, 1, -5, 0, -9.5); line(c, 1.3, '#7fa66a', .4, -3, 2.5, -4.5, 3.6, -6); for (let i = 0; i < 5; i++) { const a = i / 5 * TAU; c.fillStyle = f; c.strokeStyle = 'rgba(70,60,80,.55)'; c.lineWidth = .6; c.beginPath(); c.arc(Math.cos(a) * 2, -10 + Math.sin(a) * 2, 1.5, 0, TAU); c.fill(); c.stroke(); } c.fillStyle = '#ffd34d'; c.beginPath(); c.arc(0, -10, 1.3, 0, TAU); c.fill(); });
  T.flower = [[flower('#ff9db8')], [flower('#fff')], [flower('#9ec5ff')]];
  return T;
}

// Steifheit: Ausschlag (Scherung) bei Windstärke 1; Wasserpflanzen dümpeln zusätzlich
const BEND = { tree: .11, bush: .07, briar: .07, reed: .2, tuft: .3, flower: .26 };
const SHADOW = { tree: 15, bush: 11, hut: 44, briar: 8, stump: 5 };

export function createFlora({ shadowTex, reduced = false }) {
  const T = bakeFlora();
  let tall = [], flat = [], cols = 0, map = new Map(), lastT = -1;
  const M = new Float64Array(6);
  function rebuild(world) {
    const { terr, GW, GH, W, H } = world, winter = world.winter === true;
    const at = (x, y) => { const gx = Math.floor(x / CELL), gy = Math.floor(y / CELL); return terr[Math.max(0, Math.min(GH - 1, gy)) * GW + Math.max(0, Math.min(GW - 1, gx))]; };
    const old = map; map = new Map(); tall = []; flat = [];
    cols = Math.ceil(W / GRID) + 1; const rows = Math.ceil(H / GRID);
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      const e = growAt(at, i, j, winter); if (!e || e.x < 6 || e.y < 8 || e.x > W - 6 || e.y > H - 2) continue;
      const key = j * cols + i, o = old.get(key), arr = T[e.k][e.v];
      e.tex = arr[winter && arr.length > 1 ? 1 : 0]; e.flip = hh(i, j, 5) < .5 ? -1 : 1; e.fade = 1; e.want = 1; e.tint = e.k === 'tree' || e.k === 'bush' ? TINTS[(hh(i, j, 6) * TINTS.length) | 0] : 0xffffff; e.lean = e.k === 'tree' ? (hh(i, j, 7) - .5) * .16 : 0;
      // Neu gewachsenes ploppt auf (Malen), Verwandeltes steht gleich da
      e.born = o ? (o.k === e.k ? o.born : 1) : 0; if (o && o.k === e.k) { e.fade = o.fade; e.char = o.char; }
      if (first) e.born = 1;
      map.set(key, e); (e.tall ? tall : flat).push(e);
    }
    for (const d of doodles(W, H, world.doodle || 0)) {
      let free = !winter; for (let a = 0; free && a < 12; a++) for (const q of [.4, 1]) if (at(d.x + Math.cos(a / 12 * TAU) * d.r * q, d.y - d.r * .8 + Math.sin(a / 12 * TAU) * d.r * q)) { free = false; break; }
      if (free) flat.unshift({ ...d, tex: T.doodle[d.v][0], flip: 1, fade: d.v === 6 ? 1 : .5, want: 1, born: 1 });
    }
    for (const p of world.props || []) tall.push({ ...p, tex: T[p.k][0][0], flip: 1, fade: 1, want: 1, born: 1 });
    first = false;
    tall.sort((a, b) => a.y - b.y);
  }
  let first = true;
  // Einheit hinter einer Pflanze: die Pflanze wird durchscheinend, damit man die Figur sieht
  function cover(u) {
    const r = u.T.r, i0 = Math.floor((u.x - 14 - r * .4) / GRID), i1 = Math.floor((u.x + 14 + r * .4) / GRID), j0 = Math.floor(u.y / GRID) - 1, j1 = j0 + 2;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const e = map.get(j * cols + i);
      if (e && e.tall && e.y >= u.y + r * .9 && e.y - u.y < 32 + r * .5 && Math.abs(e.x - u.x) < 12 + r * .5) e.want = .26;
    }
  }
  function begin(t) {
    const dt = lastT < 0 || t < lastT ? 0 : Math.min(.1, t - lastT); lastT = t;
    const k = Math.min(1, dt * 7);
    for (const e of tall) { e.fade += (e.want - e.fade) * k; e.want = 1; if (e.born < 1) e.born = Math.min(1, e.born + dt * 4); }
    for (const e of flat) if (e.born < 1) e.born = Math.min(1, e.born + dt * 4);
  }
  const pop = b => (b >= 1 ? 1 : 1 + Math.sin(b * Math.PI) * .25 - (1 - b) * (1 - b));
  // Licht flackert aus den Fenstern aufs Papier, aus dem Schornstein zieht Rauch mit dem Wind
  function hearth(Q, e, t) {
    const f = reduced ? 1 : .86 + .08 * Math.sin(t * 7.3) + .06 * Math.sin(t * 11.9 + 1);
    for (const x of [-17, 16]) { Q.addPart(shadowTex, null, e.x + x * e.s, e.y - 17 * e.s, 0, .62 * e.s, .5 * e.s, .5, .5, 0xffc34a, .5 * f); Q.addPart(shadowTex, null, e.x + x * 1.25 * e.s, e.y + 7 * e.s, 0, .7 * e.s, .26 * e.s, .5, .5, 0xffb637, .28 * f); }
    for (let i = 0; i < 6; i++) { const a = ((reduced ? .3 : t * .16) + i / 6) % 1, w = windAt(e.x, e.y, t - a * 1.5); Q.addPart(shadowTex, null, e.x + (17.5 + a * a * 34 + w * a * 9 + Math.sin(a * 9 + i) * 2.5) * e.s, e.y - (68 + a * 52) * e.s, 0, (.12 + a * .36) * e.s, (.11 + a * .3) * e.s, .5, .5, 0x8f8a86, .5 * Math.sin(Math.PI * Math.min(1, a * 1.15 + .06))); }
  }
  function put(Q, e, t) {
    const b = BEND[e.k] || 0, w = b && !reduced ? windAt(e.x, e.y, t) * b + (e.lean || 0) : e.lean || 0, s = e.s / S * pop(e.born);
    let y = e.y; if (e.k === 'lily' && !reduced) y += Math.sin(t * 1.1 + e.x) * .7;
    M[0] = s * e.flip; M[1] = 0; M[2] = -w * s; M[3] = s * (1 - Math.abs(w) * .25); M[4] = e.x; M[5] = y;
    Q.add(e.tex, M, .5, e.tex._foot, e.char ? burnt(e.tint || 0xffffff, e.char) : e.tint || 0xffffff, e.fade);
    if (e.k === 'hut') hearth(Q, e, t);
  }
  // Feuer an der Stelle (Ereignis blaze): die Pflanze verkohlt, bis die Zelle zu Asche wird
  function scorch(x, y) {
    const i0 = Math.floor(x / GRID), j0 = Math.floor(y / GRID);
    for (let j = j0 - 1; j <= j0 + 1; j++) for (let i = i0 - 1; i <= i0 + 1; i++) { const e = map.get(j * cols + i); if (e && e.tall && Math.abs(e.x - x) < 12 && Math.abs(e.y - y) < 12) e.char = Math.min(1, (e.char || 0) + .12); }
  }
  const burnt = (c, k) => { const m = (v, b) => Math.round(v + (b - v) * k); return m(c >> 16, 0x5a) << 16 | m(c >> 8 & 255, 0x42) << 8 | m(c & 255, 0x3a); };
  return {
    rebuild, scorch, cover, begin, put, get tall() { return tall; },
    flats(Q, t) { for (const e of flat) put(Q, e, t); },
    shadows(Q) { for (const e of tall) { const r = SHADOW[e.k]; if (r) Q.addPart(shadowTex, null, e.x + 3 * e.s, e.y - .5, 0, r * e.s / 31, r * .46 * e.s / 31, .5, .5, 0x1e3022, .30); } },
    debug: () => ({ tall: tall.length, flat: flat.length }),
  };
}
