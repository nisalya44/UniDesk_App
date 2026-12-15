// Where OCR results are kept: IndexedDB, one record per page of each PDF. Derived data, so it is not part of backups.
const DB = 'unidesk-pdf-ocr', STORE = 'pages';
const keyOf = (file, n) => `${file}\u0000${String(n).padStart(6, '0')}`;
const mine = file => k => typeof k === 'string' && k.startsWith(file + '\u0000');

export function createStore(idb = globalThis.indexedDB) {
  let opening = null;
  const open = () => opening ||= new Promise((resolve, reject) => {
    if (!idb) return reject(new Error('Storage is not available'));
    const req = idb.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { opening = null; reject(req.error || new Error('Storage could not be opened')); };
  });
  const run = async (mode, fn) => {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode), req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req?.result);
      tx.onabort = tx.onerror = () => reject(tx.error || new Error('Storage failed'));
    });
  };
  return {
    put: (file, n, record) => run('readwrite', s => s.put(record, keyOf(file, n))).then(() => undefined),
    get: async (file, n) => (await run('readonly', s => s.get(keyOf(file, n)))) ?? null,
    /** Page numbers that have a record. */
    pages: async file => ((await run('readonly', s => s.getAllKeys())) || []).filter(mine(file)).map(k => +k.slice(file.length + 1)).sort((a, b) => a - b),
    /** Forgets every record of one PDF. */
    clear: file => run('readwrite', s => { const r = s.getAllKeys(); r.onsuccess = () => r.result.filter(mine(file)).forEach(k => s.delete(k)); return r; }).then(() => undefined),
  };
}
