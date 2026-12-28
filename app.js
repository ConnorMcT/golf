import { COURSE } from './course.js';
import { MAP } from './map.js';
import { GROUND } from './elevation.js';
import * as store from './store.js';
import * as L from './logic.js';
import { gps, startGPS, stopGPS, mark, getFix, currentWind, backfillWind } from './device.js';

const VERSION = 12; // same number as in sw.js
const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const yd = (n) => (n == null ? '–' : Math.round(n));

const CLUBS = [
  ['D', 'Driver'], ['3W', '3 wood'], ['5W', '5 wood'], ['7W', '7 wood'], ['3H', '3 hybrid'], ['4H', '4 hybrid'], ['5H', '5 hybrid'],
  ['3i', '3 iron'], ['4i', '4 iron'], ['5i', '5 iron'], ['6i', '6 iron'], ['7i', '7 iron'], ['8i', '8 iron'], ['9i', '9 iron'],
  ['PW', 'Pitching wedge'], ['GW', 'Gap wedge'], ['SW', 'Sand wedge'], ['LW', 'Lob wedge'],
];
// Ordinary amateur distances, used only until there are real or typed ones. Always labelled as such.
const TYPICAL = { D: 220, '3W': 200, '5W': 187, '7W': 176, '3H': 184, '4H': 175, '5H': 166, '3i': 178, '4i': 170, '5i': 161, '6i': 151, '7i': 141, '8i': 130, '9i': 119, PW: 107, GW: 94, SW: 80, LW: 64 };
const clubName = (id) => CLUBS.find((c) => c[0] === id)?.[1] ?? id;
const LIES = { tee: 'Tee', fairway: 'Fairway', rough: 'Rough', sand: 'Sand', trees: 'Trees' };
const STRIKES = { pure: 'Pure', ok: 'Okay', mis: 'Mishit' };
const DIRS = { left: 'Left', straight: 'Straight', right: 'Right' };
const PURPOSES = { fun: 'For fun', counts: 'Counts', practice: 'Practice' };
const GAMES = { stroke: 'Stroke play', match: 'Match play', skins: 'Skins', stableford: 'Stableford', scramble: 'Scramble', wolf: 'Wolf', other: 'Something else' };
const LENGTHS = { 18: '18 holes', 9: '9 holes' };
/** Index of the hole the round starts on. Rounds saved before `first` existed only started on 10 for a back nine. */
const firstHole = (r) => r.first ?? (r.length === 'back' ? 9 : 0);
const SPOTS = { pin: 'Pin today', middle: 'Middle of green', front: 'Front of green', back: 'Back of green', water: 'Water', bunker: 'Bunker', ob: 'OB line', trees: 'Trees', layup: 'Good layup spot' };
const PUTTS = { tap: 'Under 3 ft', short: '3–10 ft', mid: '10–25 ft', long: '25 ft+' };

let S = { tee: 'Blue', bag: ['D', '3W', '5W', '4H', '5i', '6i', '7i', '8i', '9i', 'PW', 'GW', 'SW', 'LW'], pals: [], greens: {}, spots: [], teeLog: [], typed: {}, activeId: null, lastBackup: null };
let rounds = [];
let tab = 'play';
let openRound = null;
let clubFilter = 'all';
let wind = null;
let setup = { purpose: 'fun', game: 'stroke', length: '18', two: false, pals: [] };

const active = () => rounds.find((r) => r.id === S.activeId);
const tees = (r) => COURSE.tees[r?.tee ?? S.tee];
const newHoles = () => COURSE.par.map(() => ({ shots: [], putts: null, firstPutt: null, onGreen: false, done: false, override: null }));
/** Each ball has its own 18 holes. Ball 1 is `holes`, which is also where a hole's pin and tee spot are kept. */
const balls = (r) => (r.holes2 ? [r.holes, r.holes2] : [r.holes]);
const ballOf = (r) => (r.two ? r.ball || 0 : 0);
const cur = () => { const r = active(); return r && balls(r)[ballOf(r)][r.hole]; };
const holeDone = (r, i) => r.holes[i].done && (!r.two || r.holes2[i].done);
const inRound = (r, i) => r.length === '18' || (r.length === 'front' ? i < 9 : i > 8);

async function persist(what) {
  try { await (what === 'settings' ? store.saveSettings(S) : store.saveRound(what)); }
  catch (e) { console.error(e); toast('That didn’t save. Your phone may be out of storage.', true); }
}
let toastTimer;
function toast(msg, bad = false, undo = null, label = 'Undo') {
  const t = $('#toast');
  t.className = bad ? 'show bad' : 'show';
  t.textContent = msg;
  if (undo) {
    const b = document.createElement('button');
    b.textContent = label;
    b.onclick = () => { t.className = ''; undo(); };
    t.append(b);
  }
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = ''; }, undo || bad ? 7000 : 3000);
}

// ---------- small pieces ----------
const chips = (act, options, value, extra = '') =>
  `<div class="chips ${extra}">${Object.entries(options).map(([k, v]) => `<button data-a="${act}" data-v="${esc(k)}" aria-pressed="${Array.isArray(value) ? value.includes(k) : String(value) === k}">${esc(v)}</button>`).join('')}</div>`;

const allShots = (filter = 'all') =>
  rounds.filter((r) => filter === 'all' || r.purpose === filter).flatMap((r) => balls(r).flatMap((b) => b.flatMap((h, i) => h.shots.map((s) => ({ ...s, round: r, hole: i + 1 })))));
/** How far each club goes, from the best source there is: measured good shots, then a typed number, then a typical one. */
let known = {};
function learnClubs() {
  const all = allShots();
  known = Object.fromEntries(S.bag.map((c) => {
    const s = L.clubStats(all.filter((x) => x.club === c));
    if (s.n >= L.MIN_PURE) return [c, { yards: s.stock, src: 'mine', depth: Math.max(8, (s.max - s.min) / 2) }];
    const own = S.typed[c];
    return [c, { yards: own || TYPICAL[c], src: own ? 'typed' : 'typical', depth: (own || TYPICAL[c]) * 0.07 }];
  }));
}
/** Leaves out typical distances: a suggestion should rest on something you told us or did. */
const stocks = () => Object.fromEntries(Object.entries(known).filter(([, k]) => k.src !== 'typical').map(([c, k]) => [c, k.yards]));

function windText(line) {
  if (!wind) return navigator.onLine ? 'Checking wind…' : 'No signal, wind fills in later';
  const base = `${Math.round(wind.speed)} km/h ${L.compass(wind.dir)}${wind.gust ? `, gusts ${Math.round(wind.gust)}` : ''}`;
  if (line == null || wind.speed < 5) return base;
  const { head, cross } = L.windOnLine(wind, line);
  const along = Math.abs(head) > 4 ? `${Math.round(Math.abs(head))} ${head > 0 ? 'into' : 'helping'}` : '';
  const side = Math.abs(cross) > 4 ? `${Math.round(Math.abs(cross))} ${cross > 0 ? 'left to right' : 'right to left'}` : '';
  return `${base} · ${[along, side].filter(Boolean).join(', ') || 'little effect'}`;
}

const ll = ([lat, lng]) => ({ lat, lng });
/** Where the hole is played to: today's pin, a middle you saved yourself, or the mapped middle. */
const target = (r) => { const own = S.greens[r.hole + 1]; return r.holes[r.hole].pin || (own?.from === 'me' ? own : ll(MAP[r.hole].middle)); };

/** The hole from above, turned so the tee is on the left, with your balls on it. */
function holeArt(round, i) {
  const m = MAP[i], shots = round.holes[i] ? balls(round)[ballOf(round)][i].shots : [];
  const W = 390, H = 150, x0 = 28, x1 = 344, mid = 78;
  const tee = ll(m.tee), line = L.bearing(tee, ll(m.middle)), k = (x1 - x0) / L.yardsBetween(tee, ll(m.middle));
  const at = (p) => { const q = L.project(tee, line, p); return [x0 + q.along * k, mid + q.right * k]; };
  const inside = ([x, y]) => [Math.min(W - 8, Math.max(8, x)), Math.min(H - 8, Math.max(8, y))];
  const path = (ps) => ps.map((p) => at(ll(p)).map((n) => n.toFixed(1)).join(' ')).join('L');
  let dots = '';
  for (const s of shots) {
    if (!s.start) continue;
    const [ax, ay] = inside(at(s.start));
    if (s.end) {
      const [bx, by] = inside(at(s.end));
      dots += `<path d="M${ax} ${ay}Q${(ax + bx) / 2} ${Math.min(ay, by) - 24} ${bx} ${by}" class="fly"/><circle cx="${bx}" cy="${by}" r="4.5" class="ball"/>`;
    }
    dots += `<circle cx="${ax}" cy="${ay}" r="4.5" class="ball"/>`;
  }
  // Only on this hole: from the car park you would be a dot stuck to the edge.
  if (gps.pos && L.yardsBetween(gps.pos, ll(m.middle)) < 700) { const [x, y] = inside(at(gps.pos)); dots += `<circle cx="${x}" cy="${y}" r="10" class="halo"/><circle cx="${x}" cy="${y}" r="5" class="me"/>`; }
  const [px, py] = at(round.holes[i]?.pin ?? ll(m.middle));
  return `<svg viewBox="0 0 ${W} ${H}" class="art" role="img" aria-label="Map of the hole with your shots">
    <path class="fw" d="M${path(m.line)}" style="stroke-width:${Math.min(36, 38 * k).toFixed(1)}"/>
    ${m.hazards.map((h) => `<path class="${h.type}" d="M${path(h.shape)}Z"/>`).join('')}
    <path class="grn" d="M${path(m.green)}Z"/>
    <path class="pin" d="M${px} ${py}v-30"/><path class="flag" d="M${px} ${py - 30}l16 5-16 6z"/>
    ${dots}</svg>`;
}

/** The rest of the hole from above, green at the top: yards on the trouble, and where the club should finish. */
function caddy(r, x) {
  const m = MAP[r.hole], W = 390, H = 270, from = x.from, up = L.bearing(from, x.aim);
  const spots = S.spots.filter((s) => s.hole === r.hole + 1 && ['water', 'bunker', 'ob', 'trees', 'layup'].includes(s.kind)).map((s) => ({ s, q: L.project(from, up, s) })).filter(({ q }) => q.along > 5);
  const see = [from, x.aim, x.via, ...m.green.map(ll), ...x.hazards.flatMap((h) => h.at.map(ll)), ...(x.zone ? [x.zone.at] : [])].map((p) => L.project(from, up, p));
  const top = Math.max(60, ...see.map((q) => q.along)), l = Math.min(-20, ...see.map((q) => q.right)), rt = Math.max(20, ...see.map((q) => q.right));
  const k = Math.min((H - 56) / top, (W - 90) / (rt - l)), cx = W / 2 - ((l + rt) / 2) * k, y0 = H - 24;
  const at = (p) => { const q = L.project(from, up, p); return [cx + q.right * k, y0 - q.along * k]; };
  const xy = (p) => at(p).map((n) => n.toFixed(1)).join(' ');
  const path = (ps) => ps.map((p) => xy(ll(p))).join('L');
  const used = [];
  const label = (px, py, text, side, cls = '') => {
    const w = text.length * 7.5, right = side !== 'left';
    const lx = Math.min(W - w - 4, Math.max(4, right ? px + 8 : px - 8 - w));
    let ly = Math.min(H - 6, Math.max(14, py + 5));
    while (used.some((u) => Math.abs(u[1] - ly) < 15 && lx < u[0] + u[2] && u[0] < lx + w)) ly += 15;
    if (ly > H - 4) return '';
    used.push([lx, ly, w]);
    return `<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" class="${cls}">${esc(text)}</text>`;
  };
  let zone = '';
  if (x.zone) {
    const [zx, zy] = at(x.zone.at), turn = L.bearing(from, x.via) - up;
    zone = `<ellipse cx="${zx.toFixed(1)}" cy="${zy.toFixed(1)}" rx="${Math.max(9, x.zone.yards * 0.08 * k).toFixed(1)}" ry="${Math.max(7, x.zone.depth * k).toFixed(1)}" transform="rotate(${turn.toFixed(1)} ${zx.toFixed(1)} ${zy.toFixed(1)})" class="zone"/>${label(zx + Math.max(9, x.zone.yards * 0.08 * k) - 4, zy, `${x.zone.club} ${yd(x.zone.yards)}`, 'right', 'big')}`;
  }
  const [px, py] = at(x.aim);
  const marks = x.hazards.map((h) => {
    const ps = h.at.map((p) => at(ll(p))), side = h.side === 'left' ? 'left' : 'right';
    const ex = side === 'left' ? Math.min(...ps.map((p) => p[0])) : Math.max(...ps.map((p) => p[0]));
    return label(ex, ps.reduce((n, p) => n + p[1], 0) / ps.length, `${yd(h.reach)}–${yd(h.clear)}`, side);
  }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" class="art" role="img" aria-label="Overhead view of the rest of the hole">
    <path class="fw" d="M${path(m.line)}" style="stroke-width:${Math.min(60, 36 * k).toFixed(1)}"/>
    ${m.hazards.map((h) => `<path class="${h.type}" d="M${path(h.shape)}Z"/>`).join('')}
    <path class="grn" d="M${path(m.green)}Z"/><path class="pin" d="M${px} ${py}v-22"/><path class="flag" d="M${px} ${py - 22}l14 4-14 5z"/>
    <path class="fly" d="M${xy(from)}L${xy(x.via)}L${xy(x.aim)}"/>
    ${zone}${spots.map(({ s, q }) => { const [sx, sy] = at(s); return `<circle cx="${sx}" cy="${sy}" r="4" class="spot"/>${label(sx, sy, `${s.kind === 'ob' ? 'OB' : s.kind} ${yd(q.d)}`, q.right < 0 ? 'left' : 'right')}`; }).join('')}
    ${marks}<circle cx="${cx}" cy="${y0}" r="10" class="halo"/><circle cx="${cx}" cy="${y0}" r="5" class="me"/></svg>`;
}

// ---------- play ----------
function viewStart() {
  return `<header class="hero"><h1>${esc(COURSE.name)}</h1>
    ${holeArt({ holes: [] }, 0)}
    <p class="wind">${esc(windText())}</p></header>
  <section><h2>Tees</h2>${teePicker('tee', S.tee)}
    <h2>What kind of round?</h2>${chips('set-purpose', PURPOSES, setup.purpose)}
    <h2>How many holes?</h2>${chips('set-length', LENGTHS, setup.length)}
    <h2>Playing how many balls?</h2>${chips('set-balls', { 1: 'One ball', 2: 'Two balls' }, setup.two ? '2' : '1')}
    <h2>Playing with</h2>${palPicker(setup.pals, 'set-pal')}
    <h2>Game</h2>${chips('set-game', GAMES, setup.game)}
    <p class="hint">The game is saved as a label for now. Scoring it comes later.</p>
    <div class="pair starts"><button class="go" data-a="start" data-v="front">Start front nine<small>Hole 1</small></button><button class="go" data-a="start" data-v="back">Start back nine<small>Hole 10</small></button></div></section>`;
}
const teePicker = (act, sel) => {
  const label = (t) => `${t} ${COURSE.tees[t].reduce((a, b) => a + b).toLocaleString('en-CA')}`;
  const pick = (names) => Object.fromEntries(names.map((t) => [t, label(t)]));
  const usual = ['Blue', 'White'], rest = Object.keys(COURSE.tees).filter((t) => !usual.includes(t));
  return `${chips(act, pick(usual), sel, 'two')}<details ${rest.includes(sel) ? 'open' : ''}><summary>Other tees</summary>${chips(act, pick(rest), sel)}</details>`;
};
const palPicker = (sel, act) => `${S.pals.length ? chips(act, Object.fromEntries(S.pals.map((p) => [p, p])), sel) : ''}
  <form class="add" data-f="pal" data-act="${act}"><input id="pal-name" name="name" maxlength="24" autocomplete="off" placeholder="${S.pals.length ? 'Someone else' : 'Leave empty if solo'}" aria-label="Name"><button>Add</button></form>`;

const teeLogs = (r, i) => S.teeLog.filter((x) => x.hole === i + 1 && x.tee === r.tee && x.round !== r.id);
const usualTee = (r, i) => L.usualTee(MAP[i], teeLogs(r, i), COURSE.tees.Blue[i] - tees(r)[i]);
/** Where today's markers are compared with the usual spot. */
function teeText(r, h) {
  if (!h.teeMark) return '';
  const u = usualTee(r, r.hole), d = Math.round(h.teeMark.along - u.along);
  const than = u.n ? `your average from ${u.n} earlier round${u.n > 1 ? 's' : ''}` : 'the card';
  return `Today’s ${r.tee.toLowerCase()} tees are ${Math.abs(d) < 3 ? `about level with ${than}` : `about ${Math.abs(d)} yd ${d > 0 ? 'shorter' : 'longer'} than ${than}`}.`;
}

function reading() {
  const r = active(), h = cur(), { pin, teeMark } = r.holes[r.hole];
  const me = mark() || (gps.pos && Date.now() - gps.pos.at < 60000 ? gps.pos : null);
  const last = h.shots.at(-1), hole = MAP[r.hole], aim = target(r);
  const flown = me && last?.start && !last.end && last.result === 'ok' && !last.mulligan ? L.yardsBetween(last.start, me) : null;
  const ready = last && last.start && !last.end && !last.mulligan && last.result === 'ok' && (!me || L.yardsBetween(last.start, me) < 15);
  // On a marked tee, measure from the markers rather than from the path.
  const onTee = teeMark && me && L.yardsBetween(me, teeMark) < 60 && (!last || last.mulligan || (ready && last.lie === 'tee'));
  const spot0 = onTee ? teeMark : me;
  const toAim = me ? L.yardsBetween(spot0, aim) : null;
  // Standing at home looking at the app shouldn't read as a 6,000 yard approach.
  const near = toAim != null && toAim < 700;
  // Before you reach the hole, everything is worked out from where the tee usually is.
  const from = near ? spot0 : teeMark ?? usualTee(r, r.hole), toGo = L.yardsBetween(from, aim), line = L.bearing(from, aim);
  const bend = hole.line.length > 2 ? ll(hole.line[1]) : null;
  let via = bend && L.yardsBetween(from, bend) > 60 && L.yardsBetween(bend, ll(hole.middle)) < toGo - 30 ? bend : aim;
  let big, small, edges = '';
  if (near) {
    const e = L.greenEdges(from, hole);
    [big, small] = [yd(toAim), `yards ${onTee ? 'from the markers ' : ''}to the ${pin ? 'pin you saved' : 'middle'}`];
    if (e.front > 5) edges = `Front ${yd(e.front)} · Back ${yd(e.back)}`;
  } else [big, small] = [tees(r)[r.hole], 'yards on the card'];
  const hazards = L.hazardsAhead(from, hole, toGo).slice(0, 5);
  const a = L.groundAt(GROUND, from), b = L.groundAt(GROUND, aim), rise = a == null || b == null ? null : b - a;
  const head = wind ? L.windOnLine(wind, line).head : 0, like = L.playsLike(toGo, rise ?? 0, head);
  const why = [rise == null ? 'slope unknown here' : Math.abs(rise) >= 1 ? `${yd(Math.abs(rise))} yd ${rise > 0 ? 'uphill' : 'downhill'}` : '', wind ? (Math.abs(head) >= 4 ? (head > 0 ? 'into the wind' : 'wind helping') : '') : 'no wind yet'].filter(Boolean).join(', ');
  const plays = toGo > 20 ? `Plays like ${yd(like)}${why ? ` (${why})` : ''}` : '';
  // The club in hand is the one just logged, until you walk away from that spot.
  const sug = near && toGo > 30 ? L.suggestClub(stocks(), like) : null, inHand = ready ? last.club : sug;
  let zone = null, zoneText = 'Pick a club to see where it should land. You can switch before you hit.';
  const club = inHand && (known[inHand] || (TYPICAL[inHand] && { yards: TYPICAL[inHand], src: 'typical', depth: TYPICAL[inHand] * 0.07 }));
  // A club that goes well past the corner is hit at the green, not on through the bend.
  if (club && via !== aim && club.yards > L.yardsBetween(from, bend) + 30) via = aim;
  if (ready && last.punch) zoneText = 'Punch out, so there’s no landing zone.';
  else if (club) {
    const dir = L.bearing(from, via), yards = L.landing(from, dir, club.yards, wind, GROUND), spot = L.travel(from, dir, yards);
    zone = { club: inHand, yards, depth: club.depth, at: spot };
    zoneText = `${clubName(inHand)} should finish about ${yd(yards)}, leaving ${yd(L.yardsBetween(spot, aim))}. ${{ mine: 'From your good shots', typed: 'From the distance you typed in', typical: 'Based on a typical golfer, not you yet' }[club.src]}.`;
  }
  const sig = gps.state === 'denied' ? 'Location is off for this app' : gps.state === 'none' ? 'This phone has no GPS' : gps.state === 'rough' && !me ? 'Only a rough location. Turn on Precise Location' : me ? `GPS within ${Math.round(me.acc * L.M_TO_YD)} yd` : 'Finding you…';
  return { big, small, edges, hazards, flown: flown != null && flown > 5 ? `${yd(flown)} from your last shot` : '', from, aim, via, plays, zone, zoneText, sug, like, line, sig, poor: !me || me.acc > L.MAX_ACC_M };
}
const hazardRows = (x) => x.hazards.map((z) => `<div><dt>${z.type === 'water' ? 'Water' : 'Bunker'} ${z.side}</dt><dd>${yd(z.reach)} to reach, ${yd(z.clear)} to clear</dd></div>`).join('');

function viewPlay() {
  const r = active();
  if (!r) return viewStart();
  const i = r.hole, h = cur(), par = COURSE.par[i], x = reading(), mark = r.holes[i].teeMark;
  const list = r.two ? balls(r) : [r.holes], toPar = (b) => { const s = L.roundStats({ holes: b }, COURSE.par); return s.holes ? L.fmtToPar(s.toPar) : 'E'; };
  const last = h.shots.at(-1);
  const sug = x.sug, map = h.done || h.onGreen ? holeArt(r, i) : caddy(r, x);
  return `<header class="hero">
    <div class="holebar"><button data-a="hole" data-v="-1" aria-label="Previous hole">‹</button>
      <h1>Hole ${i + 1}<small>Par ${par} · ${tees(r)[i]} yd on the card</small></h1>
      <button data-a="hole" data-v="1" aria-label="Next hole">›</button></div>
    ${map}
    <div class="read"><strong id="big">${x.big}</strong><span><span id="small">${esc(x.small)}</span><br><span id="edges">${esc(x.edges)}</span></span></div>
    <p id="plays">${esc(x.plays)}</p><p id="flown">${esc(x.flown)}</p>
    <p class="wind"><span id="wind">${esc(windText(x.line))}</span><span id="sig" class="${x.poor ? 'poor' : ''}">${esc(x.sig)}</span></p>
  </header>
  <div class="tally"><span>Round <b>${list.map(toPar).join(' / ')}</b></span><span>This hole <b>${list.map((b) => (b[i].picked ? '–' : L.holeScore(b[i]))).join(' / ')}</b></span><button data-a="menu">Round options</button></div>
  ${r.two ? ballPicker(r, i) : ''}
  ${h.done ? viewDone(r, i) : h.onGreen ? viewGreen(h) : `<section>
    <h2>${last ? 'At your next ball? Pick the club' : 'Pick a club to log your first shot'}${sug ? `<small>${esc(clubName(sug))} fits ${yd(x.like)}</small>` : ''}</h2>
    <div class="chips clubs">${S.bag.map((c) => `<button data-a="hit" data-v="${esc(c)}" class="${c === sug ? 'sug' : ''}">${esc(c)}</button>`).join('')}</div>
    ${last ? `<button class="alt" data-a="undo">Undo last shot (${esc(clubName(last.club).toLowerCase())})</button>` : ''}
    <p class="hint" id="zone">${esc(x.zoneText)}</p>
    ${last ? '' : '<p class="hint">Tapping a club saves where you’re standing. Tap one at each ball and the distances fill in.</p>'}
    ${h.shots.some(unfound) ? '<button class="alt" data-a="found">I’m at the one I didn’t like</button>' : ''}
    ${h.shots.some((s) => !s.mulligan && s.lie !== 'tee') ? '' : `${mark ? `<p>${esc(teeText(r, r.holes[i]))}</p>` : ''}<button class="alt" data-a="teemark">${mark ? 'Mark the tee spot again' : 'I’m level with the tee markers'}</button>`}
    <div class="pair"><button class="alt" data-a="green" ${last ? '' : 'disabled'}>Ball’s on the green</button><button class="alt" data-a="spots">Save a spot</button></div>
    ${last ? viewLast(last, h.shots.length) : ''}
    ${r.two ? `<button class="link" data-a="pickup">Pick up ball ${ballOf(r) + 1} on this hole</button>` : ''}
  </section>`}
  ${h.done || h.onGreen ? '' : `<section><h2>Trouble ahead</h2><dl id="hazards">${hazardRows(x)}</dl><p class="hint">Straight-line yards from the course map. It leaves out OB, and the club mentions OB left on 3, 13 and 18.</p></section>`}
  ${shotList(h, r, i, ballOf(r))}`;
}
const ballPicker = (r, i) => `<div class="chips two balls">${balls(r).map((b, k) => {
  const h = b[i], s = h.shots.at(-1);
  const state = h.picked ? 'picked up' : h.done ? `finished with ${L.holeScore(h)}` : h.onGreen ? 'on the green' : s ? `${h.shots.filter((x) => !x.mulligan).length} hit, last ${s.club}` : 'not hit yet';
  return `<button data-a="ball" data-v="${k}" aria-pressed="${k === ballOf(r)}">Ball ${k + 1}<small>${esc(state)}</small></button>`;
}).join('')}</div>`;
/** A ball we gave up on but haven't walked up to yet. */
const unfound = (s) => s.mulligan && s.start && !s.end && !s.manual;
const viewLast = (s, n) => `<div class="last"><h2>How was the ${esc(clubName(s.club).toLowerCase())}?<small>Shot ${n}</small></h2>
  ${chips('strike', STRIKES, s.strike, 'three')}${chips('dir', DIRS, s.dir, 'three')}
  <button class="alt" data-a="mulligan" aria-pressed="${!!s.mulligan}">${s.mulligan ? 'Count it after all' : `Didn’t like it, ${n === 1 && active().hole === firstHole(active()) ? 'breakfast ball' : 'hitting another'}`}</button>
  <div class="chips trouble">${[['ob', 'OB'], ['water', 'Water'], ['lost', 'Lost']].map(([k, t]) => `<button data-a="result" data-v="${k}" aria-pressed="${s.result === k || (k === 'ob' && s.result === 'obdrop')}">${t}</button>`).join('')}
  <button data-a="punch" aria-pressed="${!!s.punch}">Punch out</button><button data-a="partial" aria-pressed="${!!s.partial}">Part swing</button><button data-a="wrong">Wrong club</button></div>
  ${s.result === 'ob' || s.result === 'obdrop' ? chips('result', { ob: 'Replay it (+1)', obdrop: 'Drop near where it went out (+2)' }, s.result) : ''}
  <h3>Hit from</h3>${chips('lie', LIES, s.lie)}</div>`;

const viewGreen = (h) => `<section><h2>Putts</h2>${chips('putts', { 0: '0', 1: '1', 2: '2', 3: '3', 4: '4', 5: '5' }, h.putts, 'six')}
  <h2>First putt length</h2>${chips('first', PUTTS, h.firstPutt)}
  <button class="go" data-a="finish" ${h.putts == null ? 'disabled' : ''}>${h.putts == null ? 'How many putts?' : `Finish hole with ${L.holeScore(h)}`}</button>
  <button class="alt" data-a="offgreen">Back to shots</button>
  <button class="link" data-a="spots">Save the pin or middle of the green</button></section>`;

function viewDone(r, i) {
  const h = cur(), left = r.holes.some((x, j) => inRound(r, j) && !holeDone(r, j)), other = 1 - ballOf(r);
  const [act, text] = !holeDone(r, i) ? [`ball" data-v="${other}`, `Back to ball ${other + 1}`] : left ? ['next', 'Next hole'] : ['end', 'Finish the round'];
  return `<section><h2>${h.picked ? 'Picked up, so no score here' : `${L.holeScore(h)} on the par ${COURSE.par[i]} (${L.fmtToPar(L.holeScore(h) - COURSE.par[i])})`}</h2>
    <button class="go" data-a="${act}">${text}</button><button class="alt" data-a="reopen">Change this hole</button></section>`;
}
const shotLabel = (s) => {
  const y = L.shotYards(s);
  return [s.mulligan ? `didn’t like it${y ? `, ${yd(y)} yd` : ''}` : s.result !== 'ok' ? L.RESULTS[s.result].label : y ? `${yd(y)} yd` : unfound(s) ? '' : s.end || !s.start ? 'no distance' : 'waiting for next ball', STRIKES[s.strike], s.dir && s.dir !== 'straight' ? DIRS[s.dir].toLowerCase() : '', s.partial ? 'part swing' : '', s.punch ? 'punch out' : ''].filter(Boolean).join(', ');
};
const shotList = (h, r, i, k) => `<section class="list"><h2>${r.holes2 ? `Ball ${k + 1} on ${i + 1}` : `Shots on ${i + 1}`}</h2>${h.shots.map((s, n) =>
  `<button data-a="edit" data-v="${esc(r.id)}|${k}|${i}|${n}" class="${s.mulligan ? 'void' : ''}"><b>${esc(s.club)}</b><span>${esc(shotLabel(s))}</span><i>Edit</i></button>`).join('')}${h.shots.some((s) => s.added) ? '' : `<button data-a="missed" data-v="${esc(r.id)}|${k}|${i}" class="addshot">Add a tee shot I forgot</button>`}</section>`;

// ---------- clubs ----------
function viewClubs() {
  const shots = allShots(clubFilter);
  const rows = S.bag.map((c) => [c, L.clubStats(shots.filter((s) => s.club === c))]);
  const top = Math.max(100, ...rows.map(([, s]) => s.max || 0));
  const max = Math.ceil((top + 10) / 50) * 50;
  const best = rows.filter(([, s]) => s.stock).sort((a, b) => b[1].stock - a[1].stock)[0];
  return `<header class="hero flat"><h1>How far you hit it</h1><p>${best ? `Middle distance of your pure full swings. Each dot is one shot.` : 'Rate a few shots pure or okay and your distances show up here.'}</p></header>
  <section>${chips('filter', { all: 'All rounds', counts: 'Counting only', fun: 'Fun only', practice: 'Practice' }, clubFilter)}
  <div class="range">${rows.map(([c, s]) => `<button data-a="clubinfo" data-v="${esc(c)}"><b>${esc(c)}</b>
    <span class="track">${s.yards.map((y) => `<i style="left:${(y / max) * 100}%"></i>`).join('')}${s.stock ? `<em style="left:${(s.stock / max) * 100}%"></em>` : ''}</span>
    <strong>${yd(s.stock)}</strong></button>`).join('')}
    <div class="axis"><b></b><span>${[0, 0.5, 1].map((f) => `<i style="left:${f * 100}%">${Math.round(max * f)}</i>`).join('')}</span><strong>yards</strong></div></div>
  <p class="hint">Mishits, part swings, punch outs and shots with weak GPS are left out. Tap a club for the detail.</p></section>`;
}
function clubSheet(c) {
  const all = allShots(clubFilter).filter((s) => s.club === c), s = L.clubStats(all);
  const w = [['into', 'Into wind'], ['calm', 'Little wind'], ['down', 'Downwind']];
  return `<h2>${esc(clubName(c))}</h2>${s.stock ? `<p class="figure"><strong>${yd(s.stock)}</strong> yards</p>
    <p>${s.basis === 'pure' ? `Middle of ${s.n} pure swings` : `From ${s.n} pure or okay swing${s.n > 1 ? 's' : ''}. It switches to pure only once you have ${L.MIN_PURE}`}. Shortest ${yd(s.min)}, longest ${yd(s.max)}.</p>` : '<p>No measured good shots yet.</p>'}
    <h3>With the wind</h3><dl>${w.map(([k, t]) => `<div><dt>${t}</dt><dd>${s.wind[k].n ? `${yd(s.wind[k].yards)} yd (${s.wind[k].n})` : '–'}</dd></div>`).join('')}</dl>
    <h3>Strike</h3><dl>${Object.entries(STRIKES).map(([k, t]) => `<div><dt>${t}</dt><dd>${s.strike[k]}</dd></div>`).join('')}<div><dt>Punch outs, not counted above</dt><dd>${s.punches}</dd></div></dl>
    <h3>Direction</h3><dl>${Object.entries(DIRS).map(([k, t]) => `<div><dt>${t}</dt><dd>${s.dir[k]}</dd></div>`).join('')}</dl>
    <button class="alt" data-a="close">Close</button>`;
}

// ---------- rounds ----------
const when = (t) => new Date(t).toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
function viewRounds() {
  if (openRound) { const r = rounds.find((x) => x.id === openRound); if (r) return viewRound(r); }
  const past = rounds.filter((r) => r.id !== S.activeId);
  return `<header class="hero flat"><h1>Rounds</h1><p>${past.length ? `${past.length} saved on this phone` : 'Finished rounds land here.'}</p></header>
  <section class="list rounds">${past.map((r) => { const s = L.roundStats(r, COURSE.par), s2 = r.holes2 && L.roundStats({ holes: r.holes2 }, COURSE.par); return `<button data-a="round" data-v="${esc(r.id)}"><b>${s.holes ? s.score : '–'}</b><span>${esc(when(r.startedAt))}<br>${s.holes} holes, ${L.fmtToPar(s.toPar)}${s2?.holes ? ` · ball 2: ${s2.score} (${L.fmtToPar(s2.toPar)}) over ${s2.holes}` : ''} · ${esc(PURPOSES[r.purpose])}${r.pals.length ? ` · with ${esc(r.pals.join(', '))}` : ''}</span></button>`; }).join('')}</section>`;
}
function viewRound(r) {
  const s = L.roundStats(r, COURSE.par), w = balls(r).flat().flatMap((h) => h.shots).find((x) => x.wind)?.wind;
  const nine = (holes, k, a) => { const idx = [...Array(9)].map((_, n) => n + a).filter((j) => inRound(r, j)); return idx.length ? `<table><thead><tr><th>Hole</th>${idx.map((j) => `<th>${j + 1}</th>`).join('')}</tr></thead><tbody>
    <tr><th>Par</th>${idx.map((j) => `<td>${COURSE.par[j]}</td>`).join('')}</tr>
    <tr class="score"><th>Score</th>${idx.map((j) => { const h = holes[j]; if (!h.done) return '<td>–</td>'; const n = L.holeScore(h), d = h.picked ? 0 : n - COURSE.par[j]; return `<td><button data-a="goto" data-v="${esc(r.id)}|${k}|${j}" class="${d < 0 ? 'under' : d > 1 ? 'over' : ''}" aria-label="Hole ${j + 1}, ${h.picked ? 'picked up' : n}">${h.picked ? '–' : n}</button></td>`; }).join('')}</tr>
    <tr><th>Putts</th>${idx.map((j) => `<td>${holes[j].done && !holes[j].picked && holes[j].override == null ? holes[j].putts : '–'}</td>`).join('')}</tr></tbody></table>` : ''; };
  const pct = ([a, b]) => (b ? `${a} of ${b}` : '–');
  const card = (holes, k) => { const q = L.roundStats({ holes }, COURSE.par); return `${r.holes2 ? `<h2>Ball ${k + 1}<small>${q.holes ? `${q.score}, ${L.fmtToPar(q.toPar)} through ${q.holes}` : 'no holes finished'}</small></h2>` : ''}${nine(holes, k, 0)}${nine(holes, k, 9)}
    <dl class="facts">${[['Putts', q.puttHoles ? q.putts : '–'], ['Greens hit', pct(q.gir)], ['Fairways hit', pct(q.fir)], ['Out of bounds', q.ob], ['Penalty strokes', q.penalties], ['Mulligans', q.mulligans]].map(([n, v]) => `<div><dt>${n}</dt><dd>${v}</dd></div>`).join('')}</dl>
    ${q.mulligans ? '<p class="hint">Mulligans aren’t in the score.</p>' : ''}`; };
  return `<header class="hero flat"><button class="back" data-a="back">‹ Rounds</button><h1>${s.score} <small>${L.fmtToPar(s.toPar)} through ${s.holes}${r.holes2 ? ', ball 1' : ''}</small></h1>
    <p>${esc(when(r.startedAt))} · ${esc(r.tee)} tees · ${esc(PURPOSES[r.purpose])} · ${esc(GAMES[r.game])}${r.pals.length ? ` · with ${esc(r.pals.join(', '))}` : ''}${w ? ` · wind ${Math.round(w.speed)} km/h ${L.compass(w.dir)}` : ''}</p></header>
  <section>${balls(r).map(card).join('')}
    <button class="alt" data-a="resume" data-v="${esc(r.id)}">Reopen this round</button><button class="link bad" data-a="ask-delete" data-v="${esc(r.id)}">Delete round</button></section>`;
}

// ---------- setup ----------
function viewSetup() {
  return `<header class="hero flat"><h1>Setup</h1></header><section>
    <h2>In your bag</h2>${chips('bag', Object.fromEntries(CLUBS), S.bag)}
    <h2>What you think you hit them</h2><p>Rough yards for a good full swing. Used for landing zones until you’ve logged ${L.MIN_PURE} good ones with that club.</p>
    <div class="typed">${S.bag.map((c) => `<label>${esc(c)}<input id="typed-${esc(c)}" data-typed="${esc(c)}" type="number" inputmode="numeric" min="1" max="400" value="${S.typed[c] || ''}" placeholder="${TYPICAL[c]}"></label>`).join('')}</div>
    <h2>Course map</h2><p>All 18 greens are built in. If one looks off, stand mid-green and use Save a spot. You’ve saved ${S.spots.length} so far.</p>
    <h2>Backup</h2><p>Rounds live only on this phone. If the app’s data is cleared or you switch phones, a backup file is the only copy.${S.lastBackup ? ` Last backup ${esc(when(S.lastBackup))}.` : ''}</p>
    <button class="alt" data-a="backup">Save a backup file</button><label class="alt file">Restore from a backup<input type="file" id="restore" accept="application/json,.json"></label>
    <h2>App version ${VERSION}</h2><button class="alt" data-a="update">Check for an update</button>
    <p class="hint">Wind is the forecast for the area from <a href="https://open-meteo.com/">Open-Meteo</a>, not a reading at the tee. To get it, your rough location goes to them, and nothing else leaves the phone. Course map © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>, open under ODbL; hazards aren’t checked on the ground. Ground heights from Natural Resources Canada lidar (Open Government Licence – Canada). “Plays like” and landing zones are rules of thumb. Scorecard from GolfPass, December 2026.</p></section>`;
}

// ---------- sheets ----------
let editing = null;
function sheet(html) { const d = $('#sheet'); d.innerHTML = html; if (!d.open) d.showModal(); }
const closeSheet = () => { editing = null; $('#sheet').close(); };
function editSheet() {
  const s = editing.shot;
  return `<h2>Edit shot</h2><h3>Club</h3>${chips('e-club', Object.fromEntries([...new Set([...S.bag, s.club])].map((c) => [c, c])), s.club, 'clubs')}
    <h3>Strike</h3>${chips('e-strike', STRIKES, s.strike, 'three')}<h3>Direction</h3>${chips('e-dir', DIRS, s.dir, 'three')}
    <h3>Lie</h3>${chips('e-lie', LIES, s.lie)}<h3>What happened</h3>${chips('e-result', Object.fromEntries(Object.entries(L.RESULTS).map(([k, v]) => [k, v.label])), s.result)}
    <div class="chips"><button data-a="e-mulligan" aria-pressed="${!!s.mulligan}">Mulligan</button><button data-a="e-punch" aria-pressed="${!!s.punch}">Punch out</button><button data-a="e-partial" aria-pressed="${!!s.partial}">Part swing</button></div>
    <h3>Distance</h3><label class="num"><input id="manual" type="number" inputmode="numeric" min="1" max="450" value="${s.manual || ''}" placeholder="${yd(L.yardsBetween(s.start, s.end))}"> yards, if GPS got it wrong</label>
    <button class="go" data-a="close">Done</button><button class="link bad" data-a="e-delete">Delete shot</button>`;
}
function menuSheet() {
  const r = active(), h = cur();
  return `<h2>Round options</h2><h3>Tees</h3>${teePicker('r-tee', r.tee)}<h3>Kind of round</h3>${chips('r-purpose', PURPOSES, r.purpose)}<h3>Game</h3>${chips('r-game', GAMES, r.game)}
    <h3>Playing with</h3>${palPicker(r.pals, 'r-pal')}
    <h3>Balls</h3>${chips('r-balls', { 1: 'One ball', 2: 'Two balls' }, r.two ? '2' : '1')}
    <h3>Just enter a score for hole ${r.hole + 1}${r.two ? `, ball ${ballOf(r) + 1}` : ''}</h3>${chips('override', Object.fromEntries([...Array(10)].map((_, k) => [k + 1, k + 1])), h.override, 'six')}
    <button class="go" data-a="end">End round and save</button><button class="link bad" data-a="ask-delete" data-v="${esc(r.id)}">Throw this round away</button><button class="alt" data-a="close">Close</button>`;
}

// ---------- drawing ----------
const TABS = { play: 'Play', clubs: 'Clubs', rounds: 'Rounds', setup: 'Setup' };
function draw(top = false) {
  learnClubs();
  $('#view').innerHTML = { play: viewPlay, clubs: viewClubs, rounds: viewRounds, setup: viewSetup }[tab]();
  $('#tabs').innerHTML = Object.entries(TABS).map(([k, t]) => `<button data-a="tab" data-v="${k}" ${k === tab ? 'aria-current="page"' : ''}>${t}</button>`).join('');
  if (top) scrollTo(0, 0);
  if (tab === 'play' && active() && !document.hidden) startGPS(onFix); else stopGPS();
}
/** A new GPS fix updates the numbers only, so buttons never move under a thumb. */
function onFix() {
  if (tab !== 'play' || !active() || !$('#big')) return;
  const x = reading();
  $('#big').textContent = x.big; $('#small').textContent = x.small; $('#edges').textContent = x.edges; $('#flown').textContent = x.flown; $('#plays').textContent = x.plays; if ($('#zone')) $('#zone').textContent = x.zoneText; if ($('#hazards')) $('#hazards').innerHTML = hazardRows(x); $('#sig').textContent = x.sig; $('#sig').className = x.poor ? 'poor' : ''; $('#wind').textContent = windText(x.line);
  const h = cur();
  $('.art').outerHTML = h.done || h.onGreen ? holeArt(active(), active().hole) : caddy(active(), x);
}
async function refreshWind() {
  if (wind && Date.now() - wind.at < 20 * 6e4) return;
  try { wind = (await currentWind()) || wind; } catch (e) { console.warn('wind', e); if (wind && Date.now() - wind.at > 90 * 6e4) wind = null; }
  if ($('#wind')) onFix(); else if (tab === 'play') draw();
}
async function fillMissingWind() {
  for (const r of rounds) if (r.id !== S.activeId) try { if (await backfillWind(r)) await persist(r); } catch (e) { console.warn('wind backfill', e); return; }
}

// ---------- actions ----------
const toggle = (list, v) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
const saveHole = () => { persist(active()); draw(); };
function goHole(i) {
  const r = active();
  r.hole = i;
  r.ball = r.two && r.holes[i].done && !r.holes2[i].done ? 1 : 0;
  persist(r); draw(true);
}
/** One ball is finished with: on to the other ball if it's still out there, or to the next hole. */
function afterHole() {
  const r = active();
  if (!holeDone(r, r.hole)) { r.ball = 1 - ballOf(r); saveHole(); scrollTo(0, 0); }
  else if (r.holes.some((x, j) => inRound(r, j) && !holeDone(r, j))) A.next();
  else saveHole();
}
function lastShot(fn) { const s = cur()?.shots.at(-1); if (s) { fn(s); saveHole(); } }
/** Takes a shot out, as if it had never been logged, and offers to put it back. */
function removeShot(round, hole, shot) {
  const at = hole.shots.indexOf(shot), prev = hole.shots[at - 1], before = prev && { end: prev.end, mulligan: prev.mulligan, strike: prev.strike };
  if (prev && shot.gaveUp) { prev.mulligan = false; prev.strike = shot.gaveUp.strike; }
  // The ball before really finished where the next remaining shot was played, not at the one being removed.
  else if (prev?.end && prev.result === 'ok' && !prev.mulligan) prev.end = hole.shots[at + 1]?.start ?? shot.end;
  hole.shots.splice(at, 1);
  persist(round); draw();
  toast(`${clubName(shot.club)} removed`, false, () => { hole.shots.splice(at, 0, shot); if (prev) Object.assign(prev, before); persist(round); draw(); }, 'Put it back');
}
function logShot(v, pos) {
  const r = active(), h = cur(), prev = h.shots.at(-1), before = prev && structuredClone(prev);
  // Two balls from the same tee: the first is the one that was given up on.
  const again = prev && h.shots.filter((s) => !s.mulligan).length === 1 && !prev.mulligan && prev.result === 'ok' && !prev.end && pos && prev.start && L.yardsBetween(prev.start, pos) < 10;
  // With two balls in play it's the other one, if that hasn't been hit yet.
  if (again && r.two && !balls(r)[1 - ballOf(r)][r.hole].shots.length && !balls(r)[1 - ballOf(r)][r.hole].done) { r.ball = 1 - ballOf(r); return logShot(v, pos); }
  if (again) giveUp(prev);
  const replay = prev && (prev.mulligan || L.RESULTS[prev.result].replay);
  L.closeLastShot(h, pos);
  h.shots.push({ club: v, lie: replay ? prev.lie : prev ? null : 'tee', start: pos || (replay ? prev.start : null), end: null, at: Date.now(), strike: null, dir: null, result: 'ok', partial: false, punch: false, mulligan: false, manual: null, wind, ...(again && { gaveUp: { strike: before.strike } }) });
  const y = prev && !prev.mulligan && L.shotYards(prev), who = r.two ? `Ball ${ballOf(r) + 1}: ` : '';
  toast(who + (!pos ? `${clubName(v)} logged, but with no GPS position` : again ? 'Second ball. The first is saved as one you didn’t like' : y ? `${clubName(prev.club)} went ${yd(y)}. ${clubName(v)} logged` : `${clubName(v)} logged`), !pos,
    () => { h.shots.pop(); if (prev) Object.assign(prev, before); saveHole(); });
  refreshWind(); saveHole();
}
const giveUp = (s) => { s.mulligan = true; s.strike ??= 'mis'; s.end = null; };
/** Runs fn with a good position, waiting for one if the phone was just unlocked. Ignores taps until it's done. */
let busy = false;
async function withFix(fn) {
  if (busy) return;
  busy = true;
  const slow = setTimeout(() => toast('Getting your position…'), 300);
  const pos = await getFix();
  clearTimeout(slow); busy = false;
  if (active()) fn(pos);
}
function setResult(s, v) { s.result = v; if (v !== 'ok') s.end = null; }
function editShot(fn) { fn(editing.shot); persist(editing.round); sheet(editSheet()); draw(); }

const A = {
  tab(v) { tab = v; openRound = null; draw(true); },
  tee(v) { S.tee = v; persist('settings'); draw(); },
  'set-purpose'(v) { setup.purpose = v; draw(); }, 'set-game'(v) { setup.game = v; draw(); }, 'set-length'(v) { setup.length = v; draw(); },
  'set-balls'(v) { setup.two = v === '2'; draw(); },
  'set-pal'(v) { setup.pals = toggle(setup.pals, v); draw(); },
  start(v) {
    const r = { id: crypto.randomUUID(), v: 1, course: COURSE.id, tee: S.tee, startedAt: Date.now(), endedAt: null, ...setup, ball: 0, length: setup.length === '9' ? v : '18', first: v === 'back' ? 9 : 0, hole: 0, holes: newHoles(), ...(setup.two && { holes2: newHoles() }) };
    rounds.unshift(r); S.activeId = r.id; store.keep(); persist('settings');
    goHole(r.first); refreshWind();
  },
  ball(v) { if (busy) return; active().ball = Number(v); saveHole(); },
  pickup() { const r = active(), h = cur(); h.picked = h.done = true; toast(`Ball ${ballOf(r) + 1} picked up`, false, () => { h.picked = h.done = false; saveHole(); }); afterHole(); },
  'r-balls'(v) {
    const r = active();
    r.two = v === '2'; r.ball = 0;
    if (r.two) {
      r.holes2 ??= newHoles();
      // Holes already behind you were played with one ball.
      r.holes.forEach((h, j) => { const o = r.holes2[j]; if (h.done && !o.done && !L.holeStarted(o)) o.done = o.picked = true; });
    } else if (r.holes2 && !r.holes2.some((h) => h.shots.length || (h.done && !h.picked))) delete r.holes2;
    saveHole(); sheet(menuSheet());
  },
  hole(v) { if (busy) return; const r = active(); let i = r.hole; do i = (i + Number(v) + 18) % 18; while (!inRound(r, i)); goHole(i); },
  lie: (v) => lastShot((s) => { s.lie = s.lie === v ? null : v; }),
  hit: (v) => withFix((pos) => {
    const prev = cur().shots.at(-1);
    // Another club from the same spot, before saying how the last one went, means a change of mind rather than a shot.
    const swap = prev && prev.club !== v && !prev.mulligan && prev.result === 'ok' && !prev.end && !prev.strike && !prev.dir && pos && prev.start && L.yardsBetween(prev.start, pos) < 10;
    if (!swap) return logShot(v, pos);
    const was = prev.club; prev.club = v; prev.at = Date.now(); saveHole();
    toast(`Switched to ${clubName(v).toLowerCase()}`, false, () => { prev.club = was; logShot(v, pos); }, 'No, it’s a new shot');
  }),
  teemark: () => withFix((pos) => {
    if (!pos) return toast('No GPS position yet. Try again in a moment.', true);
    const r = active(), i = r.hole, h = r.holes[i], spot = L.teeSpot(MAP[i], pos);
    if (!spot) return toast(`You don’t look to be near the tee on hole ${i + 1}. Nothing saved.`, true);
    const oldMark = h.teeMark, oldLog = S.teeLog;
    h.teeMark = spot;
    // One entry per round, so marking twice corrects the first instead of counting double.
    S.teeLog = [...oldLog.filter((x) => !(x.round === r.id && x.hole === i + 1)), { hole: i + 1, tee: r.tee, round: r.id, along: spot.along, lat: spot.lat, lng: spot.lng, acc: pos.acc, at: Date.now() }];
    persist('settings'); saveHole();
    toast('Tee spot saved', false, () => { h.teeMark = oldMark; S.teeLog = oldLog; persist('settings'); saveHole(); });
  }),
  found: () => withFix((pos) => {
    if (!pos) return toast('No GPS position yet. Try again in a moment.', true);
    const s = cur().shots.find(unfound); s.end = pos;
    toast(`That ${clubName(s.club).toLowerCase()} went ${yd(L.yardsBetween(s.start, pos))} yards`, false, () => { s.end = null; saveHole(); }); saveHole();
  }),
  undo() { const s = cur().shots.at(-1); if (s && !busy) removeShot(active(), cur(), s); },
  wrong() { const r = active(); A.edit(`${r.id}|${ballOf(r)}|${r.hole}|${cur().shots.length - 1}`); },
  green: () => withFix((pos) => {
    const h = cur(), prev = h.shots.at(-1); L.closeLastShot(h, pos); h.onGreen = true;
    const y = prev && !prev.mulligan && L.shotYards(prev); toast(y ? `${clubName(prev.club)} went ${yd(y)} yards` : pos ? 'On the green' : 'On the green, but with no GPS position', !pos);
    saveHole(); scrollTo(0, 0);
  }),
  spots() { sheet(`<h2>Save where I’m standing</h2><p>Stand at it, then tap what it is. These build the map of hole ${active().hole + 1} for club advice later.</p>${chips('spot', SPOTS, null)}<button class="alt" data-a="close">Close</button>`); },
  spot(v) {
    closeSheet();
    withFix((pos) => {
      if (!pos) return toast('No GPS position yet. Try again in a moment.', true);
      const n = active().hole + 1, h = active().holes[n - 1], oldPin = h.pin, oldGreen = S.greens[n];
      const spot = { ...pos, kind: v, hole: n, at: Date.now() };
      S.spots.push(spot);
      if (v === 'pin') h.pin = pos;
      if (v === 'middle') S.greens[n] = { ...pos, from: 'me' };
      persist('settings'); saveHole();
      toast(`${SPOTS[v]} saved`, false, () => { S.spots = S.spots.filter((x) => x !== spot); h.pin = oldPin; if (v === 'middle') { if (oldGreen) S.greens[n] = oldGreen; else delete S.greens[n]; } persist('settings'); saveHole(); });
    });
  },
  offgreen() { cur().onGreen = false; saveHole(); },
  putts(v) { cur().putts = Number(v); saveHole(); }, first(v) { const h = cur(); h.firstPutt = h.firstPutt === v ? null : v; saveHole(); },
  finish() { cur().done = true; afterHole(); },
  next() { const r = active(); let i = r.hole; do i = (i + 1) % 18; while (!inRound(r, i) || holeDone(r, i)); goHole(i); },
  reopen() { const h = cur(); h.done = h.picked = false; h.override = null; saveHole(); },
  strike: (v) => lastShot((s) => { s.strike = s.strike === v ? null : v; }), dir: (v) => lastShot((s) => { s.dir = s.dir === v ? null : v; }),
  result: (v) => lastShot((s) => { setResult(s, s.result === v || (v === 'ob' && s.result === 'obdrop') ? 'ok' : v); }),
  mulligan: () => lastShot((s) => { if (s.mulligan) s.mulligan = false; else giveUp(s); }), punch: () => lastShot((s) => { s.punch = !s.punch; }), partial: () => lastShot((s) => { s.partial = !s.partial; }),
  menu() { sheet(menuSheet()); }, close() { closeSheet(); draw(); },
  'r-tee'(v) { const r = active(); r.tee = v; S.teeLog = S.teeLog.map((x) => (x.round === r.id && x.hole === r.hole + 1 ? { ...x, tee: v } : x)); persist('settings'); saveHole(); sheet(menuSheet()); },
  'r-purpose'(v) { active().purpose = v; saveHole(); sheet(menuSheet()); }, 'r-game'(v) { active().game = v; saveHole(); sheet(menuSheet()); },
  'r-pal'(v) { const r = active(); r.pals = toggle(r.pals, v); saveHole(); sheet(menuSheet()); },
  override(v) { const h = cur(); h.picked = false; h.override = Number(v); h.done = true; closeSheet(); saveHole(); },
  end() { const r = active(); r.endedAt = Date.now(); persist(r); S.activeId = null; persist('settings'); closeSheet(); tab = 'rounds'; openRound = r.id; draw(true); fillMissingWind(); },
  resume(v) { S.activeId = v; persist('settings'); tab = 'play'; goHole(active().hole); },
  round(v) { openRound = v; draw(true); }, back() { openRound = null; draw(true); },
  goto(v) { const [id, k, i] = v.split('|'); const r = rounds.find((x) => x.id === id), h = balls(r)[k][i]; sheet(`<h2>Hole ${Number(i) + 1}: ${h.picked ? 'picked up' : L.holeScore(h)}</h2>${shotList(h, r, Number(i), Number(k)) }${h.shots.length || h.picked ? '' : '<p>Only the score was entered.</p>'}${h.override == null && !h.picked ? `<p>${h.putts ?? 0} putts${h.firstPutt ? `, first from ${PUTTS[h.firstPutt].toLowerCase()}` : ''}</p>` : ''}<button class="alt" data-a="close">Close</button>`); },
  'ask-delete'(v) { sheet(`<h2>Delete this round?</h2><p>Its shots also drop out of your club distances. This can’t be undone.</p><button class="go" data-a="delete" data-v="${esc(v)}">Delete round</button><button class="alt" data-a="close">Keep it</button>`); },
  async delete(v) { try { await store.deleteRound(v); } catch { return toast('Couldn’t delete it. Try again.', true); } rounds = rounds.filter((r) => r.id !== v); if (S.activeId === v) { S.activeId = null; persist('settings'); } openRound = null; closeSheet(); draw(true); },
  edit(v) { const [id, k, i, n] = v.split('|'), round = rounds.find((r) => r.id === id), hole = balls(round)[k][i]; editing = { round, hole, shot: hole.shots[n] }; sheet(editSheet()); },
  missed(v) {
    const [id, k, i] = v.split('|'), r = rounds.find((x) => x.id === id), marked = r.holes[i].teeMark, h = balls(r)[k][i], next = h.shots[0], done = h.done, scored = h.override != null;
    sheet(`<h2>Tee shot you forgot on ${Number(i) + 1}</h2><p>${marked ? 'It starts from the tee spot you marked' : 'You didn’t mark this tee, so it starts from the usual spot and stays out of your club distances'}${next ? ', and ends where you logged your next shot' : done ? ', but there’s no next shot to measure it to' : ', and ends where you log your next shot'}. ${scored ? 'The score you typed in stays the same.' : 'It adds one to the score.'}</p><h3>Which club?</h3>
      ${chips('add-missed', Object.fromEntries(S.bag.map((c) => [`${v}|${c}`, c])), null, 'clubs')}<button class="alt" data-a="close">Cancel</button>`);
  },
  'add-missed'(v) {
    const [id, k, i, c] = v.split('|'), r = rounds.find((x) => x.id === id), hole = balls(r)[k][i], next = hole.shots[0], mark = r.holes[i].teeMark;
    const tee = mark ?? usualTee(r, Number(i)), log = S.teeLog.find((x) => x.round === r.id && x.hole === Number(i) + 1);
    // Without a mark the accuracy is set too poor for the distance to count.
    const shot = { club: c, lie: 'tee', start: { lat: tee.lat, lng: tee.lng, acc: mark ? log?.acc ?? 5 : 30 }, end: next?.start ?? null, at: (next?.at ?? Date.now()) - 12e4, strike: null, dir: null, result: 'ok', partial: false, punch: false, mulligan: false, manual: null, wind: next?.wind ?? null, added: true };
    // The next shot was only down as a tee shot because it was the first one logged.
    const lie = next?.lie;
    if (lie === 'tee') next.lie = null;
    hole.shots.unshift(shot); persist(r); draw();
    A.edit(`${id}|${k}|${i}|0`);
    const y = L.shotYards(shot);
    toast(`${clubName(c)} added${y ? `, ${yd(y)} yards` : ''}`, false, () => { hole.shots.splice(hole.shots.indexOf(shot), 1); if (next) next.lie = lie; persist(r); closeSheet(); draw(); });
  },
  'e-club': (v) => editShot((s) => { s.club = v; }), 'e-strike': (v) => editShot((s) => { s.strike = s.strike === v ? null : v; }), 'e-dir': (v) => editShot((s) => { s.dir = s.dir === v ? null : v; }),
  'e-lie': (v) => editShot((s) => { s.lie = s.lie === v ? null : v; }), 'e-result': (v) => editShot((s) => setResult(s, v)), 'e-mulligan': () => editShot((s) => { s.mulligan = !s.mulligan; }), 'e-punch': () => editShot((s) => { s.punch = !s.punch; }), 'e-partial': () => editShot((s) => { s.partial = !s.partial; }),
  'e-delete'() {
    const { hole, shot, round } = editing;
    closeSheet(); removeShot(round, hole, shot);
  },
  filter(v) { clubFilter = v; draw(); }, clubinfo(v) { sheet(clubSheet(v)); },
  bag(v) { S.bag = CLUBS.map((c) => c[0]).filter((c) => toggle(S.bag, v).includes(c)); persist('settings'); draw(); },
  async update() {
    toast('Checking…');
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      await reg.update();
      if (!reg.installing && !reg.waiting) toast(`You have the newest version, ${VERSION}`);
      else toast('Downloading an update. Keep the app open.');
    } catch (e) { console.warn(e); toast('Couldn’t check. Try again with better signal.', true); }
  },
  async backup() {
    const name = `golf-backup-${new Date().toLocaleDateString('en-CA')}.json`;
    const file = new File([JSON.stringify({ app: 'golf', v: 1, settings: S, rounds })], name, { type: 'application/json' });
    try {
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file] });
      else { const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 6e4); }
      S.lastBackup = Date.now(); persist('settings'); draw();
    } catch (e) { if (e.name !== 'AbortError') toast('The backup didn’t save. Try again.', true); }
  },
};

document.addEventListener('click', (e) => { const b = e.target.closest('[data-a]'); if (b && !b.disabled) A[b.dataset.a](b.dataset.v); });
document.addEventListener('submit', (e) => {
  e.preventDefault();
  const name = new FormData(e.target).get('name').trim(); if (!name) return;
  if (!S.pals.includes(name)) { S.pals.push(name); persist('settings'); }
  const act = e.target.dataset.act, sel = act === 'r-pal' ? active().pals : setup.pals;
  if (sel.includes(name)) draw(); else A[act](name);
});
document.addEventListener('change', async (e) => {
  if (e.target.dataset.typed) { const n = Math.round(Number(e.target.value)); if (n > 0 && n <= 400) S.typed[e.target.dataset.typed] = n; else delete S.typed[e.target.dataset.typed]; persist('settings'); learnClubs(); }
  if (e.target.id === 'manual') { const n = Math.round(Number(e.target.value)); editing.shot.manual = n > 0 && n <= 450 ? n : null; persist(editing.round); draw(); }
  if (e.target.id === 'restore' && e.target.files[0]) {
    try {
      const b = JSON.parse(await e.target.files[0].text());
      if (b.app !== 'golf' || !Array.isArray(b.rounds) || !b.rounds.every((r) => r.id && r.holes?.length === 18 && (!r.holes2 || r.holes2.length === 18))) throw new Error('not a golf backup');
      await store.restore(b.rounds, b.settings && { ...S, ...b.settings, activeId: S.activeId });
      await boot(); toast(`Restored ${b.rounds.length} rounds`);
    } catch (err) { console.warn(err); toast('That isn’t a backup from this app. Nothing was changed.', true); }
  }
});
$('#sheet').addEventListener('close', () => { editing = null; });
document.addEventListener('visibilitychange', () => { if (document.hidden) stopGPS(); else { draw(); refreshWind(); } });
addEventListener('online', () => { refreshWind(); fillMissingWind(); });

async function boot() {
  const d = await store.load();
  rounds = d.rounds; if (d.settings) S = { ...S, ...d.settings };
  if (!active()) S.activeId = null;
  // Connor's 5 irons on 28 December 2026, up to 2:41 PM Pacific, were all punch outs but logged before the button existed.
  const fixed = L.markPunches(rounds, '5i', Date.parse('2026-12-28T00:00-07:00'), Date.parse('2026-12-28T14:41:04-07:00'));
  for (const { round } of fixed) await persist(round);
  const n = fixed.reduce((k, f) => k + f.n, 0);
  if (n) setTimeout(() => toast(`${n} five iron${n > 1 ? 's' : ''} from today marked as punch outs`), 600);
  draw();
}
boot().then(() => { refreshWind(); fillMissingWind(); }).catch((e) => { console.error(e); $('#view').innerHTML = '<p class="boot">Couldn’t open your saved rounds. If this is a private browsing window, open the app in a normal one.</p>'; });

// A new version is fetched in the background. It loads on a tap, or by itself the next time the phone comes back to the app.
if ('serviceWorker' in navigator) {
  const sw = navigator.serviceWorker;
  let fresh = false;
  const had = !!sw.controller; // the very first install isn't an update
  sw.addEventListener('controllerchange', () => { if (!had) return; fresh = true; toast('An update is ready', false, () => location.reload(), 'Load it'); });
  sw.register('sw.js').then((reg) => {
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) return;
      if (fresh && !busy && !$('#sheet').open) location.reload();
      else if (navigator.onLine) reg.update().catch(() => {});
    });
  }).catch((e) => console.warn('offline copy', e));
}
