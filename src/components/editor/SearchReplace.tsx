import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ChevronRight, ListChecks, Search, X } from "lucide-react";
import { EditorView } from "@codemirror/view";
import { Text as DocumentText } from "@codemirror/state";
import {
  SearchQuery, setSearchQuery, findNext, findPrevious, replaceNext, replaceAll, selectMatches,
  openSearchPanel, closeSearchPanel,
} from "@codemirror/search";
import "./searchReplace.css";

interface Props {
  view: EditorView | null;
  preview: HTMLElement | null;
  request: { replace: boolean };
  readOnly: boolean;
  onClose: () => void;
}

// Keep Read mode in the rendered document. CSS ranges leave links, tasks and
// syntax markup intact. Search each block so results can span inline styling.
export function previewMatches(root: HTMLElement, query: SearchQuery) {
  const ranges: Range[] = [];
  if (!query.valid) return ranges;
  const nodes = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const blocks = new Map<Element, Text[]>();
  for (let n = nodes.nextNode() as Text | null; n; n = nodes.nextNode() as Text | null) {
    const parent = n.parentElement;
    if (!parent || !n.length || parent.closest('button, [hidden], [aria-hidden="true"], script, style, .reading-block-tools')) continue;
    const block = parent.closest("p, li, td, th, h1, h2, h3, h4, h5, h6, pre, blockquote") || parent;
    if (!blocks.has(block)) blocks.set(block, []);
    blocks.get(block)!.push(n);
  }
  for (const chunks of blocks.values()) {
    const cursor = query.getCursor(DocumentText.of(chunks.map(n => n.data).join("").split("\n")));
    let index = 0, offset = 0;
    for (let next = cursor.next(); !next.done; next = cursor.next()) {
      const { from, to } = next.value;
      if (from === to) continue;
      while (offset + chunks[index].length <= from) offset += chunks[index++].length;
      const range = new Range();
      range.setStart(chunks[index], from - offset);
      while (offset + chunks[index].length < to) offset += chunks[index++].length;
      range.setEnd(chunks[index], to - offset);
      ranges.push(range);
    }
  }
  return ranges;
}

export function SearchReplace({ view, preview, readOnly, request, onClose }: Props) {
  const [text, setText] = useState("");
  const [replacement, setReplacement] = useState("");
  const [caseSensitive, setCase] = useState(false);
  const [wholeWord, setWord] = useState(false);
  const [regexp, setRegexp] = useState(false);
  const [expanded, expand] = useState(request.replace);
  const [info, setInfo] = useState({ current: 0, total: 0 });
  const input = useRef<HTMLInputElement>(null);
  const results = useRef<Range[]>([]);
  const canEdit = !!view && !readOnly && !view.state.readOnly;
  const query = useMemo(() => new SearchQuery({ search: text, replace: replacement, caseSensitive, regexp, wholeWord }),
    [text, replacement, caseSensitive, regexp, wholeWord]);

  useEffect(() => {
    expand(request.replace);
    const selection = view?.state.selection.main;
    if (view && selection && !selection.empty && selection.to - selection.from < 120) {
      setText(view.state.sliceDoc(selection.from, selection.to));
    }
    input.current?.focus();
    input.current?.select();
  }, [request, view]);

  useEffect(() => {
    if (!view) return;
    openSearchPanel(view);
    return () => { if (view.dom.isConnected) closeSearchPanel(view); };
  }, [view]);

  const count = useCallback(() => {
    let total = 0, current = 0;
    if (view && query.valid) {
      const pos = view.state.selection.main.from;
      const cursor = query.getCursor(view.state);
      for (let item = cursor.next(); !item.done; item = cursor.next()) {
        total++;
        if (item.value.from === pos) current = total;
      }
    }
    setInfo({ total, current });
  }, [view, query]);

  useEffect(() => {
    if (!view) return;
    view.dispatch({ effects: setSearchQuery.of(query) });
    count();
  }, [view, query, count]);

  const reveal = useCallback((index: number) => {
    const range = results.current[index];
    if (!preview || !range) return;
    if (typeof Highlight !== "undefined" && CSS.highlights) {
      CSS.highlights.set("onyx-current", new Highlight(range));
    } else {
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    }
    const top = range.getBoundingClientRect().top - preview.getBoundingClientRect().top;
    if (top < 115 || top > preview.clientHeight - 90) preview.scrollTop += top - preview.clientHeight / 2;
    setInfo({ total: results.current.length, current: index + 1 });
  }, [preview]);

  useEffect(() => {
    if (!preview) return;
    const root = preview.querySelector<HTMLElement>(".markdown-preview");
    if (!root) return;
    const clear = () => {
      if (typeof Highlight !== "undefined" && CSS.highlights) {
        CSS.highlights.delete("onyx-found");
        CSS.highlights.delete("onyx-current");
      }
    };
    const refresh = () => {
      clear();
      const matches = results.current = previewMatches(root, query);
      if (typeof Highlight !== "undefined" && CSS.highlights && matches.length) {
        const highlights = new Highlight();
        for (const range of matches) highlights.add(range);
        CSS.highlights.set("onyx-found", highlights);
      }
      if (matches.length) reveal(0);
      else setInfo({ current: 0, total: 0 });
    };
    refresh();
    const observer = new MutationObserver(refresh);
    observer.observe(root, { childList: true, subtree: true, characterData: true });
    return () => { observer.disconnect(); clear(); };
  }, [query, preview, reveal]);

  const close = useCallback(() => {
    onClose();
    if (view) view.focus();
    else preview?.focus({ preventScroll: true });
  }, [onClose, view, preview]);
  const step = useCallback((back: boolean) => {
    if (!query.valid || !info.total) return;
    if (view) {
      (back ? findPrevious : findNext)(view);
      count();
    } else reveal((info.current - 1 + (back ? -1 : 1) + info.total) % info.total);
  }, [count, view, reveal, query, info]);

  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (e.isComposing || e.defaultPrevented || (e.target as HTMLElement)?.closest?.('[role="dialog"]')) return;
      if (e.key === "F3") { e.preventDefault(); step(e.shiftKey); }
      else if (e.key === "Escape") { e.preventDefault(); close(); }
    };
    document.addEventListener("keydown", keys);
    return () => document.removeEventListener("keydown", keys);
  }, [step, close]);

  const change = (all: boolean) => {
    if (!view || !canEdit || !query.valid || !info.total) return;
    (all ? replaceAll : replaceNext)(view);
    count();
  };
  const status = !text ? "" : !query.valid ? "Invalid pattern" : !info.total ? "No results" :
    info.current ? info.current + " of " + info.total : info.total + (info.total === 1 ? " match" : " matches");
  return (
    <div role="search" aria-label="Find in note" className="editor-search-panel onyx-find"
      onKeyDown={e => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
        const shortcut = e.key.toLowerCase();
        if (e.altKey && (shortcut === "c" || shortcut === "w" || shortcut === "r")) {
          e.preventDefault();
          ({ c: setCase, w: setWord, r: setRegexp }[shortcut])(v => !v);
        }
      }}>
      <div className="onyx-find-row">
        {canEdit ? <button title="Toggle replace" aria-label="Toggle replace" aria-expanded={expanded}
          onClick={() => expand(!expanded)}><ChevronRight size={16} /></button> : <Search size={15} />}
        <input placeholder="Find" aria-label="Find" ref={input} value={text} onChange={e => setText(e.target.value)}
          onKeyDown={e => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); step(e.shiftKey); } }} />
        <button aria-label="Previous match" title="Previous match (Shift+Enter)" disabled={!info.total} onClick={() => step(true)}><ArrowUp size={16} /></button>
        <button aria-label="Next match" title="Next match (Enter)" disabled={!info.total} onClick={() => step(false)}><ArrowDown size={16} /></button>
        <button aria-label="Close find" title="Close (Escape)" onClick={close}><X size={16} /></button>
      </div>
      {expanded && canEdit && <div className="onyx-find-row">
        <input aria-label="Replace with" placeholder="Replace with" value={replacement} onChange={e => setReplacement(e.target.value)}
          onKeyDown={e => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); change(false); } }} />
        <button disabled={!info.total} onClick={() => change(false)}>Replace</button>
        <button disabled={!info.total} aria-label="Replace all" onClick={() => change(true)}>All</button>
      </div>}
      <div className="onyx-find-row">
        <span role="status">{status}</span>
        <button title="Match case (Alt+C)" aria-label="Match case" aria-pressed={caseSensitive} onClick={() => setCase(!caseSensitive)}>Aa</button>
        <button title="Whole word (Alt+W)" aria-label="Whole word" aria-pressed={wholeWord} onClick={() => setWord(!wholeWord)}><u>ab</u></button>
        <button title="Regular expression (Alt+R)" aria-label="Regular expression" aria-pressed={regexp} onClick={() => setRegexp(!regexp)}>.*</button>
        {view && <button title="Select all matches" aria-label="Select all matches" disabled={!info.total} onClick={() => {
          if (selectMatches(view)) close();
        }}><ListChecks size={16} /></button>}
      </div>
    </div>
  );
}
