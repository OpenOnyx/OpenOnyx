import * as Y from "yjs";

// Yjs emits paths relative to the observed collection. Reuse immutable React
// snapshots for untouched cards, including their text and nested point arrays.
export function canvasSnapshots<T>(collection: Y.Map<unknown>) {
  const cache = new Map<string, T>();
  return (events: Y.YEvent<any>[] = []) => {
    for (const event of events) {
      if (event.target === collection) {
        event.changes.keys.forEach((_, id) => cache.delete(id));
      } else {
        cache.delete(String(event.path[0]));
      }
    }
    const result: T[] = [];
    collection.forEach((value, id) => {
      if (!(value instanceof Y.Map)) return;
      if (!cache.has(id)) cache.set(id, value.toJSON() as T);
      result.push(cache.get(id)!);
    });
    return result;
  };
}
