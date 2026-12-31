import React, { useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, Scan, X } from "lucide-react";
import { extractMarkdownHeadings } from "../../utils/markdownHeadings";
import { MarkdownPreview } from "./MarkdownPreview";
import "./readingGuide.css";

// Keep offsets local to this vault session. Two panes may read independently.
const positions = new Map<string, number>();
export function readingSection(markdown: string, index: number) {
  const headings = extractMarkdownHeadings(markdown);
  const start = headings[index];
  if (!start) return "";
  const next = headings.slice(index + 1).find(h => h.level <= start.level);
  return markdown.split(/\r?\n/).slice(start.line - 1, next ? next.line - 1 : undefined).join("\n");
}

type Props = {
  scroller: HTMLElement;
  content: string;
  positionKey: string;
  initial?: number;
  focused: boolean;
  onLinkClick: (path: string, heading?: string) => void;
};
export function ReadingGuide({ scroller, positionKey, initial, content, focused, onLinkClick }: Props) {
  const progress = useRef<HTMLDivElement>(null);
  const marker = useRef<HTMLButtonElement>(null);
  const [section, setSection] = useState("");
  const [back, setBack] = useState<number>();
  const dialog = useRef<HTMLDialogElement>(null);
  const current = useRef(-1);
  const active = useRef(focused);
  active.current = focused;
  const ready = Boolean(content);
  useLayoutEffect(() => {
    // React can reuse the previous note's scroller. Its current offset may be
    // clamped to the end of that shorter document before this one is painted.
    const restore = positions.get(positionKey) ?? initial ?? 0;
    let restoring = true;
    let frame = 0;
    let headings: HTMLElement[] = [];
    let timer = 0;
    const update = () => {
      frame = 0;
      const range = scroller.scrollHeight - scroller.clientHeight;
      const y = scroller.scrollTop;
      if (progress.current) {
        progress.current.hidden = range < 80;
        progress.current.style.transform = "scaleX(" + Math.min(1, y / Math.max(1, range)) + ")";
      }
      const top = scroller.getBoundingClientRect().top + 90;
      let low = 0, high = headings.length;
      while (low < high) {
        const mid = (low + high) >>> 1;
        if (headings[mid].getBoundingClientRect().top <= top) low = mid + 1;
        else high = mid;
      }
      const i = Math.max(0,low - 1);
      const button = marker.current;
      if (button) {
        button.hidden = !headings.length;
        const label = headings[i]?.textContent?.trim() || "";
        if (button.dataset.heading !== label) button.dataset.heading = label;
      }
      current.current = i;
    };
    const measure = () => { if (!frame) frame = requestAnimationFrame(update); };
    const scan = () => {
      headings = Array.from(scroller.querySelectorAll<HTMLElement>(".markdown-preview :is(h1,h2,h3,h4,h5,h6)"));
      measure();
    };
    const scroll = () => {
      if (!restoring && ready) positions.set(positionKey,scroller.scrollTop);
      if (positions.size > 128) positions.delete(positions.keys().next().value!);
      measure();
    };
    const hide = () => marker.current?.classList.remove("near");
    const show = (event: PointerEvent) => {
      const rect = scroller.getBoundingClientRect();
      marker.current?.classList.toggle("near", (event.target instanceof Node && !!marker.current?.contains(event.target)) ||
        (rect.right - event.clientX < 38 && event.clientY >= rect.top && event.clientY < rect.bottom));
    };
    const jump = () => {
      if (!active.current) return;
      setBack(scroller.scrollTop);
      clearTimeout(timer);
      timer = window.setTimeout(() => setBack(undefined), 9000);
    };
    const observer = new MutationObserver(scan);
    observer.observe(scroller,{childList:true,subtree:true});
    const resize = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    resize?.observe(scroller);
    scroller.addEventListener("scroll",scroll,{passive:true});
    scroller.parentElement?.addEventListener("pointermove",show);
    scroller.parentElement?.addEventListener("pointerleave",hide);
    document.addEventListener("editor:goto-line",jump,true);
    scan();
    const id = requestAnimationFrame(() => {
      if (ready) scroller.scrollTop = restore;
      restoring = false;
      measure();
    });
    return () => {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(id);
      clearTimeout(timer);
      observer.disconnect();
      resize?.disconnect();
      scroller.removeEventListener("scroll",scroll);
      scroller.parentElement?.removeEventListener("pointermove",show);
      scroller.parentElement?.removeEventListener("pointerleave",hide);
      document.removeEventListener("editor:goto-line",jump,true);
    };
  }, [scroller, positionKey, ready]);
  useLayoutEffect(() => {
    if (section && !dialog.current?.open) dialog.current?.showModal?.();
  }, [section]);
  return <>
    <div ref={progress} className="read-progress" aria-hidden="true" />
    <button ref={marker} type="button" className="read-marker" aria-label="Focus current section"
      title="Focus current section" onClick={() => setSection(readingSection(content,current.current))}><Scan size={15}/></button>
    {back !== undefined && <button className="read-back" onClick={() => {
      scroller.scrollTop = back; setBack(undefined);
    }}><ArrowLeft size={14}/>Back to previous position</button>}
    {section && <dialog className="read-section" aria-label="Focused section" ref={dialog} onKeyDown={event => event.stopPropagation()} onClose={() => setSection("")}>
      <button className="read-close" aria-label="Close section" onClick={() => dialog.current?.close()}><X size={18}/></button>
      <MarkdownPreview content={section} onLinkClick={(path,heading) => {dialog.current?.close();onLinkClick(path,heading);}}/>
    </dialog>}
  </>;
}
