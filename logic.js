// Pure rules and maths: no screen, storage or network in here.

const R = 6371008.8;
const rad = (d) => (d * Math.PI) / 180;
export const M_TO_YD = 1.0936133;

/** Straight-line distance between two {lat,lng} points, in yards. */
export function yardsBetween(a, b) {
  if (!a || !b) return null;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h)) * M_TO_YD;
}

/** Compass bearing from a to b, in degrees. */
export function bearing(a, b) {
  const y = Math.sin(rad(b.lng - a.lng)) * Math.cos(rad(b.lat));
  const x =
    Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) -
    Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lng - a.lng));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/** Split wind (dir = where it blows FROM) along a line of play. head > 0 is into you; cross > 0 pushes the ball right. */
export function windOnLine(wind, line) {
  const a = rad(wind.dir - line);
  return { head: wind.speed * Math.cos(a), cross: -wind.speed * Math.sin(a) };
}

const POINTS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
export const compass = (deg) => POINTS[Math.round((((deg % 360) + 360) % 360) / 45) % 8];

// Penalty strokes added by each result. "replay" means the next ball is played from the same spot.
export const RESULTS = {
  ok: { label: 'In play', pen: 0 },
  ob: { label: 'OB, replay', pen: 1, replay: true },
  obdrop: { label: 'OB, drop', pen: 2 },
  water: { label: 'Water / hazard', pen: 1 },
  lost: { label: 'Lost, replay', pen: 1, replay: true },
};

export const isOB = (s) => s.result === 'ob' || s.result === 'obdrop';
export const shotStrokes = (s) => (s.mulligan ? 0 : 1 + RESULTS[s.result].pen);

/** Yards a shot travelled, or null when it can't be known. A typed-in number wins over GPS. */
export function shotYards(s) {
  if (s.manual) return s.manual;
  if (s.result !== 'ok') return null;
  return yardsBetween(s.start, s.end);
}

/** The next ball's position is where the last one finished, unless that ball was abandoned. */
export function closeLastShot(hole, pos) {
  const last = hole.shots.at(-1);
  if (last && last.result === 'ok' && !last.mulligan && !last.end && pos) last.end = pos;
}

export const holeStarted = (h) => h.shots.length > 0 || h.putts > 0 || h.override != null;
export const holeScore = (h) =>
  h.override != null ? h.override : h.shots.reduce((n, s) => n + shotStrokes(s), 0) + (h.putts || 0);

export function roundStats(round, par) {
  const r = { score: 0, toPar: 0, holes: 0, putts: 0, puttHoles: 0, ob: 0, mulligans: 0, penalties: 0, fir: [0, 0], gir: [0, 0] };
  round.holes.forEach((h, i) => {
    for (const s of h.shots) {
      if (isOB(s)) r.ob++;
      if (s.mulligan) r.mulligans++;
      else r.penalties += RESULTS[s.result].pen;
    }
    if (!h.done || h.picked) return;
    const score = holeScore(h);
    r.holes++;
    r.score += score;
    r.toPar += score - par[i];
    if (h.override != null) return; // no shot detail to judge
    r.putts += h.putts || 0;
    r.puttHoles++;
    r.gir[1]++;
    if (h.shots.length && score - (h.putts || 0) <= par[i] - 2) r.gir[0]++;
    if (par[i] > 3) {
      const live = h.shots.filter((s) => !s.mulligan);
      if (live[0] && live[0].result !== 'ok') r.fir[1]++;
      else if (live[1]?.lie) {
        r.fir[1]++;
        if (live[1].lie === 'fairway') r.fir[0]++;
      }
    }
  });
  return r;
}

export const fmtToPar = (n) => (n === 0 ? 'E' : n > 0 ? `+${n}` : `−${-n}`);

export function median(xs) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export const MIN_PURE = 3;
export const MAX_ACC_M = 15; // a fix worse than this makes the distance unreliable

/** Can this shot tell us how far the club goes? Mishits are kept in the history but not here. */
export function measurable(s) {
  if (s.type === 'putt' || s.partial || s.punch || s.strike === 'mis') return false;
  const y = shotYards(s);
  if (!y) return false;
  if (s.manual) return true;
  return s.start.acc <= MAX_ACC_M && s.end.acc <= MAX_ACC_M;
}

/**
 * Stock distance for one club: the median of full swings rated pure.
 * With fewer than MIN_PURE of those, okay swings are let in and `basis` says so.
 */
export function clubStats(shots) {
  const usable = shots.filter(measurable), swings = shots.filter((s) => !s.punch);
  const pure = usable.filter((s) => s.strike === 'pure');
  const good = usable.filter((s) => s.strike === 'pure' || s.strike === 'ok');
  const used = pure.length >= MIN_PURE ? pure : good;
  const yards = used.map(shotYards);
  const split = { into: [], calm: [], down: [] };
  for (const s of used) {
    if (!s.wind || !s.start || !s.end) continue;
    const { head } = windOnLine(s.wind, bearing(s.start, s.end));
    split[head > 8 ? 'into' : head < -8 ? 'down' : 'calm'].push(shotYards(s));
  }
  return {
    total: shots.length,
    punches: shots.length - swings.length,
    n: used.length,
    basis: pure.length >= MIN_PURE ? 'pure' : 'good',
    stock: median(yards),
    min: yards.length ? Math.min(...yards) : null,
    max: yards.length ? Math.max(...yards) : null,
    yards,
    wind: Object.fromEntries(Object.entries(split).map(([k, v]) => [k, { n: v.length, yards: median(v) }])),
    strike: Object.fromEntries(['pure', 'ok', 'mis'].map((k) => [k, swings.filter((s) => s.strike === k).length])),
    dir: Object.fromEntries(['left', 'straight', 'right'].map((k) => [k, swings.filter((s) => s.dir === k).length])),
  };
}

/** The club whose stock distance is closest to the yardage left. */
export function suggestClub(stocks, yards) {
  let best = null;
  for (const [club, stock] of Object.entries(stocks))
    if (stock && (!best || Math.abs(stock - yards) < Math.abs(best.stock - yards))) best = { club, stock };
  return best && Math.abs(best.stock - yards) <= 15 ? best.club : null;
}

const pt = ([lat, lng]) => ({ lat, lng });
/** Yards along and right of a line of play that starts at `from` and heads `line` degrees. */
export function project(from, line, p) {
  const d = yardsBetween(from, p), a = rad(bearing(from, p) - line);
  return { along: d * Math.cos(a), right: d * Math.sin(a), d };
}
/** Front and back edge of a green as seen from where you stand. */
export function greenEdges(me, hole) {
  const line = bearing(me, pt(hole.middle));
  const along = hole.green.map((p) => project(me, line, pt(p)).along);
  return { front: Math.min(...along), back: Math.max(...along) };
}
/** Bunkers and water still in front of you on a hole, nearest first: yards to reach and yards to clear. */
export function hazardsAhead(me, hole, toGreen) {
  const line = bearing(me, pt(hole.middle));
  const list = [];
  for (const h of hole.hazards) {
    const ps = h.shape.map((p) => project(me, line, pt(p)));
    const reach = Math.min(...ps.map((p) => p.d)), clear = Math.max(...ps.map((p) => p.d));
    // Mostly beside or behind you doesn't count as ahead.
    const sum = (k) => ps.reduce((n, p) => n + p[k], 0);
    if (sum('along') < 0.35 * sum('d') || reach > toGreen + 30) continue;
    const twin = list.find((x) => x.type === h.type && x.side === h.side && reach < x.clear + 10 && clear > x.reach - 10);
    if (twin) { twin.reach = Math.min(twin.reach, reach); twin.clear = Math.max(twin.clear, clear); } else list.push({ type: h.type, side: h.side, reach, clear, at: h.shape });
  }
  return list.sort((a, b) => a.reach - b.reach);
}

/** Ground height in yards at a point, blended from the surrounding grid; null off the edge of the map. */
export function groundAt(g, p) {
  const i = ((g.n - p.lat) / (g.n - g.s)) * (g.rows.length - 1), j = ((p.lng - g.w) / (g.e - g.w)) * (g.rows[0].length - 1);
  if (!(i >= 0 && j >= 0 && i < g.rows.length - 1 && j < g.rows[0].length - 1)) return null;
  const a = Math.floor(i), b = Math.floor(j), f = i - a, h = j - b;
  const half = g.rows[a][b] * (1 - f) * (1 - h) + g.rows[a + 1][b] * f * (1 - h) + g.rows[a][b + 1] * (1 - f) * h + g.rows[a + 1][b + 1] * f * h;
  return (half / 2) * M_TO_YD;
}
/** Point `yards` away from p along a bearing. */
export function travel(p, brg, yards) {
  const m = yards / M_TO_YD, a = rad(brg);
  return { lat: p.lat + (((m * Math.cos(a)) / R) * 180) / Math.PI, lng: p.lng + (((m * Math.sin(a)) / (R * Math.cos(rad(p.lat)))) * 180) / Math.PI };
}
/**
 * What a shot plays like. Common rules of thumb, not physics: a yard per yard of climb,
 * 1% per mph into the wind and half that with it. `head` is km/h, positive into you.
 */
export function playsLike(yards, rise = 0, head = 0) {
  const mph = head / 1.609;
  return (yards + (rise || 0)) * (1 + (mph > 0 ? 0.01 : 0.005) * mph);
}
/** Where a club that normally goes `stock` yards should finish, allowing for wind and slope. */
export function landing(from, line, stock, wind, ground) {
  const head = wind ? windOnLine(wind, line).head : 0, base = groundAt(ground, from);
  let d = stock;
  for (let k = 0; k < 12; k++) {
    const g = groundAt(ground, travel(from, line, d));
    d += (stock - playsLike(d, base == null || g == null ? 0 : g - base, head)) * 0.7;
  }
  return Math.max(0, d);
}

/**
 * Turns "level with the markers, off to one side on the path" into a spot on the tee: how far up the
 * hole you are is kept, the sideways part is dropped. Null when you're nowhere near this tee.
 */
export function teeSpot(hole, me) {
  const tee = pt(hole.line[0]), line = bearing(tee, pt(hole.line[1])), q = project(tee, line, me);
  if (Math.abs(q.right) > 60 || q.along < -60 || q.along > 150) return null;
  return { along: q.along, ...travel(tee, line, q.along) };
}
/** Usual spot for a tee: the average of what's been logged, or else where the card yardage puts it. */
export function usualTee(hole, logged, cardGap) {
  const tee = pt(hole.line[0]), n = logged.length;
  const along = n ? logged.reduce((s, x) => s + x.along, 0) / n : cardGap;
  return { along, n, ...travel(tee, bearing(tee, pt(hole.line[1])), along) };
}

/** Marks one club's shots in a time window as punch outs, unless that was already decided for the shot. Returns how many changed. */
export function markPunches(rounds, club, from, until) {
  const changed = [];
  for (const r of rounds) {
    let n = 0;
    for (const h of [...r.holes, ...(r.holes2 || [])]) for (const s of h.shots)
      if (s.club === club && s.at >= from && s.at < until && s.punch === undefined) { s.punch = true; n++; }
    if (n) changed.push({ round: r, n });
  }
  return changed;
}
