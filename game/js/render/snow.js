// Schneefall der Winterkarte (25.12.): gekritzelte Flocken über dem Bild, solange world.winter gilt (rules.applyMap).
// Bildschirm-Raum wie der Regen (weather.js), Kosten unabhängig vom Zoom. Reine Optik, eigene Zufallsfolge, Echtzeit t.
/* global PIXI */
const DENSITY = 1 / 11000, MAX = 170;   // Flocken je Bildschirmpixel² (1280×720 ≈ 85)
const TAU = Math.PI * 2, S = 3;

let seed = 11;
const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };

// Flocke mit arms Strichen durch die Mitte; arms = 0: runder Tupfer
function flakeTex(r, arms) {
  const cv = document.createElement('canvas'); cv.width = cv.height = Math.ceil((r * 2 + 4) * S);
  const c = cv.getContext('2d'); c.lineCap = 'round'; c.scale(S, S); c.translate(r + 2, r + 2);
  if (!arms) { c.fillStyle = '#fff'; c.strokeStyle = '#9dbdd6'; c.lineWidth = 1; c.beginPath(); c.arc(0, 0, r * .6, 0, TAU); c.fill(); c.stroke(); return PIXI.Texture.from(cv); }
  c.strokeStyle = '#8fb4d1'; c.lineWidth = 1.2; c.beginPath();
  for (let i = 0; i < arms; i++) {
    const a = i / arms * Math.PI + (rnd() - .5) * .2, x = Math.cos(a) * r, y = Math.sin(a) * r;
    c.moveTo(-x, -y); c.lineTo(x, y);
  }
  c.stroke(); return PIXI.Texture.from(cv);
}

export function createSnow({ app }) {
  const box = new PIXI.Container(); box.name = 'snow'; box.visible = false; app.stage.addChild(box);
  const F = [];
  let lastT = -1, camX = 0, camY = 0, reduced = false;
  try { reduced = matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { /* alte Browser */ }

  function build() {
    const tex = [flakeTex(4.5, 3), flakeTex(3.6, 3), flakeTex(3, 0), flakeTex(2.4, 0)];
    for (let i = 0; i < MAX; i++) {
      const s = new PIXI.Sprite(tex[i % tex.length]), z = rnd();
      s.anchor.set(.5); s.scale.set((.7 + .7 * z) / S); s.alpha = .55 + .4 * z; box.addChild(s);
      F.push({ s, z, x: rnd(), y: rnd(), ph: rnd() * TAU, vr: (rnd() - .5) * 1.2 });
    }
  }

  function frame(world, cam, t) {
    const dt = lastT < 0 || t < lastT ? 0 : Math.min(.1, t - lastT); lastT = t;
    const on = world.winter === true;
    if (!on) { box.visible = false; return; }
    if (!F.length) build();
    const w = app.screen.width, h = app.screen.height, n = Math.min(MAX, Math.round(w * h * DENSITY)), step = reduced ? 0 : dt;
    // Beim Schwenken wandern die Flocken mit dem Feld
    const px = box.visible ? (camX - cam.x) * cam.zoom / w : 0, py = box.visible ? (camY - cam.y) * cam.zoom / h : 0;
    camX = cam.x; camY = cam.y; box.visible = true;
    for (let i = 0; i < F.length; i++) {
      const f = F[i];
      f.s.visible = i < n; if (i >= n) continue;
      f.x = (((f.x + px - (8 + 10 * f.z) * step / w) % 1) + 1) % 1; f.y = (((f.y + py + (26 + 34 * f.z) * step / h) % 1) + 1) % 1;
      f.s.position.set(f.x * (w + 20) - 10 + Math.sin(t * .9 + f.ph) * 9, f.y * (h + 20) - 10);
      f.s.rotation = f.ph + (reduced ? 0 : t * f.vr);
    }
  }
  return { frame, debug: () => ({ on: box.visible, flakes: F.filter(f => f.s.visible).length }) };
}
