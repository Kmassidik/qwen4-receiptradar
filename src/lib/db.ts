import type { Receipt, ReceiptItem, ReceiptDeadline, StorePolicy } from './types';

const DB_NAME = 'receiptradar';
const DB_VERSION = 1;

export const STORE_RECEIPTS = 'receipts';
export const STORE_ITEMS = 'items';
export const STORE_DEADLINES = 'deadlines';
export const STORE_PHOTOS = 'photos';
export const STORE_POLICIES = 'policies';

let dbPromise: Promise<IDBDatabase> | null = null;

export function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  const { promise, resolve, reject } = Promise.withResolvers<IDBDatabase>();
  const req = indexedDB.open(DB_NAME, DB_VERSION);
  req.onupgradeneeded = () => {
    const db = req.result;
    if (!db.objectStoreNames.contains(STORE_RECEIPTS)) {
      const store = db.createObjectStore(STORE_RECEIPTS, { keyPath: 'id' });
      store.createIndex('purchaseDate', 'purchaseDate');
      store.createIndex('storeName', 'storeName');
    }
    if (!db.objectStoreNames.contains(STORE_ITEMS)) {
      const store = db.createObjectStore(STORE_ITEMS, { keyPath: 'id' });
      store.createIndex('receiptId', 'receiptId');
    }
    if (!db.objectStoreNames.contains(STORE_DEADLINES)) {
      const store = db.createObjectStore(STORE_DEADLINES, { keyPath: 'id' });
      store.createIndex('receiptId', 'receiptId');
      store.createIndex('endsOn', 'endsOn');
    }
    if (!db.objectStoreNames.contains(STORE_PHOTOS)) {
      db.createObjectStore(STORE_PHOTOS, { keyPath: 'id' });
    }
    if (!db.objectStoreNames.contains(STORE_POLICIES)) {
      db.createObjectStore(STORE_POLICIES, { keyPath: 'storeKey' });
    }
  };
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
  dbPromise = promise;
  return promise;
}

/** Test hook: drop the cached connection so a fresh DB can be opened. */
export function resetDbCache(): void {
  dbPromise = null;
}

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  const { promise, resolve, reject } = Promise.withResolvers<T>();
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
  return promise;
}

/** Run a readwrite transaction; resolves when the transaction commits. */
async function tx<T>(db: IDBDatabase, stores: string[], fn: (t: IDBTransaction) => Promise<T> | T): Promise<T> {
  const t = db.transaction(stores, 'readwrite');
  const result = await fn(t);
  await new Promise<void>((resolve, reject) => {
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
  return result;
}

// ---- receipts ----

export async function putReceipt(db: IDBDatabase, receipt: Receipt): Promise<void> {
  await tx(db, [STORE_RECEIPTS], (t) => reqToPromise(t.objectStore(STORE_RECEIPTS).put(receipt)));
}

export async function getReceipt(db: IDBDatabase, id: string): Promise<Receipt | undefined> {
  return reqToPromise(db.transaction(STORE_RECEIPTS, 'readonly').objectStore(STORE_RECEIPTS).get(id));
}

export async function getAllReceipts(db: IDBDatabase): Promise<Receipt[]> {
  return reqToPromise(db.transaction(STORE_RECEIPTS, 'readonly').objectStore(STORE_RECEIPTS).getAll());
}

export async function deleteReceipt(db: IDBDatabase, id: string): Promise<void> {
  await tx(db, [STORE_RECEIPTS, STORE_ITEMS, STORE_DEADLINES], async (t) => {
    await reqToPromise(t.objectStore(STORE_RECEIPTS).delete(id));
    await deleteAllWhere(t, STORE_ITEMS, 'receiptId', id);
    await deleteAllWhere(t, STORE_DEADLINES, 'receiptId', id);
  });
}

async function deleteAllWhere(t: IDBTransaction, store: string, index: string, value: string): Promise<void> {
  const idx = t.objectStore(store).index(index);
  const keys = await reqToPromise(idx.getAllKeys(value));
  for (const key of keys) {
    await reqToPromise(t.objectStore(store).delete(key));
  }
}

// ---- items ----

export async function putItem(db: IDBDatabase, item: ReceiptItem): Promise<void> {
  await tx(db, [STORE_ITEMS], (t) => reqToPromise(t.objectStore(STORE_ITEMS).put(item)));
}

export async function getItemsForReceipt(db: IDBDatabase, receiptId: string): Promise<ReceiptItem[]> {
  return reqToPromise(db.transaction(STORE_ITEMS, 'readonly').objectStore(STORE_ITEMS).index('receiptId').getAll(receiptId));
}

// ---- deadlines ----

export async function putDeadline(db: IDBDatabase, deadline: ReceiptDeadline): Promise<void> {
  await tx(db, [STORE_DEADLINES], (t) => reqToPromise(t.objectStore(STORE_DEADLINES).put(deadline)));
}

export async function getDeadlinesForReceipt(db: IDBDatabase, receiptId: string): Promise<ReceiptDeadline[]> {
  return reqToPromise(db.transaction(STORE_DEADLINES, 'readonly').objectStore(STORE_DEADLINES).index('receiptId').getAll(receiptId));
}

export async function getAllDeadlines(db: IDBDatabase): Promise<ReceiptDeadline[]> {
  return reqToPromise(db.transaction(STORE_DEADLINES, 'readonly').objectStore(STORE_DEADLINES).getAll());
}

// ---- photos ----

export interface PhotoRecord {
  id: string;
  blob: Blob;
  thumbnail: Blob;
  createdAt: string;
}

export async function putPhoto(db: IDBDatabase, record: PhotoRecord): Promise<void> {
  await tx(db, [STORE_PHOTOS], (t) => reqToPromise(t.objectStore(STORE_PHOTOS).put(record)));
}

export async function getPhoto(db: IDBDatabase, id: string): Promise<PhotoRecord | undefined> {
  return reqToPromise(db.transaction(STORE_PHOTOS, 'readonly').objectStore(STORE_PHOTOS).get(id));
}

export async function deletePhoto(db: IDBDatabase, id: string): Promise<void> {
  await tx(db, [STORE_PHOTOS], (t) => reqToPromise(t.objectStore(STORE_PHOTOS).delete(id)));
}

// ---- store policies (bundled table, synced on open) ----

export async function putPolicy(db: IDBDatabase, policy: StorePolicy): Promise<void> {
  await tx(db, [STORE_POLICIES], (t) => reqToPromise(t.objectStore(STORE_POLICIES).put(policy)));
}

export async function getAllPolicies(db: IDBDatabase): Promise<StorePolicy[]> {
  return reqToPromise(db.transaction(STORE_POLICIES, 'readonly').objectStore(STORE_POLICIES).getAll());
}