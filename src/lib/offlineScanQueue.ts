export interface QueuedOfflineScan {
  id?: number;
  token: string;
  scannedAtMs: number;
}

const DB_NAME = "kamar-taj-offline-db";
const STORE_NAME = "scan_queue";
const DB_VERSION = 1;

// Opens the IndexedDB database and creates the scan_queue object store if needed.
function openQueueDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, {
          keyPath: "id",
          autoIncrement: true,
        });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

// Saves a scanned QR token and device timestamp to IndexedDB while offline.
export async function enqueueOfflineScan(
  token: string,
  scannedAtMs: number
): Promise<void> {
  const db = await openQueueDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      store.add({ token, scannedAtMs });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

// Returns all offline-queued scans in insertion order.
export async function getQueuedScans(): Promise<QueuedOfflineScan[]> {
  const db = await openQueueDb();
  try {
    return await new Promise<QueuedOfflineScan[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const request = store.getAll();
      request.onsuccess = () =>
        resolve((request.result as QueuedOfflineScan[]) ?? []);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

// Deletes synced scan records from IndexedDB by their auto-incremented IDs.
export async function removeQueuedScans(ids: number[]): Promise<void> {
  if (ids.length === 0) {
    return;
  }

  const db = await openQueueDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      for (const id of ids) {
        store.delete(id);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

// Counts how many offline scans are currently waiting in IndexedDB.
export async function getQueuedScanCount(): Promise<number> {
  const db = await openQueueDb();
  try {
    return await new Promise<number>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const request = store.count();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}
