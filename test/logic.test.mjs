import test from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../logic.js';
import { COURSE } from '../course.js';

const A = { lat: 49.195, lng: -123.985, acc: 4 };
const north = (yd) => ({ lat: A.lat + yd / L.M_TO_YD / 111195.08, lng: A.lng, acc: 4 });
const shot = (o = {}) => ({ club: '7i', result: 'ok', strike: 'pure', start: A, end: north(150), ...o });

test('scorecard adds up to the published totals', () => {
  const total = { Black: 6667, Blue: 6321, 'Blue/White': 6171, White: 5964, Gold: 5648, 'Gold/Green': 5272, Green: 4956, Orange: 3432 };
  for (const [t, y] of Object.entries(COURSE.tees)) {
    assert.equal(y.length, 18);
    assert.equal(y.reduce((a, b) => a + b), total[t], t);
  }
  assert.equal(COURSE.par.reduce((a, b) => a + b), 72);
  for (const si of [COURSE.si, COURSE.siWomen]) assert.equal(new Set(si).size, 18);
});
test('distance and bearing', () => {
  assert.ok(Math.abs(L.yardsBetween(A, north(150)) - 150) < 0.5);
  assert.equal(Math.round(L.bearing(A, north(150))), 0);
});
test('wind: north wind hurts going north, west wind pushes right', () => {
  assert.equal(Math.round(L.windOnLine({ speed: 20, dir: 0 }, 0).head), 20);
  assert.equal(Math.round(L.windOnLine({ speed: 20, dir: 180 }, 0).head), -20);
  assert.equal(Math.round(L.windOnLine({ speed: 20, dir: 270 }, 0).cross), 20);
});
test('scoring: OB is stroke plus penalty, a mulligan costs nothing', () => {
  assert.equal(L.holeScore({ shots: [shot({ result: 'ob' }), shot(), shot()], putts: 2 }), 6);
  assert.equal(L.holeScore({ shots: [shot({ result: 'obdrop' }), shot()], putts: 2 }), 6);
  assert.equal(L.holeScore({ shots: [shot({ result: 'ob', mulligan: true }), shot(), shot()], putts: 2 }), 4);
  assert.equal(L.holeScore({ shots: [], putts: 0, override: 7 }), 7);
});
test('an abandoned ball never takes the next position as its finish', () => {
  for (const o of [{ result: 'ob' }, { mulligan: true }]) {
    const h = { shots: [shot({ end: null, ...o })] };
    L.closeLastShot(h, north(200));
    assert.equal(h.shots[0].end, null);
  }
  const h = { shots: [shot({ end: null })] };
  L.closeLastShot(h, north(200));
  assert.equal(Math.round(L.shotYards(h.shots[0])), 200);
});
test('stock distance ignores mishits, partials and poor GPS', () => {
  const s = L.clubStats([
    shot(), shot({ end: north(156) }), shot({ end: north(152) }),
    shot({ end: north(90), strike: 'mis' }), shot({ end: north(70), partial: true }),
    shot({ end: { ...north(300), acc: 60 } }), shot({ end: north(130), strike: 'ok' }),
  ]);
  assert.equal(Math.round(s.stock), 152);
  assert.equal(s.basis, 'pure');
  assert.equal(s.n, 3);
  assert.equal(L.clubStats([shot(), shot({ strike: 'ok', end: north(140) })]).basis, 'good');
});
test('greens and fairways', () => {
  const holes = COURSE.par.map(() => ({ shots: [], putts: 0 }));
  holes[1] = { done: true, putts: 2, shots: [shot({ lie: 'tee' }), shot({ lie: 'fairway' })] };
  holes[2] = { done: true, putts: 1, shots: [shot({ lie: 'tee', result: 'ob' }), shot({ lie: 'tee' }), shot({ lie: 'rough' })] };
  const r = L.roundStats({ holes }, COURSE.par);
  assert.deepEqual([r.score, r.toPar, r.ob, r.putts], [9, 1, 1, 3]);
  assert.deepEqual(r.fir, [1, 2]);
  assert.deepEqual(r.gir, [1, 2]);
});
test('the course map matches the card and reads left and right properly', async () => {
  const { MAP } = await import('../map.js');
  assert.equal(MAP.length, 18);
  MAP.forEach((h, i) => {
    const pts = h.line.map(([lat, lng]) => ({ lat, lng }));
    const len = pts.slice(1).reduce((n, p, k) => n + L.yardsBetween(pts[k], p), 0);
    assert.ok(Math.abs(len - COURSE.tees.Blue[i]) < 6, `hole ${i + 1} ${len}`);
    const mid = L.yardsBetween(pts[0], pts.at(-1)), e = L.greenEdges(pts[0], h);
    assert.ok(e.front < mid && mid < e.back && e.back - e.front < 60, `green ${i + 1}`);
  });
  const [lat, lng] = MAP[0].tee;
  const hz = L.hazardsAhead({ lat, lng }, MAP[0], 470);
  assert.ok(hz.some((h) => h.type === 'water' && h.side === 'right'));
  assert.ok(hz.every((h) => h.clear >= h.reach));
});
test('slope and wind move the landing spot the right way', async () => {
  const { GROUND } = await import('../elevation.js');
  const { MAP } = await import('../map.js');
  const p = ([lat, lng]) => ({ lat, lng });
  const tee = p(MAP[12].tee), green = p(MAP[12].middle), line = L.bearing(tee, green);
  const drop = L.groundAt(GROUND, green) - L.groundAt(GROUND, tee); // the 13th falls about 12 yards
  assert.ok(drop < -10 && drop > -15, String(drop));
  assert.equal(L.groundAt(GROUND, { lat: 49, lng: -123 }), null);
  const flat = L.landing(tee, line, 160, null, GROUND);
  assert.ok(flat > 165 && flat < 180, String(flat));
  assert.ok(L.landing(tee, line, 160, { speed: 25, dir: line }, GROUND) < flat - 10);
  assert.ok(L.landing(tee, line, 160, { speed: 25, dir: line + 180 }, GROUND) > flat + 5);
  assert.ok(Math.abs(L.yardsBetween(tee, L.travel(tee, line, 150)) - 150) < 0.5);
});
test('a tee marked from the path lands on the hole, and marks average out', async () => {
  const { MAP } = await import('../map.js');
  const p = ([lat, lng]) => ({ lat, lng });
  for (const h of MAP) {
    const tee = p(h.line[0]), line = L.bearing(tee, p(h.line[1]));
    const onPath = L.travel(L.travel(tee, line, 12), line + 90, 25);
    const s = L.teeSpot(h, onPath);
    assert.ok(Math.abs(s.along - 12) < 0.5 && L.yardsBetween(s, L.travel(tee, line, 12)) < 0.5);
    assert.equal(L.teeSpot(h, L.travel(tee, line, 220)), null);
    const back = L.teeSpot(h, L.travel(tee, line, -6));
    assert.ok(Math.abs(L.usualTee(h, [s, back], 0).along - 3) < 0.5);
    assert.equal(L.usualTee(h, [], 30).along, 30);
  }
});
test('punch outs score but never count toward club distance', () => {
  const p = shot({ end: north(60), punch: true });
  assert.equal(L.shotStrokes(p), 1);
  const s = L.clubStats([shot(), shot(), shot(), p, p]);
  assert.deepEqual([s.n, s.punches, s.strike.pure, Math.round(s.stock)], [3, 2, 3, 150]);
});
test('marking earlier shots touches only that club, that window, and undecided shots', () => {
  const mk = (club, at, o) => ({ club, at, ...o });
  const shots = [mk('5i', 99), mk('5i', 100), mk('5i', 199), mk('5i', 200), mk('6i', 150), mk('5i', 150, { punch: false })];
  const r = { holes: [{ shots }], holes2: [{ shots: [mk('5i', 150)] }] };
  assert.equal(L.markPunches([r], '5i', 100, 200)[0].n, 3);
  assert.deepEqual(shots.map((s) => s.punch), [undefined, true, true, undefined, undefined, false]);
  assert.deepEqual(L.markPunches([r], '5i', 100, 200), []);
});
test('the version shown in Setup matches the one phones download', async () => {
  const { readFile } = await import('node:fs/promises');
  const read = (f) => readFile(new URL(`../${f}`, import.meta.url), 'utf8');
  assert.equal((await read('app.js')).match(/const VERSION = (\d+)/)[1], (await read('sw.js')).match(/'golf-(\d+)'/)[1]);
});
