// Bildqualität an die Grafikkarte anpassen (Overhaul 27.12.): der Boden ist ein Shader über das ganze Bild. Schafft die
// Grafikkarte das nicht, sinkt erst die Auflösung, zuletzt wird der Boden nur noch jedes CACHE_EVERY-te Bild gemalt.
// Es geht nur abwärts: ein Bild, das ständig zwischen scharf und weich springt, stört mehr als ein weiches.
export const SLOW_MS = 24, GPU_MS = 10, HOLD = 2.5, CACHE_EVERY = 5;

// Stufen { res, cache } für die Pixeldichte des Bildschirms
export function levels(dpr) {
  const out = [{ res: dpr, cache: false }];
  if (dpr > 1.5) out.push({ res: 1.5, cache: false });
  if (dpr > 1) out.push({ res: 1, cache: false });
  out.push({ res: 1, cache: true });
  return out;
}

// step(rawMs, cpuMs) je Bild: liefert die neue Stufe, wenn die Grafikkarte HOLD s lang nicht mitkommt, sonst null.
// Zählt nur, was nicht am Prozessor liegt (rawMs − cpuMs); lange Lücken (Tab im Hintergrund) zählen nicht.
export function createQuality(dpr) {
  const L = levels(dpr); let i = 0, slow = 0, all = 0;
  return {
    get level() { return i; }, get current() { return L[i]; },
    step(rawMs, cpuMs) {
      if (rawMs > 400 || i >= L.length - 1) return null;
      const s = rawMs / 1000; all += s; if (rawMs > SLOW_MS && rawMs - cpuMs > GPU_MS) slow += s;
      if (all < HOLD) return null;
      const bad = slow > all * .7; all = slow = 0;
      return bad ? L[++i] : null;
    },
  };
}
