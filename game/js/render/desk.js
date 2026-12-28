// Schreibtisch rund ums Spielfeld (Overhaul 27.12.): Holzplatte im Lampenlicht, darauf ein Collegeblock mit Blattstapel,
// Schlagschatten und Ringbindung, daneben Bleistift, Radiergummi, Späne, Papierknäuel und eine Tasse, die dampft.
// Reine Optik in Weltkoordinaten (zoomt und schwenkt mit), unabhängig von der Simulation.
/* global PIXI */
const TAU = Math.PI * 2;
// Rand um das Blatt in Welt-px, den die Kamera bei ganzer Ansicht mit zeigt (camera.setMargin)
export const DESK = { l: 58, r: 34, t: 30, b: 34 };
export const PAGE_R = 12;   // Eckenradius des Blatts (auch in ground.js)
const FAR = 6000;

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
uniform sampler2D uN;
uniform vec2 uGrid;
uniform float uPx;
vec4 nz(vec2 p) { return texture2D(uN, p / 256.); }
float rr(vec2 p, vec2 o, float r) { vec2 h = uGrid * .5, q = abs(p - h - o) - h + r; return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r; }
void main() {
  vec2 p = vP;
  // Bretter längs, Maserung als lang gezogenes Rauschen mit Jahresringen
  float row = floor(p.y / 214.), ry = fract(p.y / 214.) * 214., id = fract(sin(row * 91.7) * 4375.5);
  vec2 q = vec2(p.x + id * 900., p.y + id * 300.);
  float w = nz(vec2(q.x * .10, q.y * .8)).r, f = nz(vec2(q.x * .22, q.y * 5.)).g, ff = nz(vec2(q.x * .5, q.y * 9.)).b;
  float ring = sin((q.y * .085 + w * 13. + nz(q * vec2(.045, .2)).r * 9.)) * .5 + .5;
  vec3 c = mix(vec3(.565, .365, .225), vec3(.725, .505, .325), ring * .55 + w * .45);
  c *= .88 + .20 * f; c *= 1. - .22 * smoothstep(.58, .8, ff) * smoothstep(.3, .7, f);
  c *= .94 + .12 * id;
  float gap = min(ry, 214. - ry); c *= 1. - .55 * (1. - smoothstep(.6, 2. + uPx, gap)); c += .05 * (1. - smoothstep(1., 3., abs(ry - 4.)));
  // Lampenkegel von links oben, Lackglanz
  vec2 l = (p / uGrid - vec2(.36, .28)) * vec2(1.15, .9); float d = length(l);
  c *= 1.10 - .52 * smoothstep(.3, 1.35, d); c += vec3(1., .86, .62) * .06 * (1. - smoothstep(.0, .8, d)) * (.6 + .4 * f);
  // Schatten des Blocks: Kontaktschatten und weicher Wurf nach rechts unten
  c *= 1. - .55 * (1. - smoothstep(0., 9., rr(p, vec2(4., 6.), 12.)));
  c *= 1. - .42 * (1. - smoothstep(-6., 40., rr(p, vec2(15., 20.), 12.)));
  // Blattstapel: vier Blätter, jedes ein wenig versetzt
  for (int i = 3; i >= 1; i--) {
    float k = float(i), s = rr(p, vec2(k * 2.3, k * 2.6), 12.), a = 1. - smoothstep(-uPx * .5, uPx * .5, s);
    vec3 pc = vec3(.93, .905, .855) * (1. - .035 * k); pc = mix(vec3(.60, .54, .47), pc, smoothstep(.2, 1.1 + uPx * .5, -s));
    c = mix(c, pc, a);
  }
  gl_FragColor = vec4(c, 1.);
}`;

function tex(w, h, S, paint) {
  const cv = document.createElement('canvas'); cv.width = Math.ceil(w * S); cv.height = Math.ceil(h * S);
  const c = cv.getContext('2d'); c.scale(S, S); c.lineJoin = c.lineCap = 'round'; paint(c);
  return PIXI.Texture.from(cv, { mipmap: PIXI.MIPMAP_MODES.ON });
}
// Schatten unter einem Gegenstand (vom Licht weg nach rechts unten)
const cast = (c, blur, dx, dy, a = .45) => { c.shadowColor = `rgba(35,18,8,${a})`; c.shadowBlur = blur; c.shadowOffsetX = dx; c.shadowOffsetY = dy; };
const noCast = c => { c.shadowColor = 'transparent'; };

function pencil(c, L, col, dark, light) {   // liegt waagrecht, Spitze links, Höhe 16
  cast(c, 9, 7, 11); c.fillStyle = dark; c.beginPath(); c.moveTo(6, 14); c.lineTo(38, 5); c.lineTo(L, 5); c.lineTo(L, 23); c.lineTo(38, 23); c.closePath(); c.fill(); noCast(c);
  c.fillStyle = light; c.fillRect(36, 5, L - 74, 5); c.fillStyle = col; c.fillRect(36, 10, L - 74, 7.5); c.fillStyle = dark; c.fillRect(36, 17.5, L - 74, 5.5);
  c.fillStyle = '#e6c39a'; c.beginPath(); c.moveTo(6, 14); c.lineTo(37, 5); for (let i = 0; i < 3; i++) c.quadraticCurveTo(43, 8 + i * 6, 37, 11 + i * 6); c.closePath(); c.fill();
  c.fillStyle = 'rgba(120,70,35,.28)'; c.beginPath(); c.moveTo(6, 14); c.lineTo(38, 17); c.lineTo(37, 23); c.closePath(); c.fill();
  c.fillStyle = '#34343c'; c.beginPath(); c.moveTo(5, 14); c.lineTo(15, 11.2); c.quadraticCurveTo(17, 14, 15, 16.8); c.closePath(); c.fill();
  const x = L - 38, g = c.createLinearGradient(0, 5, 0, 23); g.addColorStop(0, '#f3f3f0'); g.addColorStop(.35, '#c4c6ca'); g.addColorStop(1, '#74777e');
  c.fillStyle = g; c.fillRect(x, 4.4, 16, 19.2); c.fillStyle = 'rgba(40,40,50,.35)'; for (const k of [3, 6, 10, 13]) c.fillRect(x + k, 4.4, 1, 19.2);
  const e = c.createLinearGradient(0, 5, 0, 23); e.addColorStop(0, '#ffc2c4'); e.addColorStop(.5, '#ee8f95'); e.addColorStop(1, '#b75d66'); c.fillStyle = e; c.beginPath(); c.roundRect(x + 16, 5, 20, 18, [0, 7, 7, 0]); c.fill();
}
function eraser(c) {
  c.translate(8, 8); c.rotate(.0); cast(c, 9, 7, 9);
  c.fillStyle = '#e9e6de'; c.beginPath(); c.roundRect(0, 0, 74, 34, 6); c.fill(); noCast(c);
  c.fillStyle = '#d3cfc4'; c.beginPath(); c.roundRect(0, 26, 74, 8, [0, 0, 6, 6]); c.fill();
  c.fillStyle = '#3f6fc4'; c.fillRect(24, 0, 50, 34); c.fillStyle = '#2f57a0'; c.fillRect(24, 26, 50, 8); c.fillStyle = '#fff'; c.fillRect(24, 8, 50, 2.5); c.fillRect(24, 20, 50, 2.5);
  c.fillStyle = 'rgba(60,60,70,.35)'; c.beginPath(); c.ellipse(4, 9, 5, 7, .4, 0, TAU); c.fill();
}
function shavings(c) {   // Anspitzspäne: gewellte Fächer
  for (const [x, y, r, a, f] of [[24, 24, 15, .3, '#e8c79d'], [56, 18, 11, 2.1, '#dcb588'], [44, 42, 9, 4, '#e8c79d']]) {
    c.save(); c.translate(x, y); c.rotate(a); cast(c, 5, 3, 4, .4); c.fillStyle = f; c.beginPath(); c.moveTo(0, 0);
    for (let i = 0; i <= 9; i++) { const q = i / 9 * 3.6, k = r * (i % 2 ? .92 : 1.06); c.lineTo(Math.cos(q) * k, Math.sin(q) * k); } c.closePath(); c.fill(); noCast(c);
    c.strokeStyle = '#d9483b'; c.lineWidth = 1.8; c.beginPath(); for (let i = 0; i <= 9; i++) { const q = i / 9 * 3.6, k = r * (i % 2 ? .92 : 1.06); if (i) c.lineTo(Math.cos(q) * k, Math.sin(q) * k); else c.moveTo(Math.cos(q) * k, Math.sin(q) * k); } c.stroke();
    c.strokeStyle = 'rgba(120,75,35,.35)'; c.lineWidth = .8; for (let i = 1; i < 9; i += 2) { const q = i / 9 * 3.6; c.beginPath(); c.moveTo(0, 0); c.lineTo(Math.cos(q) * r * .85, Math.sin(q) * r * .85); c.stroke(); }
    c.restore();
  }
  c.fillStyle = '#3a3a42'; for (let i = 0; i < 16; i++) { const q = i * 2.4; c.globalAlpha = .6; c.beginPath(); c.arc(38 + Math.cos(q) * i * 2, 30 + Math.sin(q) * i * 1.5, .9, 0, TAU); c.fill(); } c.globalAlpha = 1;
}
function mug(c) {   // Tasse von oben, Mitte (120, 120)
  c.translate(120, 120); cast(c, 26, 20, 26, .5); c.fillStyle = '#d95f43'; c.beginPath(); c.arc(0, 0, 74, 0, TAU); c.fill();
  c.lineWidth = 19; c.strokeStyle = '#c9523a'; c.beginPath(); c.ellipse(74, 34, 27, 20, .45, -1.9, 2.2); c.stroke(); noCast(c);
  let g = c.createRadialGradient(-26, -30, 10, 0, 0, 76); g.addColorStop(0, '#ff9b7a'); g.addColorStop(.75, '#dc6246'); g.addColorStop(1, '#a83f2b'); c.fillStyle = g; c.beginPath(); c.arc(0, 0, 74, 0, TAU); c.fill();
  c.fillStyle = '#7e2f22'; c.beginPath(); c.arc(0, 0, 63, 0, TAU); c.fill();
  g = c.createRadialGradient(14, 16, 6, 0, 0, 62); g.addColorStop(0, '#6b3d22'); g.addColorStop(.7, '#4a2814'); g.addColorStop(1, '#2f180c'); c.fillStyle = g; c.beginPath(); c.arc(2, 3, 59, 0, TAU); c.fill();
  c.strokeStyle = 'rgba(214,160,104,.55)'; c.lineWidth = 2.4; c.beginPath(); c.arc(2, 3, 56.5, 0, TAU); c.stroke();
  c.fillStyle = 'rgba(255,240,215,.5)'; c.beginPath(); c.ellipse(-22, -26, 17, 7, -.75, 0, TAU); c.fill(); c.fillStyle = 'rgba(255,240,215,.22)'; c.beginPath(); c.ellipse(-8, -14, 30, 9, -.75, 0, TAU); c.fill();
  c.strokeStyle = 'rgba(255,235,220,.75)'; c.lineWidth = 3.4; c.beginPath(); c.arc(0, 0, 69, 3.5, 4.6); c.stroke();
}
function paperBall(c) {
  c.translate(60, 58); cast(c, 16, 12, 16, .45); const P = []; for (let i = 0; i < 13; i++) { const a = i / 13 * TAU, r = 40 + 7 * Math.sin(i * 5.3); P.push([Math.cos(a) * r, Math.sin(a) * r * .94]); }
  c.fillStyle = '#efeadd'; c.beginPath(); P.forEach((q, i) => (i ? c.lineTo(...q) : c.moveTo(...q))); c.closePath(); c.fill(); noCast(c); c.save(); c.clip();
  const K = [[-6, -9], [15, -17], [9, 9], [-15, 11], [23, 3], [-22, -12]];
  for (let i = 0; i < 13; i++) for (const m of [0, 1]) { const a = P[i], b = P[(i + 1) % 13], k = K[(i + m * 2) % 6], l = (a[0] * -.6 + a[1] * -.8) / 45 + (m ? .15 : -.1) + Math.sin(i * 7.7 + m) * .22; c.fillStyle = l > 0 ? `rgba(255,255,252,${Math.min(.8, l * .8)})` : `rgba(105,92,80,${Math.min(.5, -l * .45)})`; c.beginPath(); c.moveTo(...a); c.lineTo(...b); c.lineTo(...k); c.closePath(); c.fill(); }
  c.strokeStyle = 'rgba(95,85,75,.3)'; c.lineWidth = 1; for (const [i, k] of [[0, 0], [3, 1], [5, 2], [8, 3], [10, 5], [12, 4]]) { c.beginPath(); c.moveTo(...P[i]); c.lineTo(...K[k]); c.stroke(); } c.restore();
}
// Ring der Drahtbindung: Loch im Blatt, doppelter Draht mit Glanz
function wire(c) {
  c.translate(30, 11); c.fillStyle = '#4a3322'; c.beginPath(); c.ellipse(14, 0, 4.6, 4.2, 0, 0, TAU); c.fill(); c.strokeStyle = 'rgba(120,105,90,.7)'; c.lineWidth = 1; c.stroke();
  for (const y of [-2.6, 2.6]) {
    c.strokeStyle = 'rgba(40,22,10,.35)'; c.lineWidth = 3; c.beginPath(); c.moveTo(-20, y + 3.4); c.quadraticCurveTo(-4, y - 1, 14, y + 2.4); c.stroke();
    c.strokeStyle = '#3b3d45'; c.lineWidth = 3.4; c.beginPath(); c.moveTo(14, y * .4); c.quadraticCurveTo(-2, y - 7, -22, y); c.stroke();
    c.strokeStyle = '#aeb3bd'; c.lineWidth = 2; c.stroke(); c.strokeStyle = '#fff'; c.lineWidth = .8; c.beginPath(); c.moveTo(6, y - 3); c.quadraticCurveTo(-3, y - 5.4, -13, y - 3); c.stroke();
  }
}
const steamTex = () => tex(64, 64, 1, c => { const g = c.createRadialGradient(32, 32, 0, 32, 32, 32); g.addColorStop(0, 'rgba(255,255,255,.55)'); g.addColorStop(.5, 'rgba(255,255,255,.2)'); g.addColorStop(1, 'rgba(255,255,255,0)'); c.fillStyle = g; c.fillRect(0, 0, 64, 64); });

export function createDesk({ noise }) {
  const back = new PIXI.Container(); back.name = 'desk';
  const binding = new PIXI.Container(); binding.name = 'binding';
  let mesh = null, W = 0, H = 0, U = null; const steam = [];
  let reduced = false; try { reduced = matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { /* alte Browser */ }
  const T = { pencil: tex(330, 40, 2, c => pencil(c, 312, '#f0b429', '#b97d12', '#ffd873')), blue: tex(300, 40, 2, c => pencil(c, 284, '#3f7fd0', '#27539a', '#86b6f2')), eraser: tex(100, 62, 2, eraser), shav: tex(84, 66, 2, shavings), mug: tex(260, 250, 1.5, mug), ball: tex(132, 130, 1.5, paperBall), wire: tex(52, 24, 3, wire), steam: steamTex() };
  const RES = { pencil: 2, blue: 2, eraser: 2, shav: 2, mug: 1.5, ball: 1.5, wire: 3, steam: 1 };
  function add(box, k, x, y, rot = 0, s = 1, ax = .5, ay = .5) { const q = new PIXI.Sprite(T[k]); q.anchor.set(ax, ay); q.position.set(x, y); q.rotation = rot; q.scale.set(s / RES[k]); box.addChild(q); return q; }
  function build(w, h) {
    W = w; H = h; back.removeChildren(); binding.removeChildren(); steam.length = 0;
    const geo = new PIXI.Geometry().addAttribute('aVertexPosition', [-FAR, -FAR, FAR + W, -FAR, FAR + W, FAR + H, -FAR, FAR + H], 2).addIndex([0, 1, 2, 0, 2, 3]);
    mesh = new PIXI.Mesh(geo, PIXI.Shader.from(VERT, FRAG, { uN: noise, uGrid: new Float32Array([W, H]), uPx: 1 })); U = mesh.shader.uniforms; back.addChild(mesh);
    // knapp am Blattrand (bei 16:9 sichtbar)
    add(back, 'pencil', W * .30, H + 26, -.012); add(back, 'shav', W * .115, H + 30, .2, .8); add(back, 'eraser', W * .86, H + 30, .05, .8);
    // seitlich (breite Bildschirme) und oben/unten (hohe)
    add(back, 'mug', W + 210, 190, 0, 1.1); add(back, 'ball', W + 175, H - 210, .4, 1.1); add(back, 'blue', -190, H * .55, 1.42, 1.1); add(back, 'ball', -250, 150, 2.2, .85);
    add(back, 'shav', -165, H - 90, 1.2, 1.1); add(back, 'blue', W * .62, -90, .08); add(back, 'ball', W * .25, H + 200, 1, 1);
    for (let i = 0; i < 5; i++) { const s = add(back, 'steam', W + 205, 180); s.blendMode = PIXI.BLEND_MODES.SCREEN; steam.push(s); }
    for (let y = 34; y < H - 20; y += 34) add(binding, 'wire', 0, y, 0, 1, 30 / 52, 11 / 24);
  }
  function frame(world, cam, t) {
    if (world.W !== W || world.H !== H) build(world.W, world.H);
    U.uPx = 1 / cam.zoom;
    back.visible = true;
    for (let i = 0; i < steam.length; i++) {
      const s = steam[i], q = ((reduced ? 0 : t * .16) + i / steam.length) % 1;
      s.position.set(W + 205 + Math.sin(q * 7 + i * 2) * 14, 175 - q * 130); s.scale.set(.7 + q * 1.5); s.alpha = Math.sin(q * Math.PI) * .42;
    }
  }
  return { back, binding, frame };
}

