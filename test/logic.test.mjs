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
test('OSM hole lines give greens by number', () => {
  const g = L.greensFromOSM({ elements: [{ tags: { golf: 'hole', ref: '4' }, geometry: [{ lat: 1, lon: 2 }, { lat: 3, lon: 4 }] }, { tags: { golf: 'hole' }, geometry: [{ lat: 1, lon: 1 }] }] });
  assert.deepEqual(Object.keys(g), ['4']);
  assert.equal(g[4].lat, 3);
});
