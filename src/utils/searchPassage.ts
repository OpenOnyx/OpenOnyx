import type { SearchResult } from "../types";

export interface SearchTarget {
  query: string;
  approximate?: readonly [number, number];
}

export function searchTarget(query: string, matches: SearchResult["matches"]): SearchTarget {
  // Fuse returns multiple runs in document coordinates, while the supplied
  // result snippet is just the first 200 characters of the file.
  let approximate: SearchTarget["approximate"];
  for (const match of matches) {
    if (match.key !== "content") continue;
    for (const range of match.indices) {
      if (range[1] > range[0] && (!approximate || range[1] - range[0] > approximate[1] - approximate[0])) {
        approximate = range;
      }
    }
  }
  return { query: query.trim(), approximate };
}

export function searchPassage(source: string, target: SearchTarget) {
  const { query, approximate } = target;
  if (!query) return;
  const literal = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i").exec(source);
  const offset = literal?.index ?? approximate?.[0];
  if (offset === undefined || offset < 0 || offset >= source.length) return;
  const phrase = literal?.[0] ?? source.slice(offset, Math.min(approximate![1] + 1, offset + 100));
  if (!phrase.trim()) return;
  let line = 1;
  for (let i = 0; i < offset; i++) {
    if (source[i] === "\n" || (source[i] === "\r" && source[i + 1] !== "\n")) line++;
  }
  return { offset, phrase, line };
}

// A result can target an already mounted editor or a new pane still loading
// its document. Only the intended tab may consume the latest request.
let pending: { id: string; path: string; target: SearchTarget; expires: number } | undefined;
export const SEARCH_PASSAGE_EVENT = "studio:search-passage";

export function requestSearchPassage(id: string, path: string, target: SearchTarget) {
  if (!target || typeof target.query !== "string" || !target.query.trim()) return;
  pending = { id, path, target, expires: Date.now() + 15000 };
  document.dispatchEvent(new Event(SEARCH_PASSAGE_EVENT));
}

export function takeSearchPassage(id: string, path: string) {
  if (pending?.id !== id || pending.path !== path) return;
  const request = pending;
  pending = undefined;
  if (request.expires > Date.now()) return request.target;
}
