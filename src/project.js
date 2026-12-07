// Local project storage (IndexedDB). Nothing leaves the device.
//  - 'projects' store: metadata (name, file info, stats, camera state, timestamps)
//  - 'files' store:    the original model file as a Blob, keyed by project id

const DB_NAME = 'rigging-studio';
const DB_VERSION = 1;
const LAST_KEY = 'rs.lastProjectId';

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('files')) db.createObjectStore('files', { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function tx(db, stores, mode, fn) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(stores, mode);
    let result;
    transaction.oncomplete = () => resolve(result);
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
    result = fn(transaction);
  });
}

function req2promise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function createProjectStore() {
  let dbPromise = null;
  const db = () => (dbPromise ||= openDb());

  function newId() {
    if (crypto?.randomUUID) return crypto.randomUUID();
    return `p_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  }

  return {
    async create({ name, file, stats, cameraState = null }) {
      const id = newId();
      const now = Date.now();
      const meta = {
        id,
        name,
        fileName: file.name,
        fileType: file.type || '',
        fileSize: file.size,
        stats,
        cameraState,
        createdAt: now,
        updatedAt: now
      };
      const database = await db();
      await tx(database, ['projects', 'files'], 'readwrite', (t) => {
        t.objectStore('projects').put(meta);
        t.objectStore('files').put({ id, blob: file });
      });
      localStorage.setItem(LAST_KEY, id);
      return meta;
    },

    async list() {
      const database = await db();
      const all = await req2promise(database.transaction('projects').objectStore('projects').getAll());
      return all.sort((a, b) => b.updatedAt - a.updatedAt);
    },

    async getMeta(id) {
      const database = await db();
      return (await req2promise(database.transaction('projects').objectStore('projects').get(id))) || null;
    },

    // Returns a File reconstructed from the stored blob, or null.
    async getFile(id) {
      const database = await db();
      const rec = await req2promise(database.transaction('files').objectStore('files').get(id));
      if (!rec) return null;
      const meta = await this.getMeta(id);
      return new File([rec.blob], meta?.fileName || 'model', { type: rec.blob.type });
    },

    async update(id, patch) {
      const database = await db();
      const meta = await this.getMeta(id);
      if (!meta) return null;
      const next = { ...meta, ...patch, updatedAt: Date.now() };
      await tx(database, ['projects'], 'readwrite', (t) => {
        t.objectStore('projects').put(next);
      });
      return next;
    },

    async remove(id) {
      const database = await db();
      await tx(database, ['projects', 'files'], 'readwrite', (t) => {
        t.objectStore('projects').delete(id);
        t.objectStore('files').delete(id);
      });
      if (localStorage.getItem(LAST_KEY) === id) localStorage.removeItem(LAST_KEY);
    },

    getLastProjectId() {
      return localStorage.getItem(LAST_KEY);
    },

    setLastProjectId(id) {
      if (id) localStorage.setItem(LAST_KEY, id);
      else localStorage.removeItem(LAST_KEY);
    }
  };
}
