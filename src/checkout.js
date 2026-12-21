import { uuid } from "./api";

// One guest per origin and one immutable draft per server checkout.
// Never replace a pending draft, even if another tab submits first.
export async function stored(key, initial) {
  const db = await new Promise((resolve, reject) => {
    const open = indexedDB.open("stride-v2", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("drafts");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => resolve(open.result);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction("drafts", "readwrite");
      const store = tx.objectStore("drafts");
      const read = store.get(key);
      let value;
      read.onsuccess = () => {
        value = read.result;
        if (!value && initial) {
          value = key === "guest" ? uuid() : { key: uuid(), payload: initial };
          store.add(value, key);
        }
      };
      tx.oncomplete = () => resolve(value);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
