// Nebel (25.12.): gekritzelte Nebelbänke statt des CSS-Schleiers. Jede Bank ist eine Wolkenkante mit Bleistift-Kontur,
// die nach unten ausläuft, so liegt sie wie Bodennebel auf dem Blatt. Die Bänke liegen in der Welt (bleiben beim
// Schwenken und Zoomen über dem Feld), ziehen langsam und blenden an den Rändern der Welt ein und aus.
//   createFog({ scene, before })  hängt die Ebene unter before (Overlay: Pinsel und Seitennamen bleiben klar)
//   frame(world, t)               pro Bild; world.weather === 'nebel' blendet ein
// Reine Optik: kein Einfluss auf die Simulation, eigene Zufallsfolge, Echtzeit t.
/* global PIXI */
const TAU = Math.PI * 2;
const FADE_T = .8;                 // Ein- und Ausblenden beim Wetterwechsel (s)
const ROW = 104;                   // Abstand der Nebelreihen (Welt-px)
const GAP = 560;                   // mittlerer Abstand der Bänke in einer Reihe
const MAX_BANKS = 90;
const EDGE = 170;                  // Ausblenden zum Weltrand (px)
const TW = 520, TH = 136, S = 2;   // Größe einer Bank, Texturauflösung

const INK = 'rgb(104,118,150)', FILL = 'rgb(222,228,239)';

let seed = 11;
const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
const canvas = () => { const cv = document.createElement('canvas'); cv.width = TW * S; cv.height = TH * S; return cv; };
const pen = cv => { const c = cv.getContext('2d'); c.setTransform(S, 0, 0, S, 0, 0); c.lineCap = c.lineJoin = 'round'; return c; };

// Bausch: flach gedrückter, wackeliger Kreis
const FLAT = 2.1;
function blob(c, p, grow) {
  c.beginPath();
  for (let i = 0; i <= 40; i++) {
    const a = i / 40 * TAU, r = p.r + grow + Math.sin(a * 3 + p.w) * .9 + Math.sin(a * 5 + p.w * 2) * .5;
    c.lineTo(p.x + Math.cos(a) * (r * FLAT), p.y + Math.sin(a) * r);
  }
  c.closePath();
}
// alles außerhalb des Verlaufs ausblenden (stops: [Lage, Deckkraft])
function mask(c, x0, y0, x1, y1, stops) {
  const g = c.createLinearGradient(x0, y0, x1, y1);
  for (const [o, a] of stops) g.addColorStop(o, `rgba(0,0,0,${a})`);
  c.globalCompositeOperation = 'destination-in'; c.fillStyle = g; c.fillRect(0, 0, TW, TH);
  c.globalCompositeOperation = 'source-over';
}

function bankTex() {
  const base = 84, puffs = [], n = 4 + (rnd() * 3 | 0), peak = .3 + rnd() * .4;
  for (let i = 0; i < n; i++) {
    const u = (i + .5) / n, hump = Math.max(0, 1 - Math.abs(u - peak) * 1.35);
    const r = 15 + 21 * hump * (.75 + .35 * rnd());
    puffs.push({ x: 90 + u * (TW - 180) + (rnd() - .5) * 20, y: base - r * .35, r, w: rnd() * TAU });
  }
  // Kontur: alle Bäusche nachziehen, dann das Innere wieder ausradieren, übrig bleibt nur die Außenkante
  const line = canvas(), l = pen(line);
  l.strokeStyle = INK;
  for (const p of puffs) { l.lineWidth = 1.7 + rnd() * .7; blob(l, p, 0); l.stroke(); }
  l.globalCompositeOperation = 'destination-out';
  for (const p of puffs) { blob(l, p, -.6); l.fill(); }
  // Lücken wie beim Absetzen des Stifts
  for (let i = 0; i < 4; i++) { l.beginPath(); l.arc(90 + rnd() * (TW - 180), base - 22 - rnd() * 24, 8 + rnd() * 9, 0, TAU); l.fill(); }
  mask(l, 0, base - 18, 0, base, [[0, 1], [1, 0]]);
  // lange Schlieren in und unter der Bank, mal mit eingerolltem Ende
  l.strokeStyle = INK; l.lineWidth = 1.5;
  for (let i = 0; i < 5; i++) {
    const len = 60 + rnd() * 120, x = 50 + rnd() * (TW - 100 - len), y = base - 14 + i * 8 + rnd() * 4, h = 3 + rnd() * 4;
    l.globalAlpha = .75 - i * .1;
    l.beginPath(); l.moveTo(x, y); l.bezierCurveTo(x + len * .3, y - h, x + len * .65, y + h, x + len, y - 1);
    if (i < 2) for (let k = 0; k <= 16; k++) { const q = k / 16, a = Math.PI / 2 - q * 4.9, r = 7 * (1 - .65 * q); l.lineTo(x + len + 2 + Math.cos(a) * r * 1.25, y - 8 + Math.sin(a) * r); }
    l.stroke();
  }
  l.globalAlpha = 1;
  mask(l, 0, 0, TW, 0, [[0, 0], [.2, 1], [.8, 1], [1, 0]]);

  // Füllung: Bausch-Fläche, oben an der Kontur dicht, nach unten und zu den Enden auslaufend
  const cv = canvas(), c = pen(cv);
  c.fillStyle = FILL;
  for (const p of puffs) { blob(c, p, 0); c.fill(); }
  const g = c.createLinearGradient(0, base - 14, 0, base + 6);
  g.addColorStop(0, 'rgba(222,228,239,0)'); g.addColorStop(1, FILL);
  c.fillStyle = g; c.fillRect(0, base - 14, TW, TH);
  mask(c, 0, base - 30, 0, TH - 4, [[0, 1], [.4, .75], [1, 0]]);
  mask(c, 0, 0, TW, 0, [[0, 0], [.24, 1], [.76, 1], [1, 0]]);
  c.drawImage(line, 0, 0, TW, TH);
  return PIXI.Texture.from(cv);
}

const smooth = v => { const u = v < 0 ? 0 : v > 1 ? 1 : v; return u * u * (3 - 2 * u); };

export function createFog({ scene, before }) {
  const root = new PIXI.Container(); root.name = 'fog'; root.visible = false;
  const veil = new PIXI.Sprite(PIXI.Texture.WHITE); veil.tint = 0xe2e7f0;
  const layer = new PIXI.Container();
  root.addChild(veil, layer);
  scene.addChildAt(root, scene.getChildIndex(before));

  const B = [];
  let tex = null, W = 0, H = 0, mix = 0, lastT = -1, clock = 0, reduced = false;
  try { reduced = matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { /* alte Browser */ }

  // Bänke reihenweise von hinten (oben) nach vorn; benachbarte Reihen ziehen verschieden schnell
  function build(w, h) {
    if (!tex) tex = [bankTex(), bankTex(), bankTex(), bankTex(), bankTex()];
    W = w; H = h;
    for (const b of B) b.s.destroy();
    B.length = 0;
    const span = W + TW, per = Math.max(2, Math.round(span / GAP));
    const rows = Math.max(2, Math.min(Math.floor(MAX_BANKS / per), Math.round(H / ROW)));
    for (let r = 0; r < rows; r++) {
      const v = 7 + rnd() * 9, off = rnd() * span;
      for (let i = 0; i < per; i++) {
        const s = new PIXI.Sprite(tex[(rnd() * tex.length) | 0]);
        const k = .75 + rnd() * .5;
        s.anchor.set(.5, .7); s.scale.set((rnd() < .5 ? -k : k) / S, k / S);
        layer.addChild(s);
        B.push({ s, x: off + (i + (rnd() - .5) * .5) * span / per, y: (r + .6 + (rnd() - .5) * .5) * H / rows, v, ph: rnd() * TAU, a: .62 + rnd() * .2 });
      }
    }
  }

  function frame(world, t) {
    const dt = lastT < 0 || t < lastT ? 0 : Math.min(.1, t - lastT); lastT = t;
    const want = world.weather === 'nebel' ? 1 : 0;
    mix += Math.sign(want - mix) * Math.min(Math.abs(want - mix), dt / FADE_T);
    root.visible = mix > 0;
    if (!root.visible) return;
    if (W !== world.W || H !== world.H) build(world.W, world.H);
    if (!reduced) clock += dt;
    veil.width = W; veil.height = H; veil.alpha = .34 * mix;
    const span = W + TW;
    for (const b of B) {
      const x = (b.x + b.v * clock) % span - TW / 2;
      b.s.position.set(x, b.y + Math.sin(clock * .35 + b.ph) * 4);
      b.s.alpha = mix * b.a * (.85 + .15 * Math.sin(clock * .5 + b.ph * 2)) * smooth((x + TW * .2) / EDGE) * smooth((W + TW * .2 - x) / EDGE);
    }
  }

  return { frame, debug: () => ({ banks: B.length, mix }) };
}
