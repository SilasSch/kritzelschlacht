// Titelbild (Overhaul 27.12.): läuft beim Start über einer kleinen Dauerschlacht. Von hier geht es mit einem Klick in
// Tutorial oder Kampagne, Schlacht, Tageschallenge, Sandkasten und Lexikon. Zurück führt der Schriftzug oben links.
import { tr, LANG } from '../i18n.js';
import { spawn } from '../world.js';
import { placeRect, tRect, tCircle } from '../sim.js';

// Bühne des Titelbilds: Burgtor in der Mitte (links liegt das Menü), Fluss mit Furt und Wald, von rechts kommen immer neue Angreifer
export function titleScene(world, n = 0) {
  world.teamMode = true;
  for (const [x, y, r] of [[.42, .08, .06], [.49, .05, .05], [.93, .93, .08], [.86, .99, .06], [.93, .06, .07], [.46, .97, .06], [.40, .93, .05], [.10, .5, .14]]) tCircle(world, 'wald', x, y, r);
  // Fluss aus dicht gesetzten Tupfen, Breite und Lauf schwanken; in der Mitte liegt die Furt
  for (let i = 0; i <= 120; i++) { const q = i / 120; if (q > .36 && q < .64) continue; const end = Math.min(1, Math.abs(q - .5) * 9 - 1.2); tCircle(world, 'wasser', .69 + Math.sin(q * 5.2) * .035 + Math.sin(q * 13) * .008, q, (.030 + .007 * Math.sin(q * 17 + 2)) * (.6 + .4 * end)); }
  world.props = [{ k: 'hut', x: world.W * .575, y: world.H * .235, s: 1 }, { k: 'hut', x: world.W * .53, y: world.H * .885, s: .85 }, { k: 'hut', x: world.W * .605, y: world.H * .93, s: 1.05 }];
  for (const r of [[.40, .20, .416, .43], [.40, .62, .416, .86], [.24, .20, .416, .228], [.24, .832, .416, .86]]) tRect(world, 'mauer', ...r);
  tCircle(world, 'huegel', .88, .52, .075);
  const sets = [
    [[['ritter', 8], ['schuetze', 12], ['koenig', 1]], [['krieger', 24], ['reiter', 8]]],
    [[['roemer', 16], ['schuetze', 10]], [['wolf', 14], ['elefant', 1], ['speer', 8]]],
    [[['krieger', 18], ['magier', 6]], [['ghul', 0], ['minibot', 14], ['troll', 2]]],
    [[['pikenier', 14], ['grenadier', 8]], [['raptor', 10], ['trike', 2], ['hoehle', 12]]],
  ];
  const [L, R] = sets[n % sets.length];
  L.forEach(([t, k], i) => { if (k === 1) spawn(world, t, world.W * .43, world.H * .53, 'blau'); else if (k) placeRect(world, t, k, .51 - i * .07, .34, .56 - i * .07, .72, 'blau'); });
  R.forEach(([t, k], i) => { if (k) placeRect(world, t, k, .80 + i * .08, .30, .85 + i * .08, .74, 'rot'); });
}

export function createTitle({ game, save, audio, actions }) {
  const el = document.getElementById('ovTitle'), menu = document.getElementById('titleMenu'), logo = document.querySelector('.hud .logo');
  let open = false, was = null;
  const item = (cls, icon, label, sub, fn) => {
    const b = document.createElement('button'); b.className = 'tb ' + cls;
    b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg><span><b></b><small></small></span>`;
    b.querySelector('b').textContent = label; b.querySelector('small').textContent = sub;
    b.onclick = () => { audio.init(); hide(); fn(); };
    return b;
  };
  const ICO = {
    play: '<path d="M7 4.5l12 7.5-12 7.5z"/>', map: '<path d="M4 6l5-2 6 2 5-2v14l-5 2-6-2-5 2zM9 4v14M15 6v14"/>',
    sword: '<path d="M5 19l4-4M7.5 13.5l3 3M9 15L19.5 4.5M4 4.5L15 15M13.5 16.5l3-3M15 15l4 4"/>', sun: '<rect x="4" y="5.5" width="16" height="14" rx="2"/><path d="M4 10h16M8.5 3v4M15.5 3v4M9 15l2 2 4-4"/>',
    pen: '<path d="M4 20l1.2-4.6L16 4.6a2 2 0 012.8 0l.6.6a2 2 0 010 2.8L8.6 18.8z"/><path d="M14 6.6l3.4 3.4"/>', book: '<path d="M12 6.5C10 5 7 4.5 4 5v13c3-.5 6 0 8 1.5 2-1.5 5-2 8-1.5V5c-3-.5-6 0-8 1.5zM12 6.5v13"/>',
  };
  function build() {
    menu.innerHTML = '';
    const n = actions.nextLevel(), fresh = !save.tutorial && !Object.keys(save.stars).length;
    if (fresh) menu.append(item('main', ICO.play, tr('Losspielen'), tr('Lerne in einer Minute, wie man Armeen malt'), actions.tutorial));
    else if (n) menu.append(item('main', ICO.play, tr('Weiterspielen'), tr(n.n), () => actions.mission(n.id)));
    menu.append(
      item('', ICO.map, tr('Kampagne'), tr('{n} Sterne gesammelt', { n: Object.values(save.stars).reduce((a, b) => a + b, 0) }), actions.campaign),
      item('', ICO.sword, tr('Schlacht'), tr('Zwei Armeen, allein, zu zweit oder online'), actions.battle),
      item('', ICO.sun, tr('Tageschallenge'), tr('Jeden Tag ein neues Rätsel'), actions.daily),
      item('', ICO.pen, tr('Sandkasten'), tr('Frei malen, alles ausprobieren'), actions.sandbox),
      item('', ICO.book, tr('Lexikon'), tr('Alle Einheiten und ihre Konter'), actions.lexicon));
    // Ton, Vollbild und Sprache schon auf dem Titelbild
    const row = document.createElement('div'); row.className = 'trow';
    const small = (label, fn) => { const b = document.createElement('button'); b.className = 'btn'; b.textContent = label; b.onclick = () => fn(b); row.append(b); return b; };
    const snd = m => (m ? tr('Ton: aus') : tr('Ton: an'));
    small(snd(save.muted), b => { b.textContent = snd(actions.mute()); });
    if (document.fullscreenEnabled) small(tr('Vollbild'), () => { const p = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen(); if (p && p.catch) p.catch(() => {}); });
    small(LANG === 'en' ? 'Deutsch' : 'English', () => actions.lang());
    menu.append(row);
  }
  function show() {
    if (open) return; open = true; build(); was = document.activeElement;
    el.hidden = false; document.body.classList.add('title'); actions.stage(true);
    menu.querySelector('button').focus({ preventScroll: true });
  }
  function hide() {
    if (!open) return; open = false;
    el.hidden = true; document.body.classList.remove('title'); actions.stage(false);
    if (was && was.focus && was !== document.body) try { was.focus(); } catch { /* weg */ }
  }
  if (logo) { logo.setAttribute('role', 'button'); logo.tabIndex = 0; logo.title = tr('Zum Titelbild'); logo.onclick = () => actions.canOpen() && show(); logo.onkeydown = e => { if (e.key === 'Enter') logo.onclick(); }; }
  window.addEventListener('keydown', e => {
    if (!open) return;
    const list = [...menu.querySelectorAll('button')], i = list.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); list[(i + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length].focus(); }
    else if (e.key === 'Escape') { e.preventDefault(); hide(); actions.sandbox(); }
  });
  return { show, hide, get open() { return open; } };
}
