const DB_NAME = "vanta-chess";
const DB_VERSION = 1;
export const GAMES_STORE = "games";

let dbPromise: Promise<IDBDatabase> | null = null;

/** Abre (e migra, se necessário) o banco IndexedDB. A conexão é reutilizada. */
export function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined")
    return Promise.reject(new Error("IndexedDB indisponível neste navegador."));
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(GAMES_STORE)) {
        const store = db.createObjectStore(GAMES_STORE, { keyPath: "id" });
        store.createIndex("createdAt", "createdAt");
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error ?? new Error("Falha ao abrir o banco de dados."));
    };
    req.onblocked = () => {
      dbPromise = null;
      reject(new Error("O banco de dados está bloqueado por outra aba."));
    };
  });
  return dbPromise;
}

export async function withStore<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openDb();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(GAMES_STORE, mode);
    const req = run(tx.objectStore(GAMES_STORE));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = () => reject(tx.error ?? new Error("Falha na transação."));
    tx.onabort = () => reject(tx.error ?? new Error("Transação abortada."));
  });
}

export async function deleteDatabase(): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  try {
    (await dbPromise)?.close();
  } catch {
    /* já fechado */
  }
  dbPromise = null;
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => resolve();
  });
}
