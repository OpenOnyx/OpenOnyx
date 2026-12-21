import { useEffect, useMemo, useRef, useState } from "react";
import type { CanvasNode } from "../../types/canvas";

const FILE_PREVIEW_BUDGET = 8;
const SELECTED_PREVIEW_BUDGET = 2;
const PREVIEWS_PER_FRAME = 2;

/** Formatting is useful only when the card's text is large enough to read. */
export function selectCanvasPreviews(
  nodes: CanvasNode[],
  selected: ReadonlySet<string>,
  zoom: number,
  center: { x: number; y: number },
  suspended: boolean,
): ReadonlySet<string> {
  const isMarkdown = (node: CanvasNode) => node.type === "text"
    ? typeof node.text === "string" && node.text.length > 0
    : node.type === "file" && typeof node.file === "string" && node.file.toLowerCase().endsWith(".md");
  const ids = new Set<string>();
  for (const node of nodes) {
    if (ids.size >= SELECTED_PREVIEW_BUDGET) break;
    if (selected.has(node.id) && isMarkdown(node)) ids.add(node.id);
  }
  const byDistance = (a: CanvasNode, b: CanvasNode) =>
    Math.abs(a.x + a.width / 2 - center.x) + Math.abs(a.y + a.height / 2 - center.y)
    - Math.abs(b.x + b.width / 2 - center.x) - Math.abs(b.y + b.height / 2 - center.y);
  const candidates = nodes.filter(node => {
    if (ids.has(node.id) || !isMarkdown(node)) return false;
    if (node.type === "text") return zoom >= 0.55 && node.width * zoom >= 120 && node.height * zoom >= 70;
    return !suspended && zoom >= 1.05 && node.width * zoom >= 240 && node.height * zoom >= 140;
  }).sort(byDistance);
  let files = nodes.filter(node => node.type === "file" && ids.has(node.id)).length;
  for (const node of candidates) {
    if (node.type === "file") {
      if (files >= FILE_PREVIEW_BUDGET) continue;
      files++;
    }
    ids.add(node.id);
  }
  return ids;
}

/** Admit a small amount of Markdown work per display frame, never all cards at once. */
export function useCanvasPreviews(scope: string, candidates: ReadonlySet<string>, paused: boolean): ReadonlySet<string> {
  const [rendered, setRendered] = useState(() => ({ scope, ids: new Set<string>() }));
  const latest = useRef(rendered);
  useEffect(() => {
    const previous = latest.current;
    const ids = new Set(previous.scope === scope ? [...previous.ids].filter(id => candidates.has(id)) : []);
    const publish = () => {
      const next = { scope, ids: new Set(ids) };
      latest.current = next;
      setRendered(next);
    };
    if (previous.scope !== scope || ids.size !== previous.ids.size) publish();
    const pending = [...candidates].filter(id => !ids.has(id));
    let frame: number | undefined;
    let offset = 0;
    const admit = () => {
      for (let count = 0; count < PREVIEWS_PER_FRAME && offset < pending.length; count++) {
        ids.add(pending[offset++]);
      }
      publish();
      if (offset < pending.length) frame = requestAnimationFrame(admit);
    };
    if (!paused && pending.length) frame = requestAnimationFrame(admit);
    return () => { if (frame !== undefined) cancelAnimationFrame(frame); };
  }, [scope, candidates, paused]);
  return useMemo(() => new Set(rendered.scope === scope
    ? [...rendered.ids].filter(id => candidates.has(id)) : []), [rendered, scope, candidates]);
}
