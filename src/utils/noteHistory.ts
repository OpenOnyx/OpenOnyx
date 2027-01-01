export type Revision = { at: number; text: string };
const MAX_CHARS = 2_500_000;
export function nextRevisions(rows: Revision[], text: string, at = Date.now()) {
  if (text.length > MAX_CHARS) throw new Error("This note is too large for local history.");
  if (rows[0]?.text === text) return rows;
  let total = 0;
  return [{ at, text }, ...rows].slice(0, 25).filter(row => (total += row.text.length) <= MAX_CHARS);
}

export function historyKey(vault: string, path: string) {
  return "openonyx.history:" + JSON.stringify([vault, path]);
}

// Keep the read and replacement in one transaction, including concurrent saves
// from separate windows. A late autosave cannot re-create cleared history.
export function revisions(key: string, op: "read" | "track" | "save" | "forget", text = "") {
  return new Promise<Revision[]>((resolve, reject) => {
    const request = indexedDB.open("openonyx-note-history", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("versions");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction("versions", op === "read" ? "readonly" : "readwrite");
      const store = tx.objectStore("versions");
      const get = store.get(key);
      let rows: Revision[] = [];
      get.onsuccess = () => {
        try {
          rows = get.result ?? [];
          if (op === "forget") { rows = []; store.delete(key); }
          else if (op === "track" || (op === "save" && get.result)) {
            const next = nextRevisions(rows, text);
            if (next !== rows) store.put(next, key);
            rows = next;
          }
        } catch (error) { tx.abort(); reject(error); }
      };
      tx.oncomplete = () => { db.close(); resolve(rows); };
      tx.onabort = () => { db.close(); reject(tx.error ?? new Error("Local history unavailable.")); };
    };
  });
}

export function recordRevision(vault: string | undefined | null, path: string, content: string | { toString(): string }) {
  if (!vault || !/\.md$/i.test(path)) return;
  const key = historyKey(vault, path);
  try {
    if (localStorage.getItem(key) === "on") {
      void revisions(key, "save", content.toString()).catch(() => {
        window.dispatchEvent(new CustomEvent("oo:history-error", {detail: key}));
      });
    }
  } catch { /* A history failure must never block a disk save. */ }
}

// Keep long lines and large revisions out of the quadratic word differ.
export function diffIsSmall(left: string, right: string) {
  if (left.length + right.length > 80000) return false;
  const a = left.split("\n"), b = right.split("\n");
  return a.length * b.length <= 300000 && !a.some(l => l.length > 600) && !b.some(l => l.length > 600);
}
