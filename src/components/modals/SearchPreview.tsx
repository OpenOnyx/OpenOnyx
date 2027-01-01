import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowUpRight, Columns2 } from "lucide-react";
import { Lexer, type MarkedToken, type Token } from "marked";
import { getAPI } from "../../utils/api";
import { getNoteName } from "../../utils/helpers";
import { searchPassage, type SearchTarget } from "../../utils/searchPassage";

export function highlightText(value: string, query: string): React.ReactNode {
  const trimmed = query.trim();
  if (!trimmed) return value;
  const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const parts = value.split(new RegExp(`(${escaped})`, "ig"));
  return parts.map((part, index) =>
    part.toLowerCase() === trimmed.toLowerCase() ? (
      <mark
        key={`${part}-${index}`}
        className="motion-search-highlight"
      >
        {part}
      </mark>
    ) : (
      <React.Fragment key={`${part}-${index}`}>{part}</React.Fragment>
    ),
  );
}

// Tokens are mapped only to inert React elements. Neither raw HTML, link
// destinations, image sources nor note embeds reach the document as markup.
export function renderTokens(tokens: Token[], query: string, depth = 0): React.ReactNode {
  if (depth > 16) return null;
  const children = (items: Token[]) => renderTokens(items, query, depth + 1);
  return (tokens as MarkedToken[]).map((token, i) => {
    switch (token.type) {
      case "heading": {
        const Heading = token.depth === 1 ? "h2" : token.depth === 2 ? "h3" : "h4";
        return <Heading key={i}>{children(token.tokens)}</Heading>;
      }
      case "paragraph": return <p key={i}>{children(token.tokens)}</p>;
      case "strong": return <strong key={i}>{children(token.tokens)}</strong>;
      case "em": return <em key={i}>{children(token.tokens)}</em>;
      case "del": return <del key={i}>{children(token.tokens)}</del>;
      case "link": return <span key={i} className="ns-link">{children(token.tokens)}</span>;
      case "blockquote": return <blockquote key={i}>{children(token.tokens)}</blockquote>;
      case "codespan": return <code key={i}>{highlightText(token.text, query)}</code>;
      case "code": return <pre key={i}>{highlightText(token.text, query)}</pre>;
      case "list": {
        const List = token.ordered ? "ol" : "ul";
        return <List key={i} start={token.start || undefined}>{children(token.items)}</List>;
      }
      case "list_item": return <li key={i}>{token.task && (token.checked ? "☑ " : "☐ ")}{children(token.tokens)}</li>;
      case "table": return <div className="ns-table" key={i}><table>
        <thead><tr>{token.header.map((cell, j) => <th key={j}>{children(cell.tokens)}</th>)}</tr></thead>
        <tbody>{token.rows.map((row, j) => <tr key={j}>{row.map((cell, k) => <td key={k}>{children(cell.tokens)}</td>)}</tr>)}</tbody>
      </table></div>;
      case "br": return <br key={i} />;
      case "hr": return <hr key={i} />;
      case "text":
      case "escape":
        return <React.Fragment key={i}>{"tokens" in token && token.tokens
          ? children(token.tokens) : highlightText(token.text, query)}</React.Fragment>;
      default: return null;
    }
  });
}

function excerpt(source: string, target: SearchTarget, title: string) {
  const match = searchPassage(source, target);
  const offset = match?.offset ?? 0;
  const from = Math.max(0, offset - 3200);
  const start = from && source.indexOf("\n", from);
  const chunk = source.slice(start > 0 && start < offset ? start + 1 : from, offset + 6400)
    .replace(/!\[\[[^\]\n]*\]\]/g, "")
    .replace(/\[\[([^\]\n|]+)(?:\|([^\]\n]+))?\]\]/g, (_, path, alias) => alias || path);
  const phrase = match?.phrase ?? target.query;
  let content: React.ReactNode;
  try {
    const tokens = new Lexer({ gfm: true, breaks: true }).lex(chunk);
    // The filename is already in the sticky header.
    if (!from && match?.line !== 1 && tokens[0]?.type === "heading" && tokens[0].text === title) tokens.shift();
    content = renderTokens(tokens, phrase);
  } catch {
    content = <p>{highlightText(chunk, phrase)}</p>;
  }
  return { content, line: match?.line };
}

interface PreviewProps {
  path: string;
  target: SearchTarget;
  vaultName: string;
  anchor: React.RefObject<HTMLElement | null>;
  isCurrentVault?: () => boolean;
  onOpen: (beside: boolean) => void;
}

export function SearchPreview({ path, target, vaultName, anchor, isCurrentVault, onOpen }: PreviewProps) {
  const [source, setSource] = useState<string | null>();
  const [placement, setPlacement] = useState<{ shell: HTMLElement; left: boolean; width: number; bottom: number }>();
  const article = useRef<HTMLElement>(null);
  const current = useRef(isCurrentVault);
  current.current = isCurrentVault;
  const preview = useMemo(() => source ? excerpt(source, target, getNoteName(path)) : null, [target, source, path]);

  useEffect(() => {
    let cancelled = false;
    const valid = () => !cancelled && current.current?.() !== false;
    // Coalesce quick pointer passes and keyboard repeats.
    const timer = window.setTimeout(async () => {
      if (!valid()) return;
      try {
        const text = await getAPI().readFile(path);
        if (valid()) setSource(text);
      } catch {
        if (valid()) setSource(null);
      }
    }, 95);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [path]);

  useLayoutEffect(() => {
    const shell = anchor.current?.closest<HTMLElement>(".left-sidebar-shell");
    if (!shell) return;
    const measure = () => {
      const rect = shell.getBoundingClientRect();
      const left = rect.left > window.innerWidth - rect.right;
      const available = left ? rect.left : window.innerWidth - rect.right;
      const scale = (shell.offsetWidth && rect.width / shell.offsetWidth) || 1;
      const width = Math.floor(Math.min(520, available / scale - 30));
      const dock = document.querySelector(".studio-dock-items")?.getBoundingClientRect();
      const x = left ? rect.left - (width + 12) * scale : rect.right + 12 * scale;
      const bottom = dock && dock.left < x + width * scale && dock.right > x
        ? Math.max(-1, Math.ceil((rect.bottom - dock.top) / scale + 12)) : -1;
      setPlacement(width >= 328 ? { shell, left, width, bottom } : undefined);
    };
    measure();
    const resize = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    resize?.observe(shell);
    const move = new MutationObserver(measure);
    move.observe(shell, { attributes: true, attributeFilter: ["class", "style"] });
    window.addEventListener("resize", measure);
    return () => { resize?.disconnect(); move.disconnect(); window.removeEventListener("resize", measure); };
  }, [anchor]);

  useLayoutEffect(() => {
    const scroller = article.current;
    if (!scroller) return;
    const mark = scroller.querySelector("mark");
    scroller.scrollTop = mark
      ? mark.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - scroller.clientHeight * .35
      : 0;
  }, [preview, placement]);

  const panel = (
    <section className="ns-document" aria-label="Result preview" data-path={path}
      data-placement={placement ? placement.left ? "left" : "right" : "stacked"}
      style={placement ? { width: placement.width, bottom: placement.bottom } : undefined}>
      <header>
        <span>{[vaultName, ...path.split("/").slice(0, -1)].join(" / ")}</span>
        <strong>{getNoteName(path)}</strong>
      </header>
      <article ref={article} tabIndex={0} aria-label="Matching passage" aria-busy={source === undefined}>
        {preview ? preview.content : <p role="status">{source === undefined ? "Loading preview…"
          : source === null ? "Preview unavailable" : "Empty note"}</p>}
      </article>
      <footer>
        <span aria-live="polite">{preview?.line ? "Line " + preview.line : "Preview"}</span>
        <button type="button" onClick={() => onOpen(true)} title="Open beside (Ctrl/⌘ + Enter)">
          <Columns2 size={15} /> Open beside
        </button>
        <button type="button" onClick={() => onOpen(false)} title="Open note (Enter)">
          Open <ArrowUpRight size={15} />
        </button>
      </footer>
    </section>
  );
  return placement ? createPortal(panel, placement.shell) : panel;
}
