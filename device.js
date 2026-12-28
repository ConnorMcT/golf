// GPS and weather.
import { COURSE } from './course.js';

let watchId = null;
let fixes = [];
export const gps = { state: 'off', pos: null };

// Beyond this the phone is only giving a rough area, which would put you on the wrong hole.
const ROUGH_M = 100;
function addFix({ coords: c }) {
  if (c.accuracy > ROUGH_M) { gps.state = 'rough'; return; }
  const p = { lat: c.latitude, lng: c.longitude, alt: c.altitude, acc: Math.round(c.accuracy), at: Date.now() };
  fixes = [...fixes.filter((f) => p.at - f.at < 3000), p];
  gps.state = 'ok';
  gps.pos = p;
}
export function startGPS(onFix) {
  if (watchId != null) return;
  if (!navigator.geolocation) { gps.state = 'none'; onFix(); return; }
  gps.state = 'waiting';
  watchId = navigator.geolocation.watchPosition(
    (p) => { addFix(p); onFix(); },
    (e) => {
      if (e.code === 1) {
        // This watch is dead for good. Drop it, so that allowing location is noticed without reopening the app.
        navigator.geolocation.clearWatch(watchId);
        watchId = null;
        gps.state = 'denied';
      } else if (!gps.pos) gps.state = 'waiting'; // a phone lying still can time out while its last position is still good
      onFix();
    },
    { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 },
  );
}
export function stopGPS() {
  if (watchId != null) navigator.geolocation.clearWatch(watchId);
  watchId = null;
  fixes = [];
  gps.pos = null;
  gps.state = 'off';
}
/** Best fix from the last few seconds, or null when there is no recent one. */
export function mark() {
  const fresh = fixes.filter((f) => Date.now() - f.at < 8000);
  if (!fresh.length) return null;
  const { lat, lng, alt, acc } = fresh.reduce((a, b) => (b.acc <= a.acc ? b : a));
  return { lat, lng, alt, acc };
}
/** A position good enough to measure with. After 8 seconds, settles for the best on offer; null if there is none. */
export async function getFix() {
  const until = Date.now() + 8000;
  // A phone lying still can stop sending updates, so ask for one outright.
  if (!mark()) navigator.geolocation?.getCurrentPosition(addFix, () => {}, { enableHighAccuracy: true, maximumAge: 0, timeout: 8000 });
  for (;;) {
    const p = mark();
    if ((p && p.acc <= 15) || Date.now() > until || (gps.state === 'denied' && watchId == null)) return p;
    await new Promise((r) => setTimeout(r, 200));
  }
}

const wx = (q, p) =>
  `https://api.open-meteo.com/v1/forecast?latitude=${p.lat.toFixed(3)}&longitude=${p.lng.toFixed(3)}&wind_speed_unit=kmh&timeformat=unixtime&${q}`;
const VARS = 'temperature_2m,wind_speed_10m,wind_direction_10m,wind_gusts_10m';
const pick = (o, i) => {
  const v = (k) => (i == null ? o[k] : o[k][i]);
  const w = { at: v('time') * 1000, temp: v('temperature_2m'), speed: v('wind_speed_10m'), dir: v('wind_direction_10m'), gust: v('wind_gusts_10m') };
  return typeof w.speed === 'number' && typeof w.dir === 'number' ? w : null;
};
async function ask(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(12000) });
  if (!r.ok) throw new Error(`Weather service answered ${r.status}`);
  return r.json();
}
export async function currentWind() {
  return pick((await ask(wx(`current=${VARS}`, gps.pos || COURSE.near))).current);
}
/** For shots logged with no signal: fill in the forecast for the hour they were hit, up to a week back. */
export async function backfillWind(round) {
  const missing = [...round.holes, ...(round.holes2 || [])].flatMap((h) => h.shots).filter((s) => !s.wind);
  if (!missing.length || Date.now() - round.startedAt > 6.5 * 864e5) return false;
  const { hourly } = await ask(wx(`hourly=${VARS}&past_days=7&forecast_days=1`, missing.find((s) => s.start)?.start || COURSE.near));
  let changed = false;
  for (const s of missing) {
    const i = hourly.time.findIndex((t) => Math.abs(t * 1000 - s.at) <= 18e5);
    const w = i < 0 ? null : pick(hourly, i);
    if (w) { s.wind = w; changed = true; }
  }
  return changed;
}
