/* Persistencia local con IndexedDB.
   Stores: drafts (borradores), jobs (trabajos guardados), photos (fotos como Blob), meta (clave/valor).
   Las actualizaciones de la app nunca borran estos datos: el esquema solo se amplía. */
(function () {
  const DB_NAME = (self.APP_CONFIG && self.APP_CONFIG.dbName) || 'irrisur-telemetria';
  const DB_VERSION = 1;
  let dbp = null;

  function open() {
    if (dbp) return dbp;
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('drafts')) db.createObjectStore('drafts', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('jobs')) {
          const s = db.createObjectStore('jobs', { keyPath: 'id' });
          s.createIndex('status', 'status');
        }
        if (!db.objectStoreNames.contains('photos')) db.createObjectStore('photos', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('La base local está bloqueada por otra pestaña.'));
    });
    return dbp;
  }

  async function tx(store, mode, fn) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const t = db.transaction(store, mode);
      const s = t.objectStore(store);
      let result;
      Promise.resolve(fn(s)).then(r => { result = r; });
      t.oncomplete = () => resolve(result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  }
  const wrap = req => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });

  self.DB = {
    open,
    get: (store, key) => tx(store, 'readonly', s => wrap(s.get(key))),
    put: (store, value, key) => tx(store, 'readwrite', s => wrap(key === undefined ? s.put(value) : s.put(value, key))),
    del: (store, key) => tx(store, 'readwrite', s => wrap(s.delete(key))),
    all: (store) => tx(store, 'readonly', s => wrap(s.getAll())),
    meta: {
      get: k => self.DB.get('meta', k),
      set: (k, v) => self.DB.put('meta', v, k)
    }
  };
})();
