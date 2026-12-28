// Everything the app knows lives in one IndexedDB database on this phone. Nothing is uploaded.
let db;
const open = () =>
  new Promise((ok, no) => {
    const r = indexedDB.open('golf', 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('rounds', { keyPath: 'id' });
      r.result.createObjectStore('kv');
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
const done = (tx) => new Promise((ok, no) => { tx.oncomplete = ok; tx.onerror = tx.onabort = () => no(tx.error); });
const get = (req) => new Promise((ok, no) => { req.onsuccess = () => ok(req.result); req.onerror = () => no(req.error); });

export async function load() {
  db = await open();
  const tx = db.transaction(['rounds', 'kv']);
  const [rounds, settings] = await Promise.all([get(tx.objectStore('rounds').getAll()), get(tx.objectStore('kv').get('settings'))]);
  return { rounds: rounds.sort((a, b) => b.startedAt - a.startedAt), settings };
}
export function saveRound(round) {
  const tx = db.transaction('rounds', 'readwrite');
  tx.objectStore('rounds').put(round);
  return done(tx);
}
export function deleteRound(id) {
  const tx = db.transaction('rounds', 'readwrite');
  tx.objectStore('rounds').delete(id);
  return done(tx);
}
export function saveSettings(s) {
  const tx = db.transaction('kv', 'readwrite');
  tx.objectStore('kv').put(s, 'settings');
  return done(tx);
}
/** Adds backed-up rounds to what is here; a round with the same id is replaced. */
export function restore(rounds, settings) {
  const tx = db.transaction(['rounds', 'kv'], 'readwrite');
  for (const r of rounds) tx.objectStore('rounds').put(r);
  if (settings) tx.objectStore('kv').put(settings, 'settings');
  return done(tx);
}
/** Ask the phone not to clear our data when it runs low on space. */
export const keep = () => navigator.storage?.persist?.().catch(() => false);
