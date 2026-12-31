import React, { useLayoutEffect, useRef } from "react";

export function libraryBounds(width: number, bothPinned: boolean) {
  const min = Math.round(Math.min(216, width * 0.36));
  const max = Math.floor(Math.min(width * (bothPinned ? 0.28 : 0.48), width - 355, 960));
  return { min, max: Math.max(min, max) };
}

type Props = { right?: boolean; bothPinned: boolean; onWidth: (width: number | null) => void; onDrag: React.MouseEventHandler<HTMLDivElement> };

/** Keep the accessible range in sync with temporary drag widths and the
 * actual available space without rerendering the whole app on every move. */
export function LibraryResizer({ right = false, bothPinned, onWidth, onDrag }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const range = useRef({ min: 0, max: 0 });

  useLayoutEffect(() => {
    const handle = ref.current!;
    const panel = handle.parentElement!;
    const workspace = panel.closest<HTMLElement>(".studio-app")!;
    function update() {
      if (!workspace.clientWidth) return;
      const { min, max } = libraryBounds(workspace.clientWidth, bothPinned);
      if (range.current.min !== min || range.current.max !== max) {
        range.current = { min, max };
        panel.style.minWidth = min + "px";
        panel.style.maxWidth = max + "px";
        handle.setAttribute("aria-valuemin", String(min));
        handle.setAttribute("aria-valuemax", String(max));
      }
      handle.setAttribute("aria-valuenow", String(panel.offsetWidth));
    }
    update();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(workspace);
    observer?.observe(panel, { box: "border-box" });
    return () => {
      observer?.disconnect();
      panel.style.minWidth = panel.style.maxWidth = "";
      range.current = { min: 0, max: 0 };
    };
  }, [bothPinned]);

  const clamp = (n: number) => Math.max(range.current.min, Math.min(Math.round(n), range.current.max));
  return <div
    ref={ref} className="resizer library-resizer" data-side={right ? "right" : "left"}
    role="separator" aria-label={right ? "Resize note tools" : "Resize Library"} aria-orientation="vertical" tabIndex={0}
    onDoubleClick={() => onWidth(null)}
    onKeyDown={e => {
      const step = (e.shiftKey ? 32 : 8) * (right ? -1 : 1);
      const width = e.currentTarget.parentElement!.offsetWidth;
      const { min, max } = range.current;
      const next = { Home: min, End: max, ArrowLeft: width - step, ArrowRight: width + step };
      if (!Object.prototype.hasOwnProperty.call(next, e.key)) return;
      e.preventDefault();
      e.stopPropagation();
      onWidth(clamp(next[e.key as keyof typeof next]));
    }}
    onMouseDown={onDrag}
    onPointerDown={event => { if (event.pointerType !== "mouse" && event.isPrimary) onDrag(event); }}
  />;
}
