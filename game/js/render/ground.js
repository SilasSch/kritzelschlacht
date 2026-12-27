// Blatt und Gelände (Overhaul 27.12.): ein Fragment-Shader malt Karopapier und alle Geländearten in einem Durchgang.
// Vorbild sind Fotos von echtem Karopapier, Aquarell und Lavaseen: das Gelände ist eine Lasur (multipliziert, Papierkorn
// und Karos scheinen durch), am Rand sammelt sich Pigment, darüber liegt ein zittriger Tuschestrich.
// Quelle ist nur world.terr / world.whp: je Geländeart eine weichgezeichnete Maske mit einem Texel je Zelle, die der
// Shader bei TH schneidet und mit Rauschen verbiegt. So wird aus dem 10-px-Raster ein gemalter Rand; die Simulation
// bleibt unberührt. Kein Filter, ein Draw-Call.
/* global PIXI */
import { CELL } from '../data.js';

const TAU = Math.PI * 2;
export const TIME_PERIOD = TAU / .05;   // alle Zeitfaktoren im Shader sind Vielfache von .05: nahtlos nach 126 s
// Kanal je Gelände-id: Textur (0..2) und Kanal (0..3)
export const CHANNEL = { 1: [0, 0], 2: [0, 1], 3: [0, 2], 4: [0, 3], 5: [1, 0], 6: [1, 1], 7: [1, 2], 8: [1, 3], 9: [2, 0], 10: [2, 1] };
export const DIST_MAX = 12;   // Zellen: so tief im Gelände ist die Entfernung zum Rand gesättigt

// Masken aus dem Gitter (rein, getestet): out[0..2] RGBA je Zelle. Weichzeichner [1 2 1]², eine einzelne Zelle bleibt
// sichtbar (LONE). out[2].b = Schaden der Mauer, out[2].a = Entfernung zum Rand der eigenen Geländeart (0..DIST_MAX).
const LONE = 178;
export function buildMasks(terr, whp, GW, GH, out, tmp) {
  for (const o of out) o.fill(0);
  const n = GW * GH;
  let any = 0;
  for (let i = 0; i < n; i++) if (terr[i]) any |= 1 << terr[i];
  for (const key in CHANNEL) {
    const id = +key; if (!(any & (1 << id))) continue;
    const [t, ch] = CHANNEL[id], o = out[t];
    // waagrecht, dann senkrecht; am Rand wird die Randzelle fortgesetzt (Gelände läuft über die Blattkante hinaus)
    for (let y = 0; y < GH; y++) for (let x = 0, i = y * GW; x < GW; x++, i++) {
      const c = terr[i] === id ? 1 : 0, l = x ? (terr[i - 1] === id ? 1 : 0) : c, r = x < GW - 1 ? (terr[i + 1] === id ? 1 : 0) : c;
      tmp[i] = l + 2 * c + r;
    }
    for (let y = 0; y < GH; y++) for (let x = 0, i = y * GW; x < GW; x++, i++) {
      const c = tmp[i], u = y ? tmp[i - GW] : c, d = y < GH - 1 ? tmp[i + GW] : c;
      let v = (u + 2 * c + d) * 255 / 16;
      if (terr[i] === id && v < LONE) v = LONE;
      o[i * 4 + ch] = v;
    }
  }
  // Entfernung zum Rand (Chamfer 3-4 in Drittelzellen), nur innerhalb der eigenen Art
  const INF = DIST_MAX * 3;
  for (let i = 0; i < n; i++) tmp[i] = terr[i] ? INF : 0;
  const near = (i, j, w) => { const v = terr[j] === terr[i] ? tmp[j] + w : w; if (v < tmp[i]) tmp[i] = v; };
  for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) {
    const i = y * GW + x; if (!terr[i]) continue;
    if (x) near(i, i - 1, 3);
    if (y) { near(i, i - GW, 3); if (x) near(i, i - GW - 1, 4); if (x < GW - 1) near(i, i - GW + 1, 4); }
  }
  for (let y = GH - 1; y >= 0; y--) for (let x = GW - 1; x >= 0; x--) {
    const i = y * GW + x; if (!terr[i]) continue;
    if (x < GW - 1) near(i, i + 1, 3);
    if (y < GH - 1) { near(i, i + GW, 3); if (x) near(i, i + GW - 1, 4); if (x < GW - 1) near(i, i + GW + 1, 4); }
  }
  const C = out[2];
  for (let i = 0; i < n; i++) { C[i * 4 + 3] = tmp[i] / INF * 255; if (terr[i] === 4) C[i * 4 + 2] = Math.max(0, Math.min(255, (100 - whp[i]) * 2.55)); }
  return any;
}

// Kachelbares Rauschen, N × N RGBA: R großzügige Wolken, G feinere Wolken, B Papierkorn mit Fasern, A frei (255)
export function bakeNoise(N = 256, seed = 7) {
  let s = seed; const rnd = () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
  const layer = (P, Py = P) => {
    const g = new Float32Array(P * Py); for (let i = 0; i < g.length; i++) g[i] = rnd();
    return (x, y) => {
      const fx = x / N * P, fy = y / N * Py, x0 = Math.floor(fx), y0 = Math.floor(fy);
      let u = fx - x0, v = fy - y0; u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v);
      const a = g[y0 % Py * P + x0 % P], b = g[y0 % Py * P + (x0 + 1) % P], c = g[(y0 + 1) % Py * P + x0 % P], d = g[(y0 + 1) % Py * P + (x0 + 1) % P];
      return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
    };
  };
  const o = new Uint8Array(N * N * 4);
  const L = [layer(4), layer(8), layer(16), layer(32)], M = [layer(12), layer(24), layer(48)], K = [layer(64), layer(128), layer(40, 128), layer(128, 40)];
  const put = (v, lo, hi) => Math.max(0, Math.min(255, (v - lo) / (hi - lo) * 255));
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = (y * N + x) * 4;
    o[i] = put(L[0](x, y) * .5 + L[1](x, y) * .27 + L[2](x, y) * .15 + L[3](x, y) * .08, .22, .78);
    o[i + 1] = put(M[0](x, y) * .55 + M[1](x, y) * .3 + M[2](x, y) * .15, .2, .8);
    o[i + 2] = put(K[0](x, y) * .2 + K[1](x, y) * .4 + K[2](x, y) * .2 + K[3](x, y) * .2, .22, .78);
    o[i + 3] = 255;
  }
  return o;
}

const VERT = `precision highp float;
attribute vec2 aVertexPosition;
uniform mat3 projectionMatrix;
uniform mat3 translationMatrix;
varying vec2 vP;
void main() { vP = aVertexPosition; gl_Position = vec4((projectionMatrix * translationMatrix * vec3(aVertexPosition, 1.0)).xy, 0.0, 1.0); }`;

const FRAG = `#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 vP;
uniform sampler2D uA;
uniform sampler2D uB;
uniform sampler2D uC;
uniform sampler2D uN;
uniform vec2 uGrid;
uniform float uTime;
uniform float uD;   // Drift der Rauschfelder: 0..256 je Periode, mit ganzen Faktoren nahtlos
uniform float uPx;
uniform float uWinter;
uniform float uAny;
const float TH = .38;
const vec3 INK = vec3(.165, .165, .2);
vec4 nz(vec2 p) { return texture2D(uN, p / 256.); }
vec2 h2(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
// Voronoi: x Abstand zur Fuge (Zellen), yz Kennung der Zelle
vec3 voro(vec2 x, float drift) {
  vec2 n = floor(x), f = fract(x), mr = vec2(0.), mg = vec2(0.); float md = 8.;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 g = vec2(float(i), float(j)), o = h2(n + g); o = .5 + .36 * sin(drift + 6.2831 * o);
    vec2 r = g + o - f; float d = dot(r, r); if (d < md) { md = d; mr = r; mg = g; }
  }
  vec2 id = n + mg; md = 8.;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 g = mg + vec2(float(i), float(j)), o = h2(n + g); o = .5 + .36 * sin(drift + 6.2831 * o);
    vec2 r = g + o - f, dr = r - mr; if (dot(dr, dr) > 1e-4) md = min(md, dot(.5 * (mr + r), normalize(dr)));
  }
  return vec3(md, h2(id + 7.7));
}
// Lasur: Farbe c multipliziert aufs Papier, m Maske, n Wolken, g Korn; am Rand sammelt sich Pigment
vec3 wash(vec3 base, vec3 c, float m, float n, float g, float k) {
  float a = smoothstep(TH - .035, TH + .035, m);
  float e = 1. - smoothstep(.0, .13, abs(m - TH - .07));
  float d = k * (.72 + .5 * n + .22 * (g - .5) + .5 * e);
  return mix(base, base * pow(c, vec3(d)), a);
}
// Tuschestrich entlang der Schnittkante; w halbe Breite in Welt-px (Maskenanstieg etwa .045 je px)
float edge(float m, float w) { float d = abs(m - TH) / .045; return 1. - smoothstep(w, w + max(.7, uPx), d); }
void main() {
  vec2 p = vP; float t = uTime;
  vec4 n1 = nz(p * .37), n2 = nz(p * 1.9 + 31.);
  float grain = texture2D(uN, p / 128.).b;
  // --- Papier: warmes Weiß mit Korn und Karos (blaugrau, 25 px), im Winter Schnee
  vec3 col = vec3(.988, .974, .937) * (1. - .05 * (grain - .35)) * (1. - .016 * (n1.r - .5));
  vec2 g = abs(fract(p / 25.) - .5) * 25.; float lw = max(.55, uPx * .55);
  float gl = max(1. - smoothstep(lw * .4, lw + .5, 12.5 - g.x), 1. - smoothstep(lw * .4, lw + .5, 12.5 - g.y));
  col = mix(col, vec3(.60, .70, .82), gl * (.30 + .16 * n2.r) * (1. - uWinter * .8));
  if (uWinter > .5) {
    float dr = smoothstep(.35, .75, n1.r + .25 * n1.g - .1);
    col = mix(vec3(.985, .992, 1.), vec3(.86, .915, .965), dr * .42) * (1. - .03 * (grain - .4));
    float sp = step(.985, h2(floor(p / 2.5)).x) * step(.5, sin(t * 2. + h2(floor(p / 2.5)).y * 40.));
    col += sp * .05;
  }
  if (uAny > .5) {
    // Rand verbiegen: große Bögen und feines Zittern
    vec2 w = p + (n2.rg - .5) * 10. + (nz(p * 4.1).gr - .5) * 1.6;
    vec4 A = texture2D(uA, w / uGrid), B = texture2D(uB, w / uGrid), C = texture2D(uC, w / uGrid);
    float dist = C.a * 120.;   // px bis zum Rand der eigenen Art
    // --- Hügel: Ockerlasur mit Licht von links oben und Höhenlinien wie auf einer Wanderkarte
    if (C.r > .02) {
      float c0 = texture2D(uC, (w - vec2(9., 12.)) / uGrid).a * 120., sl = clamp((c0 - dist) * .045, -1., 1.) * smoothstep(TH, TH + .3, C.r);
      col = wash(col, vec3(.90, .79, .50), C.r, n1.r, grain, .95);
      col *= 1. + .22 * -sl; col = mix(col, vec3(1., .97, .83), max(0., -sl) * .35);
      float iso = abs(fract((dist + n1.g * 8.) / 22. + .5) - .5) * 22.;
      col = mix(col, vec3(.55, .43, .20), (1. - smoothstep(.5, 1.3 + uPx * .4, iso)) * step(12., dist) * .55);
      col = mix(col, vec3(.42, .33, .17), edge(C.r, .75 + .5 * n2.g) * .85);
    }
    // --- Waldboden, Asche, Dornen, Geröll, Krater
    if (A.b > .02) {
      // Waldfotos: der Boden liegt im Schatten der Kronen, Moos und braunes Laub wechseln, nur einzelne Sonnenflecken
      float a = smoothstep(TH, .7, A.b), deep = smoothstep(4., 58., dist + (n1.g - .5) * 16.);
      col = wash(col, mix(mix(vec3(.66, .80, .50), vec3(.45, .62, .38), deep), vec3(.74, .83, .84), uWinter), A.b, n1.r, grain, 1.2);
      col = mix(col, col * mix(vec3(.96, .80, .62), vec3(.93, .95, .97), uWinter), smoothstep(.46, .66, nz(p * .9 + 57.).r) * a * .9);
      col = mix(col, col * vec3(.76, .84, .70), smoothstep(.55, .62, n2.g) * a * .5);
      float su = nz(p * 1.15 + vec2(sin(t * .35) * 5., 20. + sin(t * .5) * 3.)).g;
      col += vec3(.17, .16, .05) * smoothstep(.68, .80, su) * a * (1. - uWinter);
      col = mix(col, vec3(.25, .42, .24), edge(A.b, .55 + .5 * n2.r) * .5 * smoothstep(.3, .55, n1.g));
    }
    if (B.r > .02) {
      // verbrannter Boden: hellgraue Asche mit Kohlestaub, darunter glimmen dünne Risse
      col = wash(col, vec3(.63, .60, .59), B.r, n1.r, grain, 1.25);
      float a = smoothstep(TH, TH + .1, B.r); vec2 r = mat2(.8, .6, -.6, .8) * p;
      float ko = nz(r * 1.3).g * .5 + nz(r * 4.7).g * .5; col = mix(col, vec3(.17, .155, .16), smoothstep(.48, .72, ko) * a * .7);
      vec3 v = voro(r / 30. + (n2.rg - .5) * .5, 0.); float em = smoothstep(.45, .7, nz(r * .8 + 90.).r) * (.55 + .45 * sin(t * 1.4 + v.y * 40.));
      col = mix(col, vec3(.12, .10, .10), (1. - smoothstep(.02, .07, v.x)) * a * .6);
      col = mix(col, vec3(1., .50, .13), (1. - smoothstep(.006, .034, v.x)) * em * a * .95);
      col += vec3(.30, .09, .0) * (1. - smoothstep(.0, .17, v.x)) * em * a * .6;
    }
    if (B.g > .02) { col = wash(col, vec3(.76, .77, .53), B.g, n1.r, grain, 1.2); col = mix(col, vec3(.30, .34, .15), edge(B.g, .6 + .5 * n2.g) * .7); }
    if (B.b > .02) { col = wash(col, vec3(.76, .73, .69), B.b, n1.r, grain, 1.1); col = mix(col, vec3(.35, .33, .32), edge(B.b, .5 + .5 * n2.g) * .6); }
    if (B.a > .02) {
      col = wash(col, vec3(.70, .60, .50), B.a, n1.r, grain, .95 + .9 * smoothstep(4., 26., dist));
vec2 r = mat2(.8, .6, -.6, .8) * p; float cr = nz(r * 3.1).g * .5 + nz(r * 1.7 + 40.).g * .5;   // Erdklumpen, zur Mitte dunkler
      col = mix(col, vec3(.17, .14, .13), smoothstep(.2, .9, B.a) * smoothstep(.45, .68, cr) * .34);
      col = mix(col, vec3(.28, .22, .18), edge(B.a, .7 + .7 * n2.g) * .75);
    }
    // --- Eis: blasse Lasur, weiße Kratzer, Sprünge, darüber wandert ein Lichtstreifen
    if (C.g > .02) {
      col = wash(vec3(.97, .985, 1.), vec3(.70, .86, .95), C.g, n1.r, .5, .62) * smoothstep(TH - .035, TH + .035, C.g) + col * (1. - smoothstep(TH - .035, TH + .035, C.g));
      float a = smoothstep(TH, TH + .12, C.g);
      vec3 v = voro(w / 92. + 3., 0.); col = mix(col, vec3(.47, .68, .82), (1. - smoothstep(.004, .016, v.x)) * a * .55 * step(.35, n1.g));
      col = mix(col, vec3(1.), (1. - smoothstep(.006, .022, abs(v.x - .022))) * a * .5);
      float sc = nz(vec2(p.x * .32 + p.y * .28, (p.y - p.x) * 3.4)).g; col = mix(col, vec3(1.), smoothstep(.7, .85, sc) * a * .4);
      float sh = sin((p.x + p.y * .7) * .0105 - t * .35) * .5 + .5; col += smoothstep(.8, 1., sh) * a * .045;
      col = mix(col, vec3(.45, .66, .80), edge(C.g, .7 + .4 * n2.g) * .75);
    }
    // --- Wasser: Lasur nach Tiefe, Uferkante oben, wandernde Pinselstriche als Wellen, Funkeln
    if (A.r > .02) {
      float a = smoothstep(TH - .03, TH + .03, A.r), dp = smoothstep(2., 75., dist + (n1.r - .5) * 26.);
      vec3 wc = mix(vec3(.62, .87, .90), vec3(.27, .60, .80), dp);
      vec3 wt = vec3(.985, .975, .95) * pow(wc, vec3(.82 + .42 * n1.r + .2 * (grain - .5)));
      // Wellen: zwei gegenläufige, flach gedrückte Rauschfelder; ihre Höhenlinien sind die Kämme
      float q = nz(vec2(p.x * .42 + uD * 3., p.y * 1.25 + uD)).r + nz(vec2(p.x * .55 - uD * 3., p.y * 1.5 + 77.)).r;
      float cm = smoothstep(.36, .62, nz(p * .8 + 11.).g), cr = 1. - smoothstep(.05 * cm * .3, .012 + .042 * cm, abs(q - 1.12)), tr = 1. - smoothstep(.0, .22, abs(q - .78));
      wt = mix(wt, wt * vec3(.74, .87, .95), tr * .6);
      wt = mix(wt, vec3(.95, .99, 1.), cr * (.35 + .4 * dp) * smoothstep(0., .25, cm));
      // Spiegelung des Lampenlichts und einzelne Glanzpunkte
      float sp = nz(vec2(p.x * .9 + uD * 2., p.y * 2.3)).g * nz(vec2(p.x * 1.1 - uD * 2., p.y * 2.9 + 50.)).g;
      wt += smoothstep(.60, .72, sp) * vec3(.5, .47, .38) * smoothstep(8., 30., dist);
      // Brandung: heller Saum, der zum Ufer läuft
      float sf = sin(dist * .42 + t * 1.6 + n2.r * 7.), near = 1. - smoothstep(4., 20., dist);
      wt = mix(wt, vec3(.97, 1., 1.), smoothstep(.55, .9, sf) * near * .7);
      // Uferböschung: oben fällt das Papier ins Wasser ab
      float up = texture2D(uA, (w - vec2(0., 8.)) / uGrid).r; wt = mix(wt, vec3(.36, .47, .46), (1. - smoothstep(TH - .12, TH + .12, up)) * .62);
      col = mix(col * (1. - .10 * smoothstep(.05, .3, A.r)), wt, a);
      col = mix(col, vec3(.12, .24, .35), edge(A.r, .8 + .6 * n2.g) * .85);
    }
    // --- Lava: dunkle Krustenschollen auf gelber Glut (Lavasee), der Papierrand ist angesengt
    if (A.g > .02) {
      float ch = smoothstep(.03, .32, A.g + (n2.r - .5) * .16);
      col = mix(col, col * vec3(.80, .56, .33), ch * .85); col = mix(col, vec3(.16, .10, .08), smoothstep(.24, .36, A.g) * .9);
      float a = smoothstep(TH - .02, TH + .05, A.g);
      vec3 v = voro(w / 25. + vec2(n1.r, n1.g) * .7, t * .3);
      float cd = v.x + (n2.g - .5) * .10, heat = .5 + .5 * sin(t * .8 + v.y * 6.28 + n1.r * 6.);
      vec3 hot = mix(vec3(1., .80, .24), vec3(1., .96, .66), heat), mid = vec3(1., .42, .06), cru = mix(vec3(.55, .12, .05), vec3(.30, .08, .06), v.z);
      vec3 l = mix(hot, mid, smoothstep(.02, .10, cd)); l = mix(l, cru * (1. + .55 * heat), smoothstep(.10, .19, cd));
      l = mix(l, l * .72, smoothstep(.45, .75, nz(p * 4.1).g) * smoothstep(.16, .24, cd));
      l = mix(l, mix(mid, hot, .6), (1. - smoothstep(5., 13., dist)) * .9);
      col = mix(col, l, a);
    }
    // --- Mauer: Bruchstein mit Vorderseite, Schlagschatten als Schraffur
    float near = max(A.a, max(texture2D(uA, (p + vec2(-10., -5.)) / uGrid).a, texture2D(uA, (p + vec2(0., 10.)) / uGrid).a));
    if (near > .02) {
      vec2 q = p + (n2.rg - .5) * 3.;
      float gm = texture2D(uA, q / uGrid).a, tm = texture2D(uA, (q + vec2(0., 10.)) / uGrid).a, mm = texture2D(uA, (q + vec2(0., 5.)) / uGrid).a;
      float sm = max(texture2D(uA, (q + vec2(-9., -3.)) / uGrid).a, texture2D(uA, (q + vec2(-5., -1.)) / uGrid).a);
      float hat = smoothstep(.25, .6, sin((p.x + p.y) * 1.15 + n2.r * 2.)); float sh = smoothstep(TH - .1, TH + .06, sm);
      col *= 1. - sh * (.13 + .17 * hat);
      float top = smoothstep(TH - .02, TH + .02, tm), body = max(top, smoothstep(TH - .02, TH + .02, max(gm, mm)));
      vec4 dm = texture2D(uC, (q + vec2(0., 10. * top)) / uGrid);
      vec3 v = voro(vec2(q.x / 17., (q.y + 10. * top) / 13.), 0.), f = voro(vec2(q.x / 15. + 9., q.y / 8. + 4.), 0.);
      vec3 st = mix(vec3(.80, .77, .72), vec3(.66, .66, .69), v.y); st = mix(st, vec3(.86, .78, .66), step(.8, v.z) * .7);
      st *= .92 + .16 * n2.g + .10 * (grain - .5);
      float jt = smoothstep(.03, .10, v.x); st = mix(vec3(.36, .35, .37), st, jt); st = mix(st, vec3(.97, .95, .90), smoothstep(.1, .16, v.x) * (1. - smoothstep(.16, .26, v.x)) * .22);
      vec3 fr = mix(vec3(.50, .48, .49), vec3(.60, .57, .54), f.y) * (.9 + .2 * n2.r); fr = mix(vec3(.24, .23, .26), fr, smoothstep(.03, .10, f.x));
      vec3 wl = mix(fr, st, top);
      // Schaden: Risse, die mit dem Schaden breiter werden
      vec3 k = voro(q / 21. + 40., 0.); wl = mix(wl, vec3(.13, .12, .15), (1. - smoothstep(.01, .02 + dm.b * .11, k.x)) * smoothstep(.12, .35, dm.b));
      col = mix(col, wl, body);
      float ol = max(edge(tm, .9 + .5 * n2.g) * .9, edge(max(gm, mm), .9 + .5 * n2.r) * (1. - top)); col = mix(col, INK, ol);
    }
  }
  // --- Licht: Schreibtischlampe von links oben, Blattschatten vom Fenster ziehen langsam übers Papier
  vec2 l = (p / uGrid - vec2(.36, .28)) * vec2(1.25, 1.);
  col *= 1.012 - vec3(.085, .115, .165) * smoothstep(.25, 1.05, length(l));   // warm abfallend wie Glühlicht, nicht grau
  float lf = nz(vec2(p.x * .16 + sin(t * .25) * 7., p.y * .21 + sin(t * .4) * 4.)).r * .6 + nz(p * .5 + vec2(sin(t * .65) * 5., 40.)).g * .4;
  col *= 1. - vec3(.034, .040, .048) * smoothstep(.46, .72, lf) * smoothstep(.2, .75, p.x / uGrid.x + .15 * n1.r);
  // Blatt mit runden Ecken und feiner dunkler Kante
  vec2 hs = uGrid * .5, rq = abs(p - hs) - hs + 12.; float rd = length(max(rq, 0.)) + min(max(rq.x, rq.y), 0.) - 12.;
  col = mix(col, vec3(.55, .49, .42), (1. - smoothstep(.3, 1.2 + uPx, -rd)) * .6);
  gl_FragColor = vec4(col, 1.) * (1. - smoothstep(-uPx, 0., rd));
}`;

export function noiseTexture() {
  const N = 256;
  return PIXI.Texture.fromBuffer(bakeNoise(N), N, N, { scaleMode: PIXI.SCALE_MODES.LINEAR, mipmap: PIXI.MIPMAP_MODES.OFF, wrapMode: PIXI.WRAP_MODES.REPEAT, alphaMode: PIXI.ALPHA_MODES.NPM });
}

export function createGround({ noise }) {
  const box = new PIXI.Container(); box.name = 'groundPaper';
  let mesh = null, GW = 0, GH = 0, data = null, texs = null, tmp = null, any = 0, U = null;
  function resize(gw, gh) {
    if (gw === GW && gh === GH) return;
    if (mesh) { box.removeChild(mesh); mesh.destroy(); for (const t of texs) t.destroy(true); }
    GW = gw; GH = gh;
    data = [0, 1, 2].map(() => new Uint8Array(GW * GH * 4)); tmp = new Float32Array(GW * GH);
    texs = data.map(d => PIXI.Texture.fromBuffer(d, GW, GH, { scaleMode: PIXI.SCALE_MODES.LINEAR, mipmap: PIXI.MIPMAP_MODES.OFF, wrapMode: PIXI.WRAP_MODES.CLAMP, alphaMode: PIXI.ALPHA_MODES.NPM }));
    const W = GW * CELL, H = GH * CELL;
    const geo = new PIXI.Geometry().addAttribute('aVertexPosition', [0, 0, W, 0, W, H, 0, H], 2).addIndex([0, 1, 2, 0, 2, 3]);
    U = { uA: texs[0], uB: texs[1], uC: texs[2], uN: noise, uGrid: new Float32Array([W, H]), uTime: 0, uD: 0, uPx: 1, uWinter: 0, uAny: 0 };
    mesh = new PIXI.Mesh(geo, PIXI.Shader.from(VERT, FRAG, U)); mesh.name = 'paper';
    U = mesh.shader.uniforms;
    box.addChild(mesh);
  }
  // Masken neu rechnen und hochladen (Aufrufer drosselt)
  function update(world) {
    any = buildMasks(world.terr, world.whp, GW, GH, data, tmp);
    for (const t of texs) t.baseTexture.update();
    U.uAny = any ? 1 : 0;
  }
  function frame(world, t, px) { U.uTime = t % TIME_PERIOD; U.uD = U.uTime / TIME_PERIOD * 256; U.uPx = px; U.uWinter = world.winter === true ? 1 : 0; }
  return { box, resize, update, frame, has: id => !!(any & (1 << id)) };
}
