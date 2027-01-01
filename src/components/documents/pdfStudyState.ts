export interface Box { x: number; y: number; w: number; h: number }
export interface Mark { page: number; boxes: Box[] }

export function quotePage(path: string, page: number, text: string) {
  const link = path.split("/").map(encodeURIComponent).join("/");
  const name = path.split("/").pop()!.replace(/[|[\]#<>]/g, " ");
  const quote = text.trim().replace(/\r\n?/g, "\n").replace(/([\\`*_[\]<>])/g, "\\$1").replace(/\n/g, "\n> ");
  return `> ${quote}\n>\n> [[${link}#page=${page}|${name} · p. ${page}]]`;
}

export function pageFromLink(heading?: string) {
  const match = /^page=([1-9]\d{0,6})$/i.exec(heading ?? "");
  return match ? Number(match[1]) : null;
}

export function relativeBox(rect: DOMRectReadOnly, page: DOMRectReadOnly): Box | null {
  const left = Math.max(rect.left, page.left), top = Math.max(rect.top, page.top);
  const width = Math.min(rect.right, page.right) - left, height = Math.min(rect.bottom, page.bottom) - top;
  if (width <= 0 || height <= 0) return null;
  return { x: (left - page.left) / page.width, y: (top - page.top) / page.height, w: width / page.width, h: height / page.height };
}

export function readMarks(key: string): Mark[] {
  try {
    const stored = JSON.parse(localStorage.getItem(key) ?? "[]");
    return stored.filter((m: Mark) => Number.isInteger(m?.page) && Array.isArray(m.boxes) &&
      m.boxes.every(b => [b?.x, b?.y, b?.w, b?.h].every(n => Number.isFinite(n) && n >= 0 && n <= 1)));
  } catch { return []; }
}

export function positionKey(vault: string, path: string) {
  return "openonyx:pdf-page:" + JSON.stringify([vault, path]);
}

// A citation can target an already mounted split or a PDF still loading.
const jumps = new Map<string, number>();
export function requestPage(vault: string, path: string, page: number) {
  const key = positionKey(vault, path);
  jumps.set(key, page);
  window.dispatchEvent(new CustomEvent("openonyx:pdf-jump", { detail: { key, page } }));
  window.setTimeout(() => { if (jumps.get(key) === page) jumps.delete(key); }, 30000);
}

export function getPosition(key: string) {
  if (jumps.has(key)) return { page: jumps.get(key)!, offset: 0 };
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "null");
    if (Number.isInteger(value?.page) && Number.isFinite(value.offset)) return value as { page: number; offset: number };
  } catch { /* Storage may be disabled. */ }
  return { page: 1, offset: 0 };
}
export function consumeJump(key: string) { jumps.delete(key); }
