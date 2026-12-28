// Made-up GPS and rounds for the click-through preview only. Never shipped with the real app.
import { gps } from './device.js';
import { M_TO_YD } from './logic.js';
const TYPICAL = { D: 232, '3W': 210, '5W': 196, '7W': 186, '3H': 192, '4H': 183, '5H': 174, '3i': 188, '4i': 180, '5i': 170, '6i': 160, '7i': 149, '8i': 138, '9i': 126, PW: 113, GW: 98, SW: 82, LW: 66 };
const tee = (i) => ({ lat: 49.19 + i * 0.0006, lng: -123.99 + (i % 2) * 0.004, acc: 4 });
const go = (p, brg, yards) => { const m = yards / M_TO_YD, a = (brg * Math.PI) / 180; return { lat: p.lat + (m * Math.cos(a)) / 111195, lng: p.lng + (m * Math.sin(a)) / (111195 * Math.cos((p.lat * Math.PI) / 180)), acc: 4 }; };
const way = (i) => (i % 2 ? 200 : 20);
let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const wob = (n) => (rnd() + rnd() + rnd() - 1.5) * n;
export const greens = (yards) => Object.fromEntries(yards.map((y, i) => [i + 1, { ...go(tee(i), way(i), y), from: 'me' }]));

export function makeSim(ctx) {
  let gone = 0;
  return {
    tee(i) { gps.sim = tee(i); gone = 0; },
    walk() {
      const { round, tees } = ctx(), last = round?.holes[round.hole].shots.at(-1);
      if (!last?.start || last.end || last.mulligan || last.result !== 'ok') return;
      const left = Math.max(0, tees[round.hole] - gone), full = TYPICAL[last.club] * (last.strike === 'mis' ? 0.6 : 1) + wob(14);
      const y = Math.min(full, left + wob(8)); gone += y;
      gps.sim = go(last.start, way(round.hole) + wob(9), Math.max(4, y));
    },
  };
}
export function sampleRounds(S) {
  const par = [5, 4, 4, 3, 4, 4, 4, 3, 5, 4, 4, 4, 3, 5, 4, 5, 3, 4], yards = [474, 319, 389, 162, 295, 393, 379, 129, 467, 338, 367, 312, 170, 456, 356, 466, 132, 360];
  return [9, 23, 44].map((days, k) => ({
    id: `sample-${k}`, v: 1, course: 'nanaimo', tee: 'White', startedAt: Date.now() - days * 864e5, endedAt: Date.now() - days * 864e5 + 15e6, purpose: ['counts', 'fun', 'fun'][k], game: ['stroke', 'match', 'skins'][k], length: '18', pals: [], hole: 17,
    holes: par.map((p, i) => {
      const wind = { speed: 8 + k * 7, dir: 290, gust: 20 + k * 8, temp: 13, at: 0 }; const shots = []; let left = yards[i], pos = tee(i);
      while (left > 18 && shots.length < 8) {
        const first = !shots.length, club = first && p > 3 ? 'D' : S.bag.reduce((a, b) => (Math.abs(TYPICAL[b] - left) < Math.abs(TYPICAL[a] - left) ? b : a), '3W');
        const q = rnd(), strike = q < 0.45 ? 'pure' : q < 0.8 ? 'ok' : 'mis', partial = left < 55;
        const ob = first && p > 3 && rnd() < 0.09;
        const y = ob ? 0 : Math.max(8, partial ? left + wob(12) : Math.min(left + 12, TYPICAL[club] * { pure: 1, ok: 0.94, mis: 0.66 }[strike] + wob(12)));
        const start = { ...pos }, end = ob ? null : go(pos, way(i) + wob(12), y), drift = rnd();
        shots.push({ club, lie: first ? 'tee' : rnd() < 0.55 ? 'fairway' : 'rough', start, end, at: 0, strike: ob ? 'mis' : strike, dir: drift < 0.55 ? 'straight' : drift < 0.68 ? 'left' : 'right', result: ob ? 'ob' : 'ok', partial, mulligan: ob && k === 1, manual: null, wind });
        if (!ob) { pos = end; left = Math.abs(left - y); }
      }
      const f = rnd(); return { shots, putts: f < 0.22 ? 1 : f < 0.85 ? 2 : 3, firstPutt: 'mid', onGreen: true, done: true, override: null };
    }),
  }));
}
