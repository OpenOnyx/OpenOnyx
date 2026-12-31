import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowUpRight, Pin, SplitSquareHorizontal, X } from "lucide-react";
import type { WikiNoteInfo } from "../../utils/wikiLinks";
import { getAPI } from "../../utils/api";
import "./linkPreview.css";

interface PreviewProps {
  host: React.RefObject<HTMLElement | null>;
  notes: WikiNoteInfo[];
  path: string;
  vaultName?: string;
  reading: boolean;
  editing: boolean;
  requireCtrl?: boolean;
  onOpen: (path: string, heading?: string) => void;
}

const selector = ".wiki-link[data-link], .cm-live-wikilink[data-link], .cm-wikilink[data-link], .markdown-preview a[href], .cm-live-link[data-tooltip]";
const strip = (path: string) => path.replace(/\.md$/i, "").toLowerCase();

// Resolve exclusively from the vault's known note paths. Never send raw markup
// or URLs to the filesystem, even if an author supplies a custom data-link.
export function previewNote(notes: WikiNoteInfo[], current: string, raw: string) {
  let path: string;
  try { path = decodeURIComponent(raw).trim().replace(/\\/g, "/"); }
  catch { return; }
  if (!path || /^(?:[\w+.-]+:|\/\/)/.test(path)) return;
  const directory = current.slice(0, current.lastIndexOf("/") + 1);
  if (/^\.{1,2}\//.test(path)) {
    const parts = directory.split("/").filter(Boolean);
    for (const part of path.split("/")) {
      if (part === "..") {
        if (!parts.length) return;
        parts.pop();
      } else if (part !== "." && part) parts.push(part);
    }
    path = parts.join("/");
  }
  const target = strip(path.replace(/^\/+/, ""));
  const inFolder = strip(directory) + target;
  let suffix, nearby, fallback;
  for (const note of notes) {
    if (!/\.md$/i.test(note.path)) continue;
    const name = strip(note.path);
    if (name === target) return note;
    if (target.includes("/") && name.endsWith("/" + target)) suffix ??= note;
    if (name === inFolder) nearby ??= note;
    if (note.name.toLowerCase() === target) fallback ??= note;
  }
  return suffix ?? nearby ?? fallback;
}

// Plain text only. Hovering must never execute embeds, fetch images or mount plugins.
export function previewExcerpt(source: string, heading?: string) {
  let text = source.slice(0, 65536).replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "").trim();
  if (heading) {
    const start = [...text.matchAll(/^#{1,6}[ \t]+(.+)$/gm)]
      .find(match => match[1].trim().toLowerCase() === heading.toLowerCase());
    if (start) text = text.slice(start.index! + start[0].length).trim();
  } else {
    text = text.replace(/^# .*(?:\r?\n|$)/, "");
  }
  return text.slice(0, 1800)
    .replace(/!\[.*?\]\([^)]*(?:\)|$)/g, "")
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, name, alias) => alias || name)
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^#{1,6}\s+|\*\*|__|`/gm, "").replace(/\s+/g, " ").trim().slice(0, 360);
}

type Preview = { anchor: HTMLElement; note: WikiNoteInfo; heading?: string; text: string };

export function LinkPreview({ host, notes, path, vaultName, reading, editing, requireCtrl, onOpen }: PreviewProps) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [pinned, setPinned] = useState<Preview | null>(null);
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => { setPinned(null); }, [path, vaultName]);
  const timer = useRef<number | undefined>(undefined);
  const close = useRef<() => void>(() => {});

  useEffect(() => {
    const root = host.current;
    if (!root) return;
    let active: HTMLElement | null = null;
    let request = 0;
    const dismiss = () => {
      if (!active && timer.current === undefined) return;
      window.clearTimeout(timer.current);
      timer.current = undefined;
      active = null;
      request++;
      setPreview(null);
    };
    close.current = dismiss;
    const leave = () => {
      if (!active) return dismiss();
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(dismiss, 160);
    };
    const show = (target: Element, modified: boolean, immediate = false) => {
      const link = target.closest<HTMLElement>(selector);
      if (!link || !root.contains(link) || link.closest("code, pre")) return;
      if (link.closest(".cm-content") ? !editing : !reading) return;
      if (requireCtrl && !modified) return;
      if (link === active) {
        window.clearTimeout(timer.current);
        return;
      }
      const wiki = link.dataset.link;
      const value = wiki || link.dataset.tooltip || link.getAttribute("href") || "";
      const [name, section] = value.split("|")[0].split("#");
      if (!name || (!wiki && !/\.md$/i.test(name))) return;
      dismiss();
      const ticket = request;
      timer.current = window.setTimeout(async () => {
        timer.current = undefined;
        if (!root.contains(link)) return;
        const note = previewNote(notes, path, name);
        if (!note) return;
        active = link;
        const heading = link.dataset.heading || section;
        const next = { anchor: link, note, heading };
        setPreview({ ...next, text: "Loading…" });
        let text;
        try {
          text = previewExcerpt(await getAPI().readFile(note.path), heading) || "No text to preview";
        } catch {
          text = "Preview unavailable";
        }
        if (ticket === request && root.contains(link)) setPreview({ ...next, text });
      }, immediate ? 0 : 320);
    };
    const hover = (event: MouseEvent) => {
      if (!event.buttons && event.target instanceof Element) show(event.target, event.ctrlKey || event.metaKey);
    };
    const focus = (event: FocusEvent) => {
      if (event.target instanceof Element) show(event.target, false, true);
    };
    const exit = (event: MouseEvent | FocusEvent) => {
      if (event.target instanceof Element && event.target.closest(selector)) leave();
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Tab" && !event.shiftKey && card.current && event.target instanceof Element && event.target.closest(selector)) {
        event.preventDefault();
        card.current.querySelector("button")?.focus();
        return;
      }
      if (event.key === "Alt" || event.key === "Control" || event.key === "Meta") {
        const node = document.getSelection()?.anchorNode;
        const anchor = node instanceof Element ? node : node?.parentElement;
        const target = event.target instanceof Element && event.target.matches(selector) ? event.target : anchor;
        if (target) show(target, event.ctrlKey || event.metaKey, true);
      } else if (event.key !== "Shift") dismiss();
    };
    root.addEventListener("mouseover", hover);
    root.addEventListener("mouseout", exit);
    root.addEventListener("focusin", focus);
    root.addEventListener("focusout", exit);
    root.addEventListener("keydown", key);
    root.addEventListener("scroll", dismiss, true);
    root.addEventListener("input", dismiss);
    return () => {
      dismiss();
      root.removeEventListener("mouseover", hover);
      root.removeEventListener("mouseout", exit);
      root.removeEventListener("focusin", focus);
      root.removeEventListener("focusout", exit);
      root.removeEventListener("keydown", key);
      root.removeEventListener("scroll", dismiss, true);
      root.removeEventListener("input", dismiss);
    };
  }, [host, path, notes, reading, editing, requireCtrl]);

  useLayoutEffect(() => {
    const el = card.current;
    if (!el || !preview) return;
    const reposition = () => {
      const rect = preview.anchor.getBoundingClientRect();
      const { width, height } = el.getBoundingClientRect();
      const scale = width / el.offsetWidth || 1;
      const x = Math.max(8, Math.min(rect.left, innerWidth - width - 8));
      const y = rect.bottom + height + 16 <= innerHeight ? rect.bottom + 8 : Math.max(8, rect.top - height - 8);
      el.style.left = x / scale + "px";
      el.style.top = y / scale + "px";
    };
    reposition();
    const checkAnchor = new MutationObserver(() => {
      if (!preview.anchor.isConnected) close.current();
    });
    checkAnchor.observe(preview.anchor.closest(".cm-content, .markdown-preview") ?? preview.anchor, { childList: true, subtree: true });
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") close.current(); };
    window.addEventListener("resize", reposition);
    window.addEventListener("keydown", escape);
    return () => {
      checkAnchor.disconnect();
      window.removeEventListener("resize", reposition);
      window.removeEventListener("keydown", escape);
    };
  }, [preview]);

  const render = (item: Preview, fixed: boolean) => {
    const { note, heading, text } = item;
    const folder = [vaultName?.split(/[/\\]/).pop(), ...note.path.split("/").slice(0, -1)].filter(Boolean).join(" / ");
    const dismiss = () => fixed ? setPinned(null) : close.current();
    return <div className={"note-link-card" + (fixed ? " pinned" : "")} ref={fixed ? undefined : card}
      role="group" aria-label={fixed ? "Pinned reference" : "Note preview"}
      onMouseEnter={() => window.clearTimeout(timer.current)}
      onMouseLeave={e => { if (!fixed && !e.currentTarget.contains(document.activeElement)) dismiss(); }}
      onFocus={() => window.clearTimeout(timer.current)}
      onBlur={e => { if (!fixed && !(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) dismiss(); }}
      onKeyDown={e => { if (e.key === "Escape") { dismiss(); item.anchor.focus({preventScroll:true}); } }}
      onClick={e => e.stopPropagation()}>
      <button type="button" className="note-link-peek" aria-label={"Open " + note.name}
        onClick={() => { dismiss(); onOpen(encodeURIComponent(note.path), heading); }}>
        <span>{folder || "Vault root"} <ArrowUpRight size={16} aria-hidden /></span>
        <strong>{note.name}{heading && " › " + heading}</strong>
        <span aria-live="polite">{text}</span>
      </button>
      <div className="note-link-actions">
        <button type="button" onClick={() => {
          dismiss();
          document.dispatchEvent(new CustomEvent("studio:open-beside", {detail:{path:note.path, heading}}));
        }}><SplitSquareHorizontal size={14}/>Open beside</button>
        <button type="button" disabled={!fixed && text === "Loading…"} onClick={() => {
          dismiss();
          if (!fixed) setPinned(item);
        }}>{fixed ? <><X size={14}/>Unpin</> : <><Pin size={14}/>Pin preview</>}</button>
      </div>
    </div>;
  };
  return pinned || preview ? createPortal(<>
    {pinned && render(pinned,true)}
    {preview && render(preview,false)}
  </>, document.body) : null;
}
