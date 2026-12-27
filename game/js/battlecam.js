// Kampfkamera (Overhaul 27.12.): fährt im Kampf ruhig an das Geschehen heran und hält alle Kämpfenden im Bild. Sobald
// jemand selbst zoomt oder schwenkt, gibt sie bis zum nächsten Kampf ab. Reine Kamera-Mathematik (camera.js), kein DOM,
// kein Einfluss auf die Simulation.
import { clampCamera } from './camera.js';

export const BCAM = { PAD: 120, MAX: 1.9, EVERY: .25, POS: .9, ZOOM: 1.3, DEAD: .07, TRIM: .04 };

// Ausschnitt { x, y, w, h } um die lebenden Einheiten ohne die äußersten TRIM (einzelne Fliehende), oder null
export function frameOf(units, tmpX = [], tmpY = []) {
  tmpX.length = tmpY.length = 0;
  for (const u of units) if (u.alive) { tmpX.push(u.x); tmpY.push(u.y - (u.z || 0) * .5); }
  const n = tmpX.length; if (!n) return null;
  const by = (a, b) => a - b; tmpX.sort(by); tmpY.sort(by);
  const k = n > 12 ? Math.floor(n * BCAM.TRIM) : 0;
  const x0 = tmpX[k], x1 = tmpX[n - 1 - k], y0 = tmpY[k], y1 = tmpY[n - 1 - k];
  return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, w: x1 - x0 + BCAM.PAD * 2, h: y1 - y0 + BCAM.PAD * 2 };
}

export function createBattleCam(cam) {
  let on = false, free = false, tgt = null, z = 0, wait = 0, home = false, mine = null;
  const same = () => mine && Math.abs(mine.x - cam.x) < 1e-6 && Math.abs(mine.y - cam.y) < 1e-6 && mine.z === cam.zoom;
  const keep = () => { mine = { x: cam.x, y: cam.y, z: cam.zoom, w: cam.viewW, h: cam.viewH }; };
  function glide(cx, cy, zt, dt) {
    const px = cam.x + cam.viewW / cam.zoom / 2, py = cam.y + cam.viewH / cam.zoom / 2;
    const kz = 1 - Math.exp(-dt / BCAM.ZOOM), kp = 1 - Math.exp(-dt / BCAM.POS);
    cam.zoom *= (zt / cam.zoom) ** kz;
    if (Math.abs(cam.zoom / zt - 1) < 5e-4) cam.zoom = zt;
    cam.x = px + (cx - px) * kp - cam.viewW / cam.zoom / 2; cam.y = py + (cy - py) * kp - cam.viewH / cam.zoom / 2;
    clampCamera(cam);
  }
  return {
    get active() { return on && !free; },
    // fight: wird gerade gekämpft? enabled: Einstellung und keine andere Kamerafahrt
    frame(units, fight, enabled, dt) {
      if (mine && !same() && (mine.w === cam.viewW && mine.h === cam.viewH)) { if (on || home) free = true; home = false; }
      if (fight && !on) { on = true; free = false; home = false; tgt = null; wait = 0; z = cam.zoom; }
      if (!fight && on) { on = false; home = !free; free = false; }
      if (!enabled) { home = false; mine = null; return; }
      if (on && !free) {
        wait -= dt;
        if (wait <= 0) {
          wait = BCAM.EVERY; const f = frameOf(units);
          if (f) {
            const want = Math.min(cam.fit * BCAM.MAX, Math.max(cam.fit, Math.min(cam.viewW / f.w, cam.viewH / f.h)));
            if (!tgt || Math.abs(want / z - 1) > BCAM.DEAD || want < z) z = want;   // hineinzoomen erst, wenn es sich lohnt: kein Pumpen
            tgt = f;
          }
        }
        if (tgt) glide(tgt.x, tgt.y, z, dt);
        keep();
      } else if (home) {
        glide(cam.worldW / 2, cam.worldH / 2, cam.fit, dt * 2.4);
        if (cam.zoom === cam.fit) home = false;
        keep();
      } else mine = null;
    },
    stop() { home = false; mine = null; },
  };
}
