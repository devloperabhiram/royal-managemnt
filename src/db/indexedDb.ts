// Real Client-Side IndexedDB Engine for Grand Royale PMS
const DB_NAME = 'GrandRoyalePMS_IDB';
const DB_VERSION = 1;
const STORES = ['rooms', 'reservations', 'transactions', 'sync_meta'] as const;

export type IdbStoreName = (typeof STORES)[number];

function openIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('rooms')) db.createObjectStore('rooms', { keyPath: 'number' });
      if (!db.objectStoreNames.contains('reservations')) db.createObjectStore('reservations', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('transactions')) db.createObjectStore('transactions', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('sync_meta')) db.createObjectStore('sync_meta', { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function syncSnapshotToIndexedDb(payload: {
  rooms?: unknown[];
  reservations?: unknown[];
  transactions?: unknown[];
}): Promise<{ rooms: number; reservations: number; transactions: number; syncedAt: string }> {
  const db = await openIdb();
  const syncedAt = new Date().toISOString();

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(['rooms', 'reservations', 'transactions', 'sync_meta'], 'readwrite');
    if (payload.rooms) {
      const s = tx.objectStore('rooms');
      s.clear();
      for (const r of payload.rooms) s.put(r);
    }
    if (payload.reservations) {
      const s = tx.objectStore('reservations');
      s.clear();
      for (const r of payload.reservations) s.put(r);
    }
    if (payload.transactions) {
      const s = tx.objectStore('transactions');
      s.clear();
      for (const t of payload.transactions) s.put(t);
    }
    tx.objectStore('sync_meta').put({ key: 'last_sync', syncedAt });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });

  db.close();
  return {
    rooms: payload.rooms?.length || 0,
    reservations: payload.reservations?.length || 0,
    transactions: payload.transactions?.length || 0,
    syncedAt,
  };
}

export async function getIndexedDbStats(): Promise<{
  dbName: string;
  rooms: number;
  reservations: number;
  transactions: number;
  lastSync: string | null;
}> {
  const db = await openIdb();
  const countStore = (name: IdbStoreName) =>
    new Promise<number>((resolve, reject) => {
      const tx = db.transaction(name, 'readonly');
      const req = tx.objectStore(name).count();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });

  const lastSync = await new Promise<string | null>((resolve) => {
    const tx = db.transaction('sync_meta', 'readonly');
    const req = tx.objectStore('sync_meta').get('last_sync');
    req.onsuccess = () => resolve((req.result as { syncedAt?: string } | undefined)?.syncedAt || null);
    req.onerror = () => resolve(null);
  });

  const [rooms, reservations, transactions] = await Promise.all([
    countStore('rooms'),
    countStore('reservations'),
    countStore('transactions'),
  ]);

  db.close();
  return { dbName: DB_NAME, rooms, reservations, transactions, lastSync };
}

export async function clearIndexedDbCache(): Promise<void> {
  const db = await openIdb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(['rooms', 'reservations', 'transactions', 'sync_meta'], 'readwrite');
    for (const s of STORES) tx.objectStore(s).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}
