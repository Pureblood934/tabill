/**
 * db.js — IndexedDB helpers for the offline outbox + draft autosave + cached receipts.
 *
 * Three stores:
 *   outbox    — claims awaiting upload {id, claim, receiptIds, createdAt}
 *   drafts    — current in-progress form  {id='current', claim, updatedAt}
 *   receipts  — base64 of un-uploaded receipt photos {id, dataBase64, mime, fileName}
 */

const DB_NAME = 'tabill';
const DB_VER = 1;
let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('outbox')) {
        db.createObjectStore('outbox', { keyPath: 'id', autoIncrement: true });
      }
      if (!db.objectStoreNames.contains('drafts')) {
        db.createObjectStore('drafts', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('receipts')) {
        db.createObjectStore('receipts', { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx(storeName, mode, fn) {
  return openDb().then(db => new Promise((resolve, reject) => {
    const t = db.transaction(storeName, mode);
    const store = t.objectStore(storeName);
    const result = fn(store);
    t.oncomplete = () => resolve(result && result.__value !== undefined ? result.__value : result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}

function reqAsync(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

// ---------------- Outbox ----------------

export async function enqueueOutbox(entry) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction('outbox', 'readwrite');
    const store = t.objectStore('outbox');
    const req = store.add(Object.assign({ createdAt: Date.now() }, entry));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function listOutbox() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction('outbox', 'readonly');
    const req = t.objectStore('outbox').getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

export async function removeOutbox(id) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction('outbox', 'readwrite');
    t.objectStore('outbox').delete(id);
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
}

// ---------------- Drafts ----------------

export async function saveDraft(claim) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction('drafts', 'readwrite');
    t.objectStore('drafts').put({ id: 'current', claim, updatedAt: Date.now() });
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
}

export async function loadDraft() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction('drafts', 'readonly');
    const req = t.objectStore('drafts').get('current');
    req.onsuccess = () => resolve(req.result ? req.result.claim : null);
    req.onerror = () => reject(req.error);
  });
}

export async function clearDraft() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction('drafts', 'readwrite');
    t.objectStore('drafts').delete('current');
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
}

// ---------------- Receipts ----------------

export async function stashReceipt(rec) {
  const db = await openDb();
  const id = rec.id || ('local-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8));
  return new Promise((resolve, reject) => {
    const t = db.transaction('receipts', 'readwrite');
    t.objectStore('receipts').put(Object.assign({}, rec, { id }));
    t.oncomplete = () => resolve(id);
    t.onerror = () => reject(t.error);
  });
}

export async function getReceipt(id) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction('receipts', 'readonly');
    const req = t.objectStore('receipts').get(id);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

export async function deleteReceipt(id) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction('receipts', 'readwrite');
    t.objectStore('receipts').delete(id);
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
}
