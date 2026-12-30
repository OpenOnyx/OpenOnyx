import { useCallback, useEffect, useRef, useState } from "react";
import type React from "react";
import { readStudioPreference, writeStudioPreference } from "../utils/studioTools";
import { createFrameTask } from "../utils/frameTask";

export interface PanelGeometry {
  x: number;
  y: number;
  width: number;
  height: number;
}

type Edge = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";
const MARGIN = 12;
const TOP = 62;
const BOTTOM = 60;
let frontPanel = 3100;

// The Library shares the bottom of the workspace with the 62px dock.
// Keep an 8px gap above its 36px compact or 8px regular bottom inset.
function panelViewportHeight(id: string) {
  if (id !== "library") return window.innerHeight;
  const reserved = 62 + 8 + (window.innerWidth <= 1050 ? 36 : 8);
  return window.innerHeight - (reserved - BOTTOM);
}

export function clampPanelGeometry(
  value: PanelGeometry,
  viewportWidth: number,
  viewportHeight: number,
  minWidth = 300,
  minHeight = 240,
): PanelGeometry {
  const safe = {
    x: Number.isFinite(value?.x) ? value.x : MARGIN,
    y: Number.isFinite(value?.y) ? value.y : TOP,
    width: Number.isFinite(value?.width) ? value.width : minWidth,
    height: Number.isFinite(value?.height) ? value.height : minHeight,
  };
  const margin = viewportWidth > MARGIN * 2 ? MARGIN : 0;
  const top = viewportHeight > TOP + BOTTOM ? TOP : 0;
  const bottom = viewportHeight > TOP + BOTTOM ? BOTTOM : 0;
  const availableWidth = Math.max(1, viewportWidth - margin * 2);
  const availableHeight = Math.max(1, viewportHeight - top - bottom);
  const width = Math.min(Math.max(Math.min(minWidth, availableWidth), safe.width), availableWidth);
  const height = Math.min(Math.max(Math.min(minHeight, availableHeight), safe.height), availableHeight);
  return {
    x: Math.max(0, Math.min(Math.max(margin, safe.x), viewportWidth - width - margin)),
    y: Math.max(0, Math.min(Math.max(top, safe.y), viewportHeight - height - bottom)),
    width,
    height,
  };
}

export function useFloatingPanel(
  id: string,
  side: "left" | "right",
  minWidth = 300,
  minHeight = 240,
) {
  const [geometry, setGeometry] = useState<PanelGeometry>(() => {
    const fallback = {
      x: side === "left" ? 20 : window.innerWidth - 434,
      y: window.innerHeight - (side === "left" ? 430 : 510),
      width: id === "library" ? 312 : side === "left" ? 340 : 410,
      height: side === "left" ? 370 : 420,
    };
    return clampPanelGeometry(
      readStudioPreference<PanelGeometry>(`panel.${id}`, fallback),
      window.innerWidth,
      panelViewportHeight(id),
      minWidth,
      minHeight,
    );
  });
  const geometryRef = useRef(geometry);
  const elementRef = useRef<HTMLElement | null>(null);
  const draggingRef = useRef(false);
  const cancelDragRef = useRef<(() => void) | null>(null);
  const [zIndex, setZIndex] = useState(() => ++frontPanel);
  if (!draggingRef.current) geometryRef.current = geometry;

  const attach = (element: HTMLElement | null) => { elementRef.current = element; };
  const paint = (next: PanelGeometry) => {
    geometryRef.current = next;
    const element = elementRef.current;
    if (!element?.classList.contains("is-floating")) return;
    element.style.left = `${next.x}px`;
    element.style.top = `${next.y}px`;
    element.style.width = `${next.width}px`;
    element.style.height = `${next.height}px`;
  };
  const bringToFront = useCallback(() => {
    setZIndex((current) => (current === frontPanel ? current : ++frontPanel));
  }, []);

  useEffect(() => { writeStudioPreference(`panel.${id}`, geometry); }, [geometry, id]);
  useEffect(() => () => cancelDragRef.current?.(), []);
  useEffect(() => {
    const onResize = () => {
      cancelDragRef.current?.();
      const next = clampPanelGeometry(
        geometryRef.current,
        window.innerWidth,
        panelViewportHeight(id),
        minWidth,
        minHeight,
      );
      paint(next);
      setGeometry(next);
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [id, minWidth, minHeight]);

  const start = (event: React.PointerEvent<HTMLElement>, edge?: Edge) => {
    if (event.button !== 0) return;
    if (!edge && (event.target as HTMLElement).closest(
      "button, input, textarea, select, a, [contenteditable], [data-panel-no-drag]",
    )) return;
    event.preventDefault();
    cancelDragRef.current?.();
    draggingRef.current = true;
    bringToFront();
    const original = geometryRef.current;
    const startX = event.clientX;
    const startY = event.clientY;
    const pointerId = event.pointerId;
    const dragHandle = event.currentTarget as HTMLElement | null;
    const viewportWidth = window.innerWidth;
    const viewportHeight = panelViewportHeight(id);
    const isMoveDrag = !edge;
    const panelElement = elementRef.current;
    if (panelElement?.classList.contains("is-floating")) {
      panelElement.classList.add("is-dragging");
      if (edge) panelElement.classList.add("is-resizing");
    }
    document.documentElement.setAttribute("data-floating-panel-dragging", "true");
    try {
      dragHandle?.setPointerCapture?.(pointerId);
    } catch {
      // Synthetic pointer events in tests or detached handles may not have an active pointer id.
    }

    const paintMove = (next: PanelGeometry) => {
      geometryRef.current = next;
      const element = elementRef.current;
      if (!element?.classList.contains("is-floating")) return;
      const offsetX = next.x - original.x;
      const offsetY = next.y - original.y;
      element.style.transform = offsetX === 0 && offsetY === 0
        ? "translate3d(0, 0, 0)"
        : `translate3d(${offsetX}px, ${offsetY}px, 0)`;
    };
    const frame = createFrameTask(isMoveDrag ? paintMove : paint);
    const matchesPointer = (pointer: PointerEvent) => pointer.pointerId === pointerId;

    const move = (pointer: PointerEvent) => {
      if (!matchesPointer(pointer)) return;
      const dx = pointer.clientX - startX;
      const dy = pointer.clientY - startY;
      if (isMoveDrag) {
        frame.schedule(clampPanelGeometry(
          { ...original, x: original.x + dx, y: original.y + dy },
          viewportWidth, viewportHeight, minWidth, minHeight,
        ));
        return;
      }

      const minW = Math.max(1, Math.min(minWidth, viewportWidth - MARGIN * 2));
      const minH = Math.max(1, Math.min(minHeight, viewportHeight - TOP - BOTTOM));
      const x = edge.includes("w")
        ? Math.min(original.x + original.width - minW, Math.max(MARGIN, original.x + dx))
        : original.x;
      const y = edge.includes("n")
        ? Math.min(original.y + original.height - minH, Math.max(TOP, original.y + dy))
        : original.y;
      const width = edge.includes("w")
        ? original.width + original.x - x
        : edge.includes("e")
          ? Math.max(minW, Math.min(original.width + dx, viewportWidth - original.x - MARGIN))
          : original.width;
      const height = edge.includes("n")
        ? original.height + original.y - y
        : edge.includes("s")
          ? Math.max(minH, Math.min(original.height + dy, viewportHeight - original.y - BOTTOM))
          : original.height;
      frame.schedule(clampPanelGeometry(
        { x, y, width, height },
        viewportWidth, viewportHeight, minWidth, minHeight,
      ));
    };
    const cleanup = () => {
      frame.cancel();
      draggingRef.current = false;
      const element = elementRef.current;
      if (element) {
        element.style.transform = "";
        element.classList.remove("is-dragging", "is-resizing");
      }
      document.documentElement.removeAttribute("data-floating-panel-dragging");
      try {
        if (dragHandle?.hasPointerCapture?.(pointerId)) {
          dragHandle.releasePointerCapture(pointerId);
        }
      } catch {
        // Ignore release errors when element has already been detached.
      }
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
      window.removeEventListener("blur", stop);
      cancelDragRef.current = null;
    };
    const stop = (pointer: Event) => {
      if (pointer.type !== "blur" && !matchesPointer(pointer as PointerEvent)) return;
      frame.flush();
      cleanup();
      paint(geometryRef.current);
      setGeometry({ ...geometryRef.current });
    };
    cancelDragRef.current = cleanup;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
    window.addEventListener("blur", stop);
  };

  const onHeaderKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (event.target !== event.currentTarget || !event.altKey ||
        !["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    bringToFront();
    const step = event.shiftKey ? 20 : 10;
    const dx = event.key === "ArrowRight" ? step : event.key === "ArrowLeft" ? -step : 0;
    const dy = event.key === "ArrowDown" ? step : event.key === "ArrowUp" ? -step : 0;
    setGeometry(current => clampPanelGeometry(
      event.shiftKey
        ? { ...current, width: current.width + dx, height: current.height + dy }
        : { ...current, x: current.x + dx, y: current.y + dy },
      window.innerWidth, panelViewportHeight(id), minWidth, minHeight,
    ));
  };

  return { geometry, zIndex, attach, bringToFront, start, onHeaderKeyDown };
}

export function PanelResizeHandles({ onStart }: {
  onStart: (event: React.PointerEvent<HTMLElement>, edge: Edge) => void;
}) {
  const edges: Edge[] = ["n", "s", "e", "w", "ne", "nw", "se", "sw"];
  return <>
    {edges.map(edge => <div
      key={edge}
      className={`studio-panel-resize studio-panel-resize-${edge}`}
      aria-hidden="true"
      onPointerDown={event => onStart(event, edge)}
    />)}
    <span className="studio-panel-resize-affordance" aria-hidden="true" />
  </>;
}
