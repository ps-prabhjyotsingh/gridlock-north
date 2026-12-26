import type { SaveFile } from '@gridlock/contracts';

const DATABASE = 'gridlock-north';
const STORE = 'saves';
const VERSION = 1;

/** Records of one kind, each under a key: IndexedDB in the browser, a Map in tests. */
export interface KeyedStore<T> {
  get(key: string): Promise<unknown>;
  put(key: string, value: T): Promise<void>;
  delete(key: string): Promise<void>;
  /**
   * Reads the record and writes what `next` makes of it, as one step that no
   * other tab's read or write can come between; `next` returns null to write
   * nothing. Resolves true if it wrote.
   */
  update(key: string, next: (current: unknown) => T | null): Promise<boolean>;
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, VERSION);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB failed to open'));
  });
}

/**
 * Saves in the browser's IndexedDB, one record per key. The demo town's
 * autosave and a level's progress share the one object store, under
 * different keys (see `levelSaveKey`).
 */
export function indexedDbStore<T = SaveFile>(): KeyedStore<T> {
  let database: Promise<IDBDatabase> | null = null;
  const run = async <R>(
    mode: IDBTransactionMode,
    request: (store: IDBObjectStore) => IDBRequest<R>,
  ): Promise<R> => {
    database ??= open();
    const db = await database;
    return new Promise<R>((resolve, reject) => {
      const transaction = db.transaction(STORE, mode);
      const pending = request(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(pending.result);
      transaction.onerror = transaction.onabort = () =>
        reject(transaction.error ?? new Error('IndexedDB transaction failed'));
    });
  };
  return {
    get: (key) => run('readonly', (store) => store.get(key)),
    put: async (key, value) => {
      await run('readwrite', (store) => store.put(value, key));
    },
    delete: async (key) => {
      await run('readwrite', (store) => store.delete(key));
    },
    // One readwrite transaction: IndexedDB runs transactions over the same
    // store one after another, across tabs, so nothing lands between the read
    // and the write.
    update: async (key, next) => {
      let wrote = false;
      await run('readwrite', (store) => {
        const read = store.get(key);
        read.onsuccess = () => {
          const value = next(read.result);
          if (value === null) return;
          store.put(value, key);
          wrote = true;
        };
        return read;
      });
      return wrote;
    },
  };
}
