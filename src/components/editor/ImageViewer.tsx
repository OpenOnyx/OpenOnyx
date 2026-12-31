import React, { useLayoutEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Expand, Shrink, Maximize, Minus, Plus, X } from "lucide-react";
import "./ImageViewer.css";

export interface ImageGallery {
  items: Array<{ src: string; alt: string }>;
  index: number;
  opener?: HTMLElement;
}

const fit = { scale: 1, x: 0, y: 0 };
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

export function ImageViewer({ gallery, onClose }: { gallery: ImageGallery; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);
  const [index, setIndex] = useState(gallery.index);
  const [failed, setFailed] = useState(false);
  const [immersive, setImmersive] = useState(false);
  const [transform, setTransform] = useState(fit);
  const { scale, x, y } = transform;
  const { items } = gallery;
  const current = items[index];

  function toggleFullScreen() {
    stage.current?.focus({ preventScroll: true });
    setImmersive(value => !value);
    setTransform(fit);
  }

  function navigate(delta: number) {
    if (items.length < 2) return;
    drag.current = null;
    setFailed(false);
    setTransform(fit);
    setIndex(i => (i + delta + items.length) % items.length);
  }

  function bounded(scale: number, x: number, y: number) {
    if (!image.current || !stage.current || scale <= 1) return { scale, x: 0, y: 0 };
    const dx = Math.max(0, (image.current.offsetWidth * scale - stage.current.clientWidth) / 2);
    const dy = Math.max(0, (image.current.offsetHeight * scale - stage.current.clientHeight) / 2);
    return { scale, x: clamp(x, -dx, dx), y: clamp(y, -dy, dy) };
  }

  function zoom(factor: number, px = 0, py = 0) {
    if (!image.current) return;
    setTransform(prev => {
      const scale = clamp(prev.scale * factor, .5, 8);
      const ratio = scale / prev.scale;
      return bounded(scale, px + (prev.x - px) * ratio, py + (prev.y - py) * ratio);
    });
  }

  useLayoutEffect(() => {
    const el = dialog.current!;
    const region = stage.current!;
    const opener = gallery.opener ?? document.activeElement;
    el.showModal();
    el.querySelector<HTMLButtonElement>('[aria-label="Close image preview"]')?.focus({ preventScroll: true });
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const r = region.getBoundingClientRect();
      const dy = event.deltaY * (event.deltaMode === 1 ? 16 : 1);
      zoom(Math.exp(-clamp(dy, -125, 125) * .002), event.clientX - r.left - r.width / 2, event.clientY - r.top - r.height / 2);
    };
    const resize = () => setTransform(t => bounded(t.scale, t.x, t.y));
    region.addEventListener("wheel", wheel, { passive: false });
    window.addEventListener("resize", resize);
    return () => {
      window.removeEventListener("resize", resize);
      region.removeEventListener("wheel", wheel);
      el.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  function onKeyDown(event: React.KeyboardEvent<HTMLDialogElement>) {
    event.stopPropagation();
    if (event.key === "Tab") {
      event.preventDefault();
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const controls = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
      const i = controls.indexOf(document.activeElement as HTMLButtonElement);
      controls[(i + (event.shiftKey ? -1 : 1) + controls.length) % controls.length]?.focus();
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) { event.preventDefault(); return; }
    switch (event.key) {
      case "Escape": onClose(); break;
      case "f": case "F": if (!event.repeat) toggleFullScreen(); break;
      case "Home": navigate(-index); break;
      case "End": navigate(items.length - 1 - index); break;
      case "ArrowLeft": navigate(-1); break;
      case "ArrowRight": navigate(1); break;
      case "+": case "=": zoom(1.25); break;
      case "-": zoom(.8); break;
      case "0": setTransform(fit); break;
      default: return;
    }
    event.preventDefault();
  }

  return (
    <dialog ref={dialog} className="note-image-viewer" data-immersive={immersive} aria-label="Image preview"
      onCancel={event => { event.preventDefault(); onClose(); }} onKeyDown={onKeyDown}>
      <header>
        <span aria-live="polite">{current.alt || "Image"}</span>
        <button type="button" title="Full screen (F)" aria-label="Full screen"
          aria-pressed={immersive} onClick={toggleFullScreen}>
          {immersive ? <Shrink /> : <Expand />}
        </button>
        <button type="button" title="Close image preview (Esc)" aria-label="Close image preview" onClick={onClose}><X /></button>
      </header>
      <div className="note-image-stage" tabIndex={-1} ref={stage}
        onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
        {failed ? <p role="status">This image couldn’t be loaded.</p> : (
          <img key={index} src={current.src} alt={current.alt} ref={image} draggable={false}
            onError={() => setFailed(true)}
            style={{ transform: `translate(${x}px, ${y}px) scale(${scale})`, cursor: scale > 1 ? "grab" : "zoom-in" }}
            onDoubleClick={() => setTransform(scale > 1 ? fit : { ...fit, scale: 2 })}
            onPointerDown={event => {
              if (event.button !== 0 || scale <= 1) return;
              event.currentTarget.setPointerCapture(event.pointerId);
              event.currentTarget.dataset.panning = "true";
              drag.current = { id: event.pointerId, x: event.clientX - x, y: event.clientY - y };
            }}
            onPointerMove={event => {
              if (drag.current?.id !== event.pointerId) return;
              setTransform(bounded(scale, event.clientX - drag.current.x, event.clientY - drag.current.y));
            }}
            onLostPointerCapture={event => { drag.current = null; delete event.currentTarget.dataset.panning; }}
          />
        )}
      </div>
      <div className="note-image-controls" role="group" aria-label="Image controls">
        {items.length > 1 && <>
          <button type="button" aria-label="Previous image" title="Previous image (←)" onClick={() => navigate(-1)}><ChevronLeft /></button>
          <span aria-live="polite">{index + 1} / {items.length}</span>
          <button type="button" aria-label="Next image" title="Next image (→)" onClick={() => navigate(1)}><ChevronRight /></button>
          <i aria-hidden="true" />
        </>}
        <button type="button" aria-label="Zoom out" title="Zoom out (−)" disabled={failed || scale <= .5} onClick={() => zoom(.8)}><Minus /></button>
        <span>{Math.round(scale * 100)}%</span>
        <button type="button" aria-label="Zoom in" title="Zoom in (+)" disabled={failed || scale >= 8} onClick={() => zoom(1.25)}><Plus /></button>
        <button type="button" aria-label="Fit image to window" title="Fit image to window (0)" disabled={failed} onClick={() => setTransform(fit)}><Maximize /></button>
      </div>
    </dialog>
  );
}
