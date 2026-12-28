import { PREVIEW } from './config.js';
import { COURSE } from './course.js';
import * as store from './store.js';
import * as L from './logic.js';
import { gps, startGPS, stopGPS, mark, getFix, currentWind, backfillWind, findGreens } from './device.js';

const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const yd = (n) => (n == null ? '–' : Math.round(n));

const CLUBS = [
  ['D', 'Driver'], ['3W', '3 wood'], ['5W', '5 wood'], ['7W', '7 wood'], ['3H', '3 hybrid'], ['4H', '4 hybrid'], ['5H', '5 hybrid'],
  ['3i', '3 iron'], ['4i', '4 iron'], ['5i', '5 iron'], ['6i', '6 iron'], ['7i', '7 iron'], ['8i', '8 iron'], ['9i', '9 iron'],
  ['PW', 'Pitching wedge'], ['GW', 'Gap wedge'], ['SW', 'Sand wedge'], ['LW', 'Lob wedge'],
];
const clubName = (id) => CLUBS.find((c) => c[0] === id)?.[1] ?? id;
const LIES = { tee: 'Tee', fairway: 'Fairway', rough: 'Rough', sand: 'Sand', trees: 'Trees' };
const STRIKES = { pure: 'Pure', ok: 'Okay', mis: 'Mishit' };
const DIRS = { left: 'Left', straight: 'Straight', right: 'Right' };
const PURPOSES = { fun: 'For fun', counts: 'Counts', practice: 'Practice' };
const GAMES = { stroke: 'Stroke play', match: 'Match play', skins: 'Skins', stableford: 'Stableford', scramble: 'Scramble', wolf: 'Wolf', other: 'Something else' };
const LENGTHS = { 18: '18 holes', front: 'Front 9', back: 'Back 9' };
const SPOTS = { pin: 'Pin today', middle: 'Middle of green', front: 'Front of green', back: 'Back of green', water: 'Water', bunker: 'Bunker', ob: 'OB line', trees: 'Trees', layup: 'Good layup spot' };
const PUTTS = { tap: 'Under 3 ft', short: '3–10 ft', mid: '10–25 ft', long: '25 ft+' };

let S = { tee: 'White', bag: ['D', '3W', '5W', '4H', '5i', '6i', '7i', '8i', '9i', 'PW', 'GW', 'SW', 'LW'], pals: [], greens: {}, spots: [], activeId: null, lastBackup: null };
let rounds = [];
let tab = 'play';
let openRound = null;
let clubFilter = 'all';
let wind = null;
let setup = { purpose: 'fun', game: 'stroke', length: '18', pals: [] };

const active = () => rounds.find((r) => r.id === S.activeId);
const tees = (r) => COURSE.tees[r?.tee ?? S.tee];
const cur = () => { const r = active(); return r && r.holes[r.hole]; };
const inRound = (r, i) => r.length === '18' || (r.length === 'front' ? i < 9 : i > 8);

async function persist(what) {
  try { await (what === 'settings' ? store.saveSettings(S) : store.saveRound(what)); }
  catch (e) { console.error(e); toast('That didn’t save. Your phone may be out of storage.', true); }
}
let toastTimer;
function toast(msg, bad = false, undo = null) {
  const t = $('#toast');
  t.className = bad ? 'show bad' : 'show';
  t.textContent = msg;
  if (undo) {
    const b = document.createElement('button');
    b.textContent = 'Undo';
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
  rounds.filter((r) => filter === 'all' || r.purpose === filter).flatMap((r) => r.holes.flatMap((h, i) => h.shots.map((s) => ({ ...s, round: r, hole: i + 1 }))));
const stocks = () => {
  const by = Object.groupBy ? Object.groupBy(allShots(), (s) => s.club) : allShots().reduce((o, s) => ((o[s.club] ??= []).push(s), o), {});
  return Object.fromEntries(S.bag.map((c) => [c, L.clubStats(by[c] || []).stock]));
};

function windText(line) {
  if (!wind) return navigator.onLine ? 'Checking wind…' : 'No signal, wind fills in later';
  const base = `${Math.round(wind.speed)} km/h ${L.compass(wind.dir)}${wind.gust ? `, gusts ${Math.round(wind.gust)}` : ''}`;
  if (line == null || wind.speed < 5) return base;
  const { head, cross } = L.windOnLine(wind, line);
  const along = Math.abs(head) > 4 ? `${Math.round(Math.abs(head))} ${head > 0 ? 'into' : 'helping'}` : '';
  const side = Math.abs(cross) > 4 ? `${Math.round(Math.abs(cross))} ${cross > 0 ? 'left to right' : 'right to left'}` : '';
  return `${base} · ${[along, side].filter(Boolean).join(', ') || 'little effect'}`;
}

/** The hole drawn tee (left) to green (right), with this hole's balls placed by GPS. A sketch, not a course map. */
function holeArt(round, i) {
  const h = round.holes[i];
  const len = tees(round)[i];
  const W = 390, H = 150, x0 = 34, x1 = 336, mid = 92;
  const tee = h.shots.find((s) => s.start)?.start;
  const last = [...h.shots].reverse().find((s) => s.end)?.end;
  const target = S.greens[i + 1] || last || gps.pos;
  const line = tee && target ? L.bearing(tee, target) : 0;
  const k = (x1 - x0) / len;
  const at = (p) => {
    const d = L.yardsBetween(tee, p), a = ((L.bearing(tee, p) - line) * Math.PI) / 180;
    return [Math.min(W - 10, Math.max(8, x0 + d * Math.cos(a) * k)), Math.min(H - 10, Math.max(24, mid + d * Math.sin(a) * k))];
  };
  let shots = '';
  if (tee) for (const s of h.shots) {
    if (!s.start) continue;
    const [ax, ay] = at(s.start);
    if (s.end) {
      const [bx, by] = at(s.end);
      shots += `<path d="M${ax} ${ay}Q${(ax + bx) / 2} ${Math.min(ay, by) - 34} ${bx} ${by}" class="fly"/>`;
      shots += `<circle cx="${bx}" cy="${by}" r="4.5" class="ball"/>`;
    }
    shots += `<circle cx="${ax}" cy="${ay}" r="4.5" class="ball"/>`;
  }
  const me = PREVIEW ? gps.sim : gps.pos;
  if (tee && me) { const [x, y] = at(me); shots += `<circle cx="${x}" cy="${y}" r="10" class="halo"/><circle cx="${x}" cy="${y}" r="5" class="me"/>`; }
  return `<svg viewBox="0 0 ${W} ${H}" class="art" role="img" aria-label="Sketch of the hole with your shots">
    <path class="fw" d="M58 ${mid + 14}C120 ${mid + 30} 210 ${mid + 34} 330 ${mid + 22}C352 ${mid + 6} 350 ${mid - 16} 326 ${mid - 22}C220 ${mid - 30} 130 ${mid - 28} 58 ${mid - 12}C46 ${mid - 6} 46 ${mid + 8} 58 ${mid + 14}Z"/>
    <rect class="box" x="20" y="${mid - 9}" width="26" height="18" rx="4"/>
    <path class="sand" d="M288 ${mid - 32}c12-9 28-5 30 3s-10 10-18 9-19-5-12-12zM298 ${mid + 36}c9-7 25-6 27 2s-11 10-19 8-15-5-8-10z"/>
    <ellipse class="grn" cx="${x1}" cy="${mid}" rx="33" ry="24"/>
    <ellipse class="cup" cx="${x1}" cy="${mid + 2}" rx="4" ry="2"/><path class="pin" d="M${x1} ${mid + 2}V${mid - 48}"/><path class="flag" d="M${x1} ${mid - 48}l25 8-25 9z"/>
    ${shots}</svg>`;
}

// ---------- play ----------
function viewStart() {
  return `<header class="hero"><h1>${esc(COURSE.name)}</h1>
    ${holeArt({ holes: [{ shots: [] }], tee: S.tee }, 0)}
    <p class="wind">${esc(windText())}</p></header>
  <section><h2>Tees</h2>${chips('tee', Object.fromEntries(Object.keys(COURSE.tees).map((t) => [t, `${t} ${COURSE.tees[t].reduce((a, b) => a + b).toLocaleString('en-CA')}`])), S.tee)}
    <h2>What kind of round?</h2>${chips('set-purpose', PURPOSES, setup.purpose)}
    <h2>How many holes?</h2>${chips('set-length', LENGTHS, setup.length)}
    <h2>Playing with</h2>${palPicker(setup.pals, 'set-pal')}
    <h2>Game</h2>${chips('set-game', GAMES, setup.game)}
    <p class="hint">The game is saved as a label for now. Scoring it comes later.</p>
    <button class="go" data-a="start">Tee off</button></section>`;
}
const palPicker = (sel, act) => `${S.pals.length ? chips(act, Object.fromEntries(S.pals.map((p) => [p, p])), sel) : ''}
  <form class="add" data-f="pal" data-act="${act}"><input id="pal-name" name="name" maxlength="24" autocomplete="off" placeholder="${S.pals.length ? 'Someone else' : 'Leave empty if solo'}" aria-label="Name"><button>Add</button></form>`;

function reading() {
  const r = active(), h = cur();
  const me = mark() || (gps.pos && Date.now() - gps.pos.at < 15000 ? gps.pos : null);
  const green = h.pin || S.greens[r.hole + 1];
  const last = h.shots.at(-1);
  const flown = me && last?.start && !last.end && last.result === 'ok' && !last.mulligan ? L.yardsBetween(last.start, me) : null;
  const toGreen = me && green ? L.yardsBetween(me, green) : null;
  // Standing at home looking at the app shouldn't read as a 6,000 yard approach.
  const near = toGreen != null && toGreen < 1200;
  const line = near ? L.bearing(me, green) : null;
  let big, small;
  if (near && (!flown || flown < 15)) [big, small] = [yd(toGreen), green.from === 'ball' ? 'yards to the green, roughly' : 'yards to the middle of the green'];
  else if (flown != null) [big, small] = [yd(flown), `yards from your last shot${near ? ` · ${yd(toGreen)} to the green` : ''}`];
  else [big, small] = [tees(r)[r.hole], 'yards on the card'];
  const sig = gps.state === 'denied' ? 'Location is off for this app' : gps.state === 'none' ? 'This phone has no GPS' : PREVIEW ? 'Simulated GPS' : me ? `GPS within ${Math.round(me.acc * L.M_TO_YD)} yd` : 'Finding you…';
  return { big, small, line, sig, toGreen: near ? toGreen : null, poor: !PREVIEW && (!me || me.acc > L.MAX_ACC_M) };
}

function viewPlay() {
  const r = active();
  if (!r) return viewStart();
  const i = r.hole, h = r.holes[i], par = COURSE.par[i], x = reading();
  const st = L.roundStats(r, COURSE.par);
  const last = h.shots.at(-1);
  const sug = x.toGreen && x.toGreen > 30 ? L.suggestClub(stocks(), x.toGreen) : null;
  return `<header class="hero">
    <div class="holebar"><button data-a="hole" data-v="-1" aria-label="Previous hole">‹</button>
      <h1>Hole ${i + 1}<small>Par ${par} · ${tees(r)[i]} yd · index ${COURSE.si[i]}</small></h1>
      <button data-a="hole" data-v="1" aria-label="Next hole">›</button></div>
    ${holeArt(r, i)}
    <div class="read"><strong id="big">${x.big}</strong><span id="small">${esc(x.small)}</span></div>
    <p class="wind"><span id="wind">${esc(windText(x.line))}</span><span id="sig" class="${x.poor ? 'poor' : ''}">${esc(x.sig)}</span></p>
  </header>
  <div class="tally"><span>Round <b>${st.holes ? L.fmtToPar(st.toPar) : 'E'}</b></span><span>This hole <b>${L.holeScore(h)}</b></span><button data-a="menu">Round options</button></div>
  ${PREVIEW ? `<p class="sim">Preview with made-up GPS and rounds. <button data-a="sim-walk">Walk to my ball</button></p>` : ''}
  ${h.done ? viewDone(r, i) : h.onGreen ? viewGreen(h) : `<section>
    <h2>${last ? 'At your next ball? Pick the club' : 'Pick a club to log your first shot'}${sug ? `<small>${esc(clubName(sug))} fits ${yd(x.toGreen)}</small>` : ''}</h2>
    <div class="chips clubs">${S.bag.map((c) => `<button data-a="hit" data-v="${esc(c)}" class="${c === sug ? 'sug' : ''}">${esc(c)}</button>`).join('')}</div>
    ${last ? '' : '<p class="hint">Tapping a club saves where you’re standing. Tap one at each ball and the distances fill in.</p>'}
    ${h.shots.some(unfound) ? '<button class="alt" data-a="found">I’m at the one I didn’t like</button>' : ''}
    <div class="pair"><button class="alt" data-a="green" ${last ? '' : 'disabled'}>Ball’s on the green</button><button class="alt" data-a="spots">Save a spot</button></div>
    ${last ? viewLast(last, h.shots.length) : ''}
  </section>`}
  ${shotList(h, r, i)}`;
}
/** A ball we gave up on but haven't walked up to yet. */
const unfound = (s) => s.mulligan && s.start && !s.end && !s.manual;
const viewLast = (s, n) => `<div class="last"><h2>How was the ${esc(clubName(s.club).toLowerCase())}?<small>Shot ${n}</small></h2>
  ${chips('strike', STRIKES, s.strike, 'three')}${chips('dir', DIRS, s.dir, 'three')}
  <button class="alt" data-a="mulligan" aria-pressed="${!!s.mulligan}">${s.mulligan ? 'Count it after all' : `Didn’t like it, ${n === 1 && active().hole === (active().length === 'back' ? 9 : 0) ? 'breakfast ball' : 'hitting another'}`}</button>
  <div class="chips trouble">${[['ob', 'OB'], ['water', 'Water'], ['lost', 'Lost']].map(([k, t]) => `<button data-a="result" data-v="${k}" aria-pressed="${s.result === k || (k === 'ob' && s.result === 'obdrop')}">${t}</button>`).join('')}
  <button data-a="partial" aria-pressed="${!!s.partial}">Part swing</button><button data-a="wrong">Wrong club</button></div>
  ${s.result === 'ob' || s.result === 'obdrop' ? chips('result', { ob: 'Replay it (+1)', obdrop: 'Drop near where it went out (+2)' }, s.result) : ''}
  <h3>Hit from</h3>${chips('lie', LIES, s.lie)}</div>`;

const viewGreen = (h) => `<section><h2>Putts</h2>${chips('putts', { 0: '0', 1: '1', 2: '2', 3: '3', 4: '4', 5: '5' }, h.putts, 'six')}
  <h2>First putt length</h2>${chips('first', PUTTS, h.firstPutt)}
  <button class="go" data-a="finish" ${h.putts == null ? 'disabled' : ''}>${h.putts == null ? 'How many putts?' : `Finish hole with ${L.holeScore(h)}`}</button>
  <button class="alt" data-a="offgreen">Back to shots</button>
  <button class="link" data-a="spots">Save the pin or middle of the green</button></section>`;

function viewDone(r, i) {
  const h = r.holes[i], left = r.holes.some((x, j) => inRound(r, j) && !x.done);
  return `<section><h2>${L.holeScore(h)} on the par ${COURSE.par[i]} (${L.fmtToPar(L.holeScore(h) - COURSE.par[i])})</h2>
    <button class="go" data-a="${left ? 'next' : 'end'}">${left ? 'Next hole' : 'Finish the round'}</button><button class="alt" data-a="reopen">Change this hole</button></section>`;
}
const shotLabel = (s) => {
  const y = L.shotYards(s);
  return [s.mulligan ? `didn’t like it${y ? `, ${yd(y)} yd` : ''}` : s.result !== 'ok' ? L.RESULTS[s.result].label : y ? `${yd(y)} yd` : unfound(s) ? '' : s.end || !s.start ? 'no distance' : 'waiting for next ball', STRIKES[s.strike], s.dir && s.dir !== 'straight' ? DIRS[s.dir].toLowerCase() : '', s.partial ? 'part swing' : ''].filter(Boolean).join(', ');
};
const shotList = (h, r, i) => (h.shots.length ? `<section class="list"><h2>Shots on ${i + 1}</h2>${h.shots.map((s, n) =>
  `<button data-a="edit" data-v="${esc(r.id)}|${i}|${n}" class="${s.mulligan ? 'void' : ''}"><b>${esc(s.club)}</b><span>${esc(shotLabel(s))}</span><i>Edit</i></button>`).join('')}</section>` : '');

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
  <p class="hint">Mishits, part swings and shots with weak GPS are left out. Tap a club for the detail.</p></section>`;
}
function clubSheet(c) {
  const all = allShots(clubFilter).filter((s) => s.club === c), s = L.clubStats(all);
  const w = [['into', 'Into wind'], ['calm', 'Little wind'], ['down', 'Downwind']];
  return `<h2>${esc(clubName(c))}</h2>${s.stock ? `<p class="figure"><strong>${yd(s.stock)}</strong> yards</p>
    <p>${s.basis === 'pure' ? `Middle of ${s.n} pure swings` : `From ${s.n} pure or okay swing${s.n > 1 ? 's' : ''}. It switches to pure only once you have ${L.MIN_PURE}`}. Shortest ${yd(s.min)}, longest ${yd(s.max)}.</p>` : '<p>No measured good shots yet.</p>'}
    <h3>With the wind</h3><dl>${w.map(([k, t]) => `<div><dt>${t}</dt><dd>${s.wind[k].n ? `${yd(s.wind[k].yards)} yd (${s.wind[k].n})` : '–'}</dd></div>`).join('')}</dl>
    <h3>Strike</h3><dl>${Object.entries(STRIKES).map(([k, t]) => `<div><dt>${t}</dt><dd>${s.strike[k]}</dd></div>`).join('')}</dl>
    <h3>Direction</h3><dl>${Object.entries(DIRS).map(([k, t]) => `<div><dt>${t}</dt><dd>${s.dir[k]}</dd></div>`).join('')}</dl>
    <button class="alt" data-a="close">Close</button>`;
}

// ---------- rounds ----------
const when = (t) => new Date(t).toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
function viewRounds() {
  if (openRound) { const r = rounds.find((x) => x.id === openRound); if (r) return viewRound(r); }
  const past = rounds.filter((r) => r.id !== S.activeId);
  return `<header class="hero flat"><h1>Rounds</h1><p>${past.length ? `${past.length} saved on this phone` : 'Finished rounds land here.'}</p></header>
  <section class="list rounds">${past.map((r) => { const s = L.roundStats(r, COURSE.par); return `<button data-a="round" data-v="${esc(r.id)}"><b>${s.holes ? s.score : '–'}</b><span>${esc(when(r.startedAt))}<br>${s.holes} holes, ${L.fmtToPar(s.toPar)} · ${esc(PURPOSES[r.purpose])}${r.pals.length ? ` · with ${esc(r.pals.join(', '))}` : ''}</span></button>`; }).join('')}</section>`;
}
function viewRound(r) {
  const s = L.roundStats(r, COURSE.par), w = r.holes.flatMap((h) => h.shots).find((x) => x.wind)?.wind;
  const nine = (a) => { const idx = [...Array(9)].map((_, k) => k + a).filter((j) => inRound(r, j)); return idx.length ? `<table><thead><tr><th>Hole</th>${idx.map((j) => `<th>${j + 1}</th>`).join('')}</tr></thead><tbody>
    <tr><th>Par</th>${idx.map((j) => `<td>${COURSE.par[j]}</td>`).join('')}</tr>
    <tr class="score"><th>Score</th>${idx.map((j) => { const h = r.holes[j]; if (!h.done) return '<td>–</td>'; const n = L.holeScore(h), d = n - COURSE.par[j]; return `<td><button data-a="goto" data-v="${esc(r.id)}|${j}" class="${d < 0 ? 'under' : d > 1 ? 'over' : ''}" aria-label="Hole ${j + 1}, ${n}">${n}</button></td>`; }).join('')}</tr>
    <tr><th>Putts</th>${idx.map((j) => `<td>${r.holes[j].done && r.holes[j].override == null ? r.holes[j].putts : '–'}</td>`).join('')}</tr></tbody></table>` : ''; };
  const pct = ([a, b]) => (b ? `${a} of ${b}` : '–');
  return `<header class="hero flat"><button class="back" data-a="back">‹ Rounds</button><h1>${s.score} <small>${L.fmtToPar(s.toPar)} through ${s.holes}</small></h1>
    <p>${esc(when(r.startedAt))} · ${esc(r.tee)} tees · ${esc(PURPOSES[r.purpose])} · ${esc(GAMES[r.game])}${r.pals.length ? ` · with ${esc(r.pals.join(', '))}` : ''}${w ? ` · wind ${Math.round(w.speed)} km/h ${L.compass(w.dir)}` : ''}</p></header>
  <section>${nine(0)}${nine(9)}
    <dl class="facts">${[['Putts', s.puttHoles ? s.putts : '–'], ['Greens hit', pct(s.gir)], ['Fairways hit', pct(s.fir)], ['Out of bounds', s.ob], ['Penalty strokes', s.penalties], ['Mulligans', s.mulligans]].map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>
    ${s.mulligans ? `<p class="hint">Mulligans aren’t in the score.</p>` : ''}
    <button class="alt" data-a="resume" data-v="${esc(r.id)}">Reopen this round</button><button class="link bad" data-a="ask-delete" data-v="${esc(r.id)}">Delete round</button></section>`;
}

// ---------- setup ----------
function viewSetup() {
  const n = Object.keys(S.greens).length;
  return `<header class="hero flat"><h1>Setup</h1></header><section>
    <h2>In your bag</h2>${chips('bag', Object.fromEntries(CLUBS), S.bag)}
    <h2>Green locations</h2><p>${n} of 18 saved. With a green saved you see live yards to it. The app takes a first guess from where your ball lands on the green. To set it properly, stand mid-green and use Save a spot. ${S.spots.length} other spots saved.</p>
    ${PREVIEW ? '' : `<button class="alt" data-a="osm">Look for them on OpenStreetMap</button>`}
    <h2>Backup</h2><p>Rounds live only on this phone. If the app’s data is cleared or you switch phones, a backup file is the only copy.${S.lastBackup ? ` Last backup ${esc(when(S.lastBackup))}.` : ''}</p>
    ${PREVIEW ? '<p class="hint">Backup files are off in this preview.</p>' : `<button class="alt" data-a="backup">Save a backup file</button><label class="alt file">Restore from a backup<input type="file" id="restore" accept="application/json,.json"></label>`}
    <p class="hint">Wind is the forecast for the area from <a href="https://open-meteo.com/">Open-Meteo</a>, not a reading at the tee. To get it, your rough location goes to them, and nothing else leaves the phone. Green lookups use © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors. Scorecard from GolfPass, December 2026.</p></section>`;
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
    <div class="chips"><button data-a="e-mulligan" aria-pressed="${!!s.mulligan}">Mulligan</button><button data-a="e-partial" aria-pressed="${!!s.partial}">Part swing</button></div>
    <h3>Distance</h3><label class="num"><input id="manual" type="number" inputmode="numeric" min="1" max="450" value="${s.manual || ''}" placeholder="${yd(L.yardsBetween(s.start, s.end))}"> yards, if GPS got it wrong</label>
    <button class="go" data-a="close">Done</button><button class="link bad" data-a="e-delete">Delete shot</button>`;
}
function menuSheet() {
  const r = active(), h = cur();
  return `<h2>Round options</h2><h3>Kind of round</h3>${chips('r-purpose', PURPOSES, r.purpose)}<h3>Game</h3>${chips('r-game', GAMES, r.game)}
    <h3>Playing with</h3>${palPicker(r.pals, 'r-pal')}
    <h3>Just enter a score for hole ${r.hole + 1}</h3>${chips('override', Object.fromEntries([...Array(10)].map((_, k) => [k + 1, k + 1])), h.override, 'six')}
    <button class="go" data-a="end">End round and save</button><button class="link bad" data-a="ask-delete" data-v="${esc(r.id)}">Throw this round away</button><button class="alt" data-a="close">Close</button>`;
}

// ---------- drawing ----------
const TABS = { play: 'Play', clubs: 'Clubs', rounds: 'Rounds', setup: 'Setup' };
function draw(top = false) {
  $('#view').innerHTML = { play: viewPlay, clubs: viewClubs, rounds: viewRounds, setup: viewSetup }[tab]();
  $('#tabs').innerHTML = Object.entries(TABS).map(([k, t]) => `<button data-a="tab" data-v="${k}" ${k === tab ? 'aria-current="page"' : ''}>${t}</button>`).join('');
  if (top) scrollTo(0, 0);
  if (tab === 'play' && active() && !document.hidden) startGPS(onFix); else stopGPS();
}
/** A new GPS fix updates the numbers only, so buttons never move under a thumb. */
function onFix() {
  if (tab !== 'play' || !active() || !$('#big')) return;
  const x = reading();
  $('#big').textContent = x.big; $('#small').textContent = x.small; $('#sig').textContent = x.sig; $('#sig').className = x.poor ? 'poor' : ''; $('#wind').textContent = windText(x.line);
  $('.art').outerHTML = holeArt(active(), active().hole);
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
  if (PREVIEW) sim.tee(i);
  persist(r); draw(true);
}
function lastShot(fn) { const s = cur()?.shots.at(-1); if (s) { fn(s); saveHole(); } }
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
  'set-pal'(v) { setup.pals = toggle(setup.pals, v); draw(); },
  async start() {
    const r = { id: crypto.randomUUID(), v: 1, course: COURSE.id, tee: S.tee, startedAt: Date.now(), endedAt: null, ...setup, hole: 0, holes: COURSE.par.map(() => ({ shots: [], putts: null, firstPutt: null, onGreen: false, done: false, override: null })) };
    rounds.unshift(r); S.activeId = r.id; store.keep(); persist('settings');
    goHole(r.length === 'back' ? 9 : 0); refreshWind();
  },
  hole(v) { const r = active(); let i = r.hole; do i = (i + Number(v) + 18) % 18; while (!inRound(r, i)); goHole(i); },
  lie: (v) => lastShot((s) => { s.lie = s.lie === v ? null : v; }),
  hit: (v) => withFix((pos) => {
    const h = cur(), prev = h.shots.at(-1), before = prev && structuredClone(prev);
    // Two balls from the same tee: the first is the one that was given up on.
    const again = prev && h.shots.filter((s) => !s.mulligan).length === 1 && !prev.mulligan && prev.result === 'ok' && !prev.end && pos && prev.start && L.yardsBetween(prev.start, pos) < 10;
    if (again) giveUp(prev);
    const replay = prev && (prev.mulligan || L.RESULTS[prev.result].replay);
    L.closeLastShot(h, pos);
    h.shots.push({ club: v, lie: replay ? prev.lie : prev ? null : 'tee', start: pos || (replay ? prev.start : null), end: null, at: Date.now(), strike: null, dir: null, result: 'ok', partial: false, mulligan: false, manual: null, wind });
    const y = prev && !prev.mulligan && L.shotYards(prev);
    toast(!pos ? `${clubName(v)} logged, but with no GPS position` : again ? 'Second ball. The first is saved as one you didn’t like' : y ? `${clubName(prev.club)} went ${yd(y)}. ${clubName(v)} logged` : `${clubName(v)} logged`, !pos,
      () => { h.shots.pop(); if (prev) Object.assign(prev, before); saveHole(); });
    refreshWind(); saveHole();
  }),
  found: () => withFix((pos) => {
    if (!pos) return toast('No GPS position yet. Try again in a moment.', true);
    const s = cur().shots.find(unfound); s.end = pos;
    toast(`That ${clubName(s.club).toLowerCase()} went ${yd(L.yardsBetween(s.start, pos))} yards`, false, () => { s.end = null; saveHole(); }); saveHole();
  }),
  wrong() { const r = active(); A.edit(`${r.id}|${r.hole}|${cur().shots.length - 1}`); },
  green: () => withFix((pos) => {
    const r = active(), h = cur(), prev = h.shots.at(-1); L.closeLastShot(h, pos); h.onGreen = true;
    // A ball on the green is a decent first guess at where the green is, until a better spot is saved.
    if (pos && !S.greens[r.hole + 1]) { S.greens[r.hole + 1] = { ...pos, from: 'ball' }; persist('settings'); }
    const y = prev && !prev.mulligan && L.shotYards(prev); toast(y ? `${clubName(prev.club)} went ${yd(y)} yards` : pos ? 'On the green' : 'On the green, but with no GPS position', !pos);
    saveHole(); scrollTo(0, 0);
  }),
  spots() { sheet(`<h2>Save where I’m standing</h2><p>Stand at it, then tap what it is. These build the map of hole ${active().hole + 1} for club advice later.</p>${chips('spot', SPOTS, null)}<button class="alt" data-a="close">Close</button>`); },
  spot(v) {
    closeSheet();
    withFix((pos) => {
      if (!pos) return toast('No GPS position yet. Try again in a moment.', true);
      const h = cur(), n = active().hole + 1, oldPin = h.pin, oldGreen = S.greens[n];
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
  finish() { const r = active(); cur().done = true; if (r.holes.some((x, j) => inRound(r, j) && !x.done)) A.next(); else saveHole(); },
  next() { const r = active(); let i = r.hole; do i = (i + 1) % 18; while (!inRound(r, i) || r.holes[i].done); goHole(i); },
  reopen() { const h = cur(); h.done = false; h.override = null; saveHole(); },
  strike: (v) => lastShot((s) => { s.strike = s.strike === v ? null : v; }), dir: (v) => lastShot((s) => { s.dir = s.dir === v ? null : v; }),
  result: (v) => lastShot((s) => { setResult(s, s.result === v || (v === 'ob' && s.result === 'obdrop') ? 'ok' : v); }),
  mulligan: () => lastShot((s) => { if (s.mulligan) s.mulligan = false; else giveUp(s); }), partial: () => lastShot((s) => { s.partial = !s.partial; }),
  menu() { sheet(menuSheet()); }, close() { closeSheet(); draw(); },
  'r-purpose'(v) { active().purpose = v; saveHole(); sheet(menuSheet()); }, 'r-game'(v) { active().game = v; saveHole(); sheet(menuSheet()); },
  'r-pal'(v) { const r = active(); r.pals = toggle(r.pals, v); saveHole(); sheet(menuSheet()); },
  override(v) { const h = cur(); h.override = Number(v); h.done = true; closeSheet(); saveHole(); },
  end() { const r = active(); r.endedAt = Date.now(); persist(r); S.activeId = null; persist('settings'); closeSheet(); tab = 'rounds'; openRound = r.id; draw(true); fillMissingWind(); },
  resume(v) { S.activeId = v; persist('settings'); tab = 'play'; goHole(active().hole); },
  round(v) { openRound = v; draw(true); }, back() { openRound = null; draw(true); },
  goto(v) { const [id, i] = v.split('|'); const r = rounds.find((x) => x.id === id), h = r.holes[i]; sheet(`<h2>Hole ${Number(i) + 1}: ${L.holeScore(h)}</h2>${shotList(h, r, Number(i)) || '<p>Only the score was entered.</p>'}${h.override == null ? `<p>${h.putts ?? 0} putts${h.firstPutt ? `, first from ${PUTTS[h.firstPutt].toLowerCase()}` : ''}</p>` : ''}<button class="alt" data-a="close">Close</button>`); },
  'ask-delete'(v) { sheet(`<h2>Delete this round?</h2><p>Its shots also drop out of your club distances. This can’t be undone.</p><button class="go" data-a="delete" data-v="${esc(v)}">Delete round</button><button class="alt" data-a="close">Keep it</button>`); },
  async delete(v) { try { await store.deleteRound(v); } catch { return toast('Couldn’t delete it. Try again.', true); } rounds = rounds.filter((r) => r.id !== v); if (S.activeId === v) { S.activeId = null; persist('settings'); } openRound = null; closeSheet(); draw(true); },
  edit(v) { const [id, i, n] = v.split('|'), round = rounds.find((r) => r.id === id), hole = round.holes[i]; editing = { round, hole, shot: hole.shots[n] }; sheet(editSheet()); },
  'e-club': (v) => editShot((s) => { s.club = v; }), 'e-strike': (v) => editShot((s) => { s.strike = s.strike === v ? null : v; }), 'e-dir': (v) => editShot((s) => { s.dir = s.dir === v ? null : v; }),
  'e-lie': (v) => editShot((s) => { s.lie = s.lie === v ? null : v; }), 'e-result': (v) => editShot((s) => setResult(s, v)), 'e-mulligan': () => editShot((s) => { s.mulligan = !s.mulligan; }), 'e-partial': () => editShot((s) => { s.partial = !s.partial; }),
  'e-delete'() {
    const { hole, shot, round } = editing, at = hole.shots.indexOf(shot), prev = hole.shots[at - 1];
    // The ball before really finished where the next remaining shot was played, not at the one being removed.
    const old = prev?.end;
    if (prev?.end && prev.result === 'ok') prev.end = hole.shots[at + 1]?.start ?? shot.end;
    hole.shots.splice(at, 1); persist(round); closeSheet(); draw();
    toast('Shot deleted', false, () => { hole.shots.splice(at, 0, shot); if (prev) prev.end = old; persist(round); draw(); });
  },
  filter(v) { clubFilter = v; draw(); }, clubinfo(v) { sheet(clubSheet(v)); },
  bag(v) { S.bag = CLUBS.map((c) => c[0]).filter((c) => toggle(S.bag, v).includes(c)); persist('settings'); draw(); },
  async osm() {
    toast('Looking…');
    try {
      const found = L.greensFromOSM(await findGreens()), n = Object.keys(found).length;
      // Spots you saved yourself win over the map.
      for (const [k, g] of Object.entries(found)) if (S.greens[k]?.from !== 'me') S.greens[k] = g;
      if (n) persist('settings');
      draw(); toast(n ? `Found ${n} greens` : 'No numbered holes are mapped there yet. Save greens as you play.', !n);
    } catch (e) { console.warn(e); toast('Couldn’t reach OpenStreetMap. Try again with a better signal.', true); }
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
  'sim-walk'() { sim.walk(); onFix(); toast('You’re at your ball'); },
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
  if (e.target.id === 'manual') { const n = Math.round(Number(e.target.value)); editing.shot.manual = n > 0 && n <= 450 ? n : null; persist(editing.round); draw(); }
  if (e.target.id === 'restore' && e.target.files[0]) {
    try {
      const b = JSON.parse(await e.target.files[0].text());
      if (b.app !== 'golf' || !Array.isArray(b.rounds) || !b.rounds.every((r) => r.id && r.holes?.length === 18)) throw new Error('not a golf backup');
      await store.restore(b.rounds, b.settings && { ...S, ...b.settings, activeId: S.activeId });
      await boot(); toast(`Restored ${b.rounds.length} rounds`);
    } catch (err) { console.warn(err); toast('That isn’t a backup from this app. Nothing was changed.', true); }
  }
});
$('#sheet').addEventListener('close', () => { editing = null; });
document.addEventListener('visibilitychange', () => { if (document.hidden) stopGPS(); else { draw(); refreshWind(); } });
addEventListener('online', () => { refreshWind(); fillMissingWind(); });

let sim = null;
async function boot() {
  const d = await store.load();
  rounds = d.rounds; if (d.settings) S = { ...S, ...d.settings };
  if (!active()) S.activeId = null;
  if (PREVIEW) { const m = await import('./preview.js'); sim = m.makeSim(() => ({ S, round: active(), par: COURSE.par, tees: tees(active()) })); if (!rounds.length) { rounds = m.sampleRounds(S); setup.pals = []; } S.greens = m.greens(COURSE.tees.White); if (active()) sim.tee(active().hole); }
  draw();
}
boot().then(() => { refreshWind(); fillMissingWind(); }).catch((e) => { console.error(e); $('#view').innerHTML = '<p class="boot">Couldn’t open your saved rounds. If this is a private browsing window, open the app in a normal one.</p>'; });
if (!PREVIEW && 'serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch((e) => console.warn('offline copy', e));
