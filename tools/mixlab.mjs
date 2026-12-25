// Gemischte Armeen bei gleichen Punkten (25.12., Wunsch Silas: Schlachten sollen sich knapp anfühlen).
// node tools/mixlab.mjs [schlachten=300] [punkte=230] [regel=armee] [saat=1]
// Zieht je Schlacht zwei zufällige gemischte Armeen (Front, Fernkampf, dazu ein dritter Typ) aus einer Regel (rules.js),
// stellt sie wie ein Mensch auf (bot.placePlan) und gibt der Hälfte der Gruppen eine Kritzel-Form (shapes.js); die übrigen
// Labore lassen diese Boni weg. Meldet, wie viel der Sieger übrig hat, und schätzt die Stärke je Einheit.
//   übrig    = Punkte des Siegers nach LP gewichtet, in % seines Einsatzes. knapp: höchstens 25 %, klar: über 50 %
//   Stärke   = Regression von Ausgang (−1 … +1) auf die Punktanteile: 0 = Durchschnitt der Regel, +0,3 = deutlich zu stark
// SET="magier.dmg=18,tesla.cost=8": Probewerte ohne Codeänderung. FORM=0: ohne Kritzel-Formen. JSON=1: Rohdaten als letzte Zeile.
// FIX="roemer:57+schuetze:25|krieger:62+schuetze:30+magier:4": feste Aufstellung statt zufälliger, Seiten im Wechsel.
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { UNITS, YOUNG, YOUNG_HP, YOUNG_DMG } from '../game/js/data.js';
import { createWorld, spawn, rebuildHash } from '../game/js/world.js';
import { step, battleWinner } from '../game/js/sim.js';
import { ruleAllows } from '../game/js/rules.js';
import { createRng } from '../game/js/rng.js';
import { applyShape } from '../game/js/shapes.js';
import { makeCtx, placePlan, addShapes } from '../game/js/bot.js';

for (const kv of (process.env.SET || '').split(',').filter(Boolean)) {
  const [k, v] = kv.split('='), [t, f] = k.split('.');
  if (!UNITS[t] || !(f in UNITS[t])) throw new Error(`SET: unbekannt ${k}`);
  UNITS[t][f] = +v;
  if (YOUNG[t] && f === 'hp') YOUNG[t].hp = v * YOUNG_HP;
  if (YOUNG[t] && f === 'dmg') YOUNG[t].dmg = v * YOUNG_DMG;
}
const W = 1600, H = 900, FORM_P = process.env.FORM === '0' ? 0 : .5;
const T = UNITS;
const isHeal = t => !!T[t].heal || !!T[t].support;
const isRanged = t => T[t].range >= 60 && !isHeal(t);
const layer = t => (isHeal(t) ? 'back' : isRanged(t) ? (T[t].range >= 300 ? 'back' : 'mid') : T[t].speed >= 80 || T[t].fly ? 'flank' : 'front');
const group = (type, n) => ({ type, n, layer: layer(type), shape: null });

// Zufällige Mischung: rund halb Front, ein Drittel Fernkampf, der Rest ein beliebiger dritter Typ (Helfer höchstens 10 %)
export function mixPlan(pool, pts, rand) {
  const cheap = pool.filter(t => T[t].cost <= pts * .3), pick = a => a[Math.floor(rand() * a.length)];
  const front = pick(cheap.filter(t => !isRanged(t) && !isHeal(t))), fern = pick(cheap.filter(isRanged));
  const rest = pick(cheap.filter(t => t !== front && t !== fern));
  const share = [[front, .4 + rand() * .2], [fern, .25 + rand() * .15]].filter(s => s[0]);
  const plan = new Map(); let left = pts;
  const buy = (t, p) => { const n = Math.floor(Math.min(p, left) / T[t].cost + 1e-9); if (n > 0) { plan.set(t, (plan.get(t) || 0) + n); left -= n * T[t].cost; } };
  for (const [t, s] of share) buy(t, s * pts);
  if (rest) buy(rest, isHeal(rest) ? pts * .1 : left);
  for (const [t] of [...share].sort((a, b) => T[b[0]].cost - T[a[0]].cost)) buy(t, left);
  return [...plan].map(([t, n]) => group(t, n));
}
const parseFix = s => s.split('|').map(a => a.split('+').map(g => { const [t, n] = g.split(':'); return group(t, +n); }));
const cost = plan => plan.reduce((s, p) => s + p.n * T[p.type].cost, 0);

function fight(k, { pts, rule, seed, fix }) {
  const rng = createRng(seed * 100003 + k), rand = () => rng();
  const pool = Object.keys(T).filter(t => ruleAllows(rule, t) && t !== 'koenig');
  let [a, b] = fix ? parseFix(fix) : [mixPlan(pool, pts, rand), mixPlan(pool, pts, rand)];
  const swap = fix && k % 2; if (swap) [a, b] = [b, a];
  const w = createWorld(W, H, seed * 7919 + k); w.teamMode = true;
  for (const [side, plan] of [['blau', a], ['rot', b]]) {
    addShapes(plan, rand, FORM_P);
    for (const u of placePlan(makeCtx({ W, H, side, cat: rule, budget: pts, cap: 600 }), plan, rand)) {
      const n = spawn(w, u.type, u.x, u.y, side); if (u.shape) applyShape(n, u.shape, true);
    }
  }
  rebuildHash(w);
  const sum = () => { const s = { blau: 0, rot: 0 }; for (const u of w.units) if (u.alive && T[u.type].paint !== false) s[u.team] += T[u.type].cost * Math.min(1, u.hp / u.T.hp); return s; };
  const s0 = { blau: cost(a), rot: cost(b) };
  let t = 0, r = null;
  while (!(r = battleWinner(w, t))) { step(w, 1 / 60); w.events.length = 0; t += 1 / 60; }
  const s = sum(), win = r === 'draw' ? 0 : r === 'blau' ? 1 : -1;
  const left = win > 0 ? s.blau / s0.blau : win < 0 ? s.rot / s0.rot : 0;
  const share = (p, c) => Object.fromEntries(p.map(g => [g.type, g.n * T[g.type].cost / c]));
  return { k, a: share(a, s0.blau), b: share(b, s0.rot), win: swap ? -win : win, left, t };
}

// Ridge-Regression ohne Bibliothek: y = Σ (Anteil A − Anteil B) · Stärke
export function strengths(res, lambda = 1) {
  const ts = [...new Set(res.flatMap(r => [...Object.keys(r.a), ...Object.keys(r.b)]))], n = ts.length;
  const M = ts.map((_, i) => ts.map((_, j) => (i === j ? lambda : 0)).concat(0)), cnt = ts.map(() => 0);
  for (const r of res) {
    const x = ts.map(t => (r.a[t] || 0) - (r.b[t] || 0)), y = r.win * (.5 + .5 * r.left);
    ts.forEach((t, i) => { cnt[i] += (t in r.a) + (t in r.b); });
    for (let i = 0; i < n; i++) if (x[i]) { for (let j = 0; j < n; j++) M[i][j] += x[i] * x[j]; M[i][n] += x[i] * y; }
  }
  for (let i = 0; i < n; i++) for (let k = 0; k < n; k++) if (k !== i) { const f = M[k][i] / M[i][i]; if (f) for (let j = i; j <= n; j++) M[k][j] -= f * M[i][j]; }
  return ts.map((t, i) => ({ t, s: M[i][n] / M[i][i], n: cnt[i] })).sort((p, q) => q.s - p.s);
}

if (!isMainThread) {
  const { from, step: st, N, o } = workerData, out = [];
  for (let k = from; k < N; k += st) out.push(fight(k, o));
  parentPort.postMessage(out);
} else {
  const N = +process.argv[2] || 300, o = { pts: +process.argv[3] || 230, rule: process.argv[4] || 'armee', seed: +process.argv[5] || 1, fix: process.env.FIX || null };
  const C = Math.min(N, availableParallelism());
  const res = (await Promise.all(Array.from({ length: C }, (_, from) => new Promise((ok, no) => {
    new Worker(new URL(import.meta.url), { workerData: { from, step: C, N, o } }).on('message', ok).on('error', no);
  })))).flat().sort((x, y) => x.k - y.k);
  const pc = f => `${(res.filter(f).length / N * 100).toFixed(0)} %`, L = res.map(r => r.left).sort((x, y) => x - y);
  console.log(`${o.rule}, ${o.pts} Punkte, ${N} Schlachten: knapp ${pc(r => r.left <= .25)}, klar ${pc(r => r.left > .5)}, übrig im Mittel ${(L[N >> 1] * 100).toFixed(0)} %, Dauer ${(res.reduce((s, r) => s + r.t, 0) / N).toFixed(0)} s`);
  if (o.fix) console.log(`A gewinnt ${res.filter(r => r.win > 0).length}/${N}`);
  else for (const { t, s, n } of strengths(res)) console.log(`${t.padEnd(12)} ${(s >= 0 ? '+' : '') + s.toFixed(2)}  (${n}×)`);
  if (process.env.JSON) console.log('JSON' + JSON.stringify(res));
}
