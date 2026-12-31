/**
 * Outline Pane - Document Structure Navigation
 *
 * Displays a hierarchical view of headings in the current note,
 * allowing quick navigation to any section.
 */

import React, { useMemo, useState, useEffect, useRef } from "react";
import { Search, ChevronDown, ChevronRight, ChevronsUpDown, ListCollapse } from "lucide-react";
import { extractMarkdownHeadings, headingAtLine, headingIndexAtLine, type MarkdownHeading } from "../../utils/markdownHeadings";
import { useLiveNoteContent } from "../../hooks/useLiveNoteContent";

interface HeadingNode {
  id: string;
  level: number;
  text: string;
  line: number;
  children: HeadingNode[];
}

interface OutlinePaneProps {
  compact?: boolean;
  documentPath?: string;
  content: string;
  onHeadingClick: (line: number) => void;
  visible: boolean;
}

function revealOutlineItem(nav: HTMLElement, item: HTMLElement) {
  const height = nav.clientHeight;
  if (!height) return;
  const top = item.offsetTop;
  const bottom = top + item.offsetHeight;
  if (top < nav.scrollTop) nav.scrollTop = top;
  else if (bottom > nav.scrollTop + height) nav.scrollTop = bottom - height;
}

export function OutlinePane({
  compact = false,
  documentPath,
  content,
  onHeadingClick,
  visible,
}: OutlinePaneProps) {
  const [showSearch, setShowSearch] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(new Set());
  const activeLineRef = useRef(1);
  const [, refreshActiveHeading] = useState(0);
  const activeLine = activeLineRef.current;
  const activeElementRef = useRef<HTMLElement | null>(null);

  // Follow the same container query as the floating outline. Keep receiving
  // content and line updates while hidden, without parsing or mounting buttons.
  const navRef = useRef<HTMLElement>(null);
  const compactItemRef = useRef<HTMLElement | null>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const probeRef = useRef<HTMLSpanElement>(null);
  const [hasRoom, setHasRoom] = useState(() => typeof ResizeObserver === "undefined");
  React.useLayoutEffect(() => {
    if (!compact || !visible || !probeRef.current || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      setHasRoom(entry.contentRect.width > 0);
      const nav = navRef.current;
      const item = nav?.querySelector<HTMLElement>("button:focus") ?? compactItemRef.current;
      if (nav && item) revealOutlineItem(nav, item);
    });
    observer.observe(probeRef.current);
    return () => observer.disconnect();
  }, [compact, visible]);


  const liveContent = useLiveNoteContent(documentPath, content);
  const deferredContent = React.useDeferredValue(visible && (!compact || hasRoom) ? liveContent : "");
  const headings = useMemo(() => extractMarkdownHeadings(deferredContent), [deferredContent]);
  const headingsRef = useRef(headings);
  headingsRef.current = headings;
  // A long note only needs its lines split once, on the first preview.
  const excerptFor = useMemo(() => {
    let lines: string[] | undefined;
    return (index: number) => {
      lines ??= deferredContent.split(/\r?\n/);
      const start = headings[index].line;
      const end = Math.min(headings[index + 1]?.line - 1 || lines.length, start + 6);
      for (let i = start; i < end; i++) {
        const line = lines[i].trim();
        if (!line || /^(?:=+|-+)$/.test(line)) continue;
        if (/^(?:`{3,}|~{3,})/.test(line)) break;
        return line.slice(0, 360).replace(/^[-*+>]\s+/, "")
          .replace(/!?\[([^\]]*)\]\([^)]+\)/g, "$1").replace(/[*_`]/g, "");
      }
      return "";
    };
  }, [deferredContent, headings]);
  const hidePreview = () => {
    if (previewRef.current) previewRef.current.hidden = true;
  };
  const showPreview = (button: HTMLButtonElement) => {
    const preview = previewRef.current;
    const nav = navRef.current;
    const index = Number(button.dataset.index);
    if (!preview || !nav || !headings[index]) return;
    // A single sibling of the scrolling rail keeps the card outside its clip.
    const y = nav.offsetTop + button.offsetTop - nav.scrollTop + button.offsetHeight / 2;
    preview.style.setProperty("--marker-y", y + "px");
    preview.querySelector("strong")!.textContent = headings[index].text;
    preview.querySelector("span")!.textContent = excerptFor(index);
    preview.hidden = false;
  };
  React.useLayoutEffect(hidePreview, [headings, documentPath]);
  // Scroll events can cross many sections per frame. Only touch the two
  // affected buttons and keep scrolling confined to the outline itself.
  const updateCompactItem = React.useCallback(() => {
    const nav = navRef.current;
    if (!nav) return;
    const index = Math.max(0, headingIndexAtLine(headingsRef.current, activeLineRef.current));
    const item = nav.children[index] as HTMLElement | undefined;
    if (!item || compactItemRef.current === item) return;
    revealOutlineItem(nav, item);
    if (compactItemRef.current) {
      compactItemRef.current.removeAttribute("aria-current");
      compactItemRef.current.tabIndex = -1;
    }
    item.tabIndex = 0;
    compactItemRef.current = item;
    item.setAttribute("aria-current", "location");
  }, []);
  React.useLayoutEffect(() => {
    if (compact && visible) updateCompactItem();
    return () => {
      if (compactItemRef.current) {
        compactItemRef.current.removeAttribute("aria-current");
        compactItemRef.current.tabIndex = -1;
        compactItemRef.current = null;
      }
    };
  }, [headings, compact, visible, hasRoom, updateCompactItem]);
  const setActiveLine = React.useCallback((line: number) => {
    const previous = activeLineRef.current;
    activeLineRef.current = line;
    if (compact) updateCompactItem();
    else if (headingAtLine(headingsRef.current, previous) !== headingAtLine(headingsRef.current, line)) {
      refreshActiveHeading(value => value + 1);
    }
  }, [compact, updateCompactItem]);

  // Build hierarchical tree from headings list
  const headingTree = useMemo(() => {
    if (compact) return [];
    const root: HeadingNode[] = [];
    const stack: HeadingNode[] = [];

    headings.forEach((h, index) => {
      const node: HeadingNode = {
        id: `${h.line}-${index}`,
        level: h.level,
        text: h.text,
        line: h.line,
        children: [],
      };

      // Pop from stack until we find a parent with a level strictly smaller than the current node's level
      while (stack.length > 0 && stack[stack.length - 1].level >= h.level) {
        stack.pop();
      }

      if (stack.length === 0) {
        root.push(node);
      } else {
        stack[stack.length - 1].children.push(node);
      }

      stack.push(node);
    });

    return root;
  }, [headings, compact]);

  // Filter tree based on search query
  const filteredTree = useMemo(() => {
    if (!searchQuery) return headingTree;

    const filterNodes = (nodes: HeadingNode[]): HeadingNode[] => {
      const query = searchQuery.toLowerCase();
      return nodes
        .map((node) => {
          const childrenMatched = filterNodes(node.children);
          const nodeMatches = node.text.toLowerCase().includes(query);
          if (nodeMatches || childrenMatched.length > 0) {
            return {
              ...node,
              children: childrenMatched,
            };
          }
          return null;
        })
        .filter((n): n is HeadingNode => n !== null);
    };

    return filterNodes(headingTree);
  }, [headingTree, searchQuery]);

  // Synchronize cursor line with the active editor
  useEffect(() => {
    setActiveLine(1);
    const app = (window as any).__oo_app;
    const workspaceEditor = app?.workspace?.activeEditor;
    const activeEditor = !documentPath || workspaceEditor?.file?.path === documentPath ? workspaceEditor?.editor : null;
    if (activeEditor && typeof activeEditor.getCursor === "function") {
      try {
        const cursor = activeEditor.getCursor();
        if (cursor && typeof cursor.line === "number") {
          setActiveLine(cursor.line + 1);
        }
      } catch (err) {
        console.warn("Failed to get initial cursor line:", err);
      }
    }

    const handleCursorLine = (e: Event) => {
      const customEvent = e as CustomEvent<{ line: number; path: string }>;
      if (customEvent.detail && typeof customEvent.detail.line === "number" && (!documentPath || customEvent.detail.path === documentPath)) {
        setActiveLine(customEvent.detail.line);
      }
    };

    const handleScrollLine = (e: Event) => {
      const detail = (e as CustomEvent<{ line: number; path: string }>).detail;
      if (detail && (!documentPath || detail.path === documentPath)) setActiveLine(detail.line);
    };
    document.addEventListener("editor:cursor-line", handleCursorLine as EventListener);
    document.addEventListener("editor:scroll-line", handleScrollLine as EventListener);
    return () => {
      document.removeEventListener("editor:cursor-line", handleCursorLine as EventListener);
      document.removeEventListener("editor:scroll-line", handleScrollLine as EventListener);
    };
  }, [documentPath, setActiveLine]);

  // Determine which heading is currently active based on editor cursor line
  const activeHeading = useMemo(() => headingAtLine(headings, activeLine), [headings, activeLine]);

  const activeNodeId = useMemo(() => {
    if (compact || !activeHeading) return null;
    const index = headings.findIndex(
      (h) => h.line === activeHeading.line && h.text === activeHeading.text
    );
    return index !== -1 ? `${activeHeading.line}-${index}` : null;
  }, [activeHeading, headings, compact]);

  // Keep the current item visible inside a long outline.
  useEffect(() => {
    if (activeElementRef.current?.scrollIntoView) {
      activeElementRef.current.scrollIntoView({
        behavior: "auto",
        block: "nearest",
      });
    }
  }, [activeNodeId]);

  // Collapse / Expand handlers
  const toggleCollapse = (nodeId: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(nodeId)) {
        next.delete(nodeId);
      } else {
        next.add(nodeId);
      }
      return next;
    });
  };

  const getExpandableIds = (nodes: HeadingNode[]): string[] => {
    const ids: string[] = [];
    const traverse = (ns: HeadingNode[]) => {
      ns.forEach((n) => {
        if (n.children.length > 0) {
          ids.push(n.id);
          traverse(n.children);
        }
      });
    };
    traverse(nodes);
    return ids;
  };

  const handleCollapseAll = () => {
    const ids = getExpandableIds(headingTree);
    setCollapsedIds(new Set(ids));
  };

  const handleExpandAll = () => {
    setCollapsedIds(new Set());
  };

  if (!visible) return null;
  if (compact) {
    const probe = <span ref={probeRef} aria-hidden="true" className="studio-outline-probe" />;
    if (!hasRoom || !headings.length) return <>{probe}</>;
    const baseLevel = headings.reduce((level, heading) => Math.min(level, heading.level), 6);
    return <>
      {probe}
      <nav ref={navRef} className="studio-outline" aria-label="Document outline"
        style={{ "--markers": headings.length } as React.CSSProperties}
        onMouseLeave={hidePreview} onBlur={hidePreview}
        onScroll={event => {
          const item = event.currentTarget.querySelector<HTMLButtonElement>("button:focus-visible, button:hover");
          if (item) showPreview(item);
          else hidePreview();
        }}
        onKeyDown={event => {
          if (event.key === "Escape") {
            hidePreview();
            return;
          }
          const index = Number((event.target as HTMLElement).dataset.index);
          const next = event.key === "ArrowUp" ? index - 1 : event.key === "ArrowDown" ? index + 1
            : event.key === "Home" ? 0 : event.key === "End" ? headings.length - 1 : null;
          if (next === null || event.altKey || event.ctrlKey || event.metaKey) return;
          event.preventDefault();
          (event.currentTarget.children[next] as HTMLButtonElement | undefined)?.focus();
        }}
      >
        {headings.map((heading, index) => <button
          type="button" key={heading.line} tabIndex={-1} data-index={index}
          data-depth={Math.min(heading.level - baseLevel, 3)}
          onMouseEnter={event => showPreview(event.currentTarget)}
          onFocus={event => showPreview(event.currentTarget)}
          onClick={() => { hidePreview(); setActiveLine(heading.line); onHeadingClick(heading.line); }}
        ><span>{heading.text}</span></button>)}
      </nav>
      <div ref={previewRef} className="studio-outline-preview" hidden aria-hidden="true">
        <strong /><span />
      </div>
    </>;
  }


  // Recursive Tree Node Renderer
  const renderTreeNode = (node: HeadingNode, activeId: string | null) => {
    const hasChildren = node.children.length > 0;
    const isCollapsed = collapsedIds.has(node.id);
    const isActive = activeId === node.id;

    return (
      <div key={node.id} className="flex flex-col">
        {/* Row Container */}
        <div
          ref={isActive ? element => { activeElementRef.current = element; } : undefined}
          className={`flex items-center gap-1.5 px-2 py-0.5 rounded cursor-pointer transition-colors duration-100 select-none group relative
            ${
              isActive
                ? "bg-[var(--bg-active)] text-[var(--text-primary)] font-medium"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            }`}
          onClick={() => {
            setActiveLine(node.line);
            onHeadingClick(node.line);
          }}
        >
          {/* Collapse/Expand Chevron */}
          <span
            className={`w-4 h-4 flex items-center justify-center rounded hover:bg-neutral-700/30 text-neutral-400 group-hover:text-neutral-200 transition-colors ${
              hasChildren ? "cursor-pointer" : "opacity-0 pointer-events-none"
            }`}
            onClick={(e) => {
              if (!hasChildren) return;
              e.stopPropagation();
              toggleCollapse(node.id);
            }}
          >
            {isCollapsed ? (
              <ChevronRight size={12} strokeWidth={2.5} />
            ) : (
              <ChevronDown size={12} strokeWidth={2.5} />
            )}
          </span>

          {/* Heading Text */}
          <span className="text-[13px] truncate flex-1 leading-normal">
            {node.text}
          </span>
        </div>

        {/* Children (Indented with a vertical guide line aligned with the parent chevron) */}
        {!isCollapsed && hasChildren && (
          <div className="ml-[7.5px] border-l border-neutral-700/30 dark:border-neutral-800/80 pl-[11.5px] flex flex-col gap-0.5 mt-0.5">
            {node.children.map((child) => renderTreeNode(child, activeId))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="flex flex-col h-full border-l border-(--border-subtle) bg-(--bg-secondary)">
      {/* Top Header Actions */}
      <div className="flex items-center justify-center gap-4 py-2 border-b border-(--border-subtle) bg-(--bg-secondary) shrink-0">
        <button
          onClick={() => {
            setShowSearch(!showSearch);
            if (showSearch) setSearchQuery("");
          }}
          className={`p-1 rounded hover:bg-(--bg-hover) text-(--text-muted) hover:text-(--text-primary) transition-colors ${
            showSearch ? "text-(--text-primary) bg-(--bg-hover)" : ""
          }`}
          title="Search headings"
        >
          <Search size={16} strokeWidth={1.5} />
        </button>
        <button
          onClick={handleCollapseAll}
          className="p-1 rounded hover:bg-(--bg-hover) text-(--text-muted) hover:text-(--text-primary) transition-colors"
          title="Collapse all"
        >
          <ListCollapse size={16} strokeWidth={1.5} />
        </button>
        <button
          onClick={handleExpandAll}
          className="p-1 rounded hover:bg-(--bg-hover) text-(--text-muted) hover:text-(--text-primary) transition-colors"
          title="Expand all"
        >
          <ChevronsUpDown size={16} strokeWidth={1.5} />
        </button>
      </div>

      {/* Dynamic Search Bar */}
      {showSearch && (
        <div className="px-3 py-1.5 border-b border-(--border-subtle) shrink-0">
          <input
            type="text"
            placeholder="Filter headings..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full bg-(--bg-primary) border border-(--border-subtle) rounded px-2.5 py-1 text-xs text-(--text-primary) placeholder:text-(--text-muted) outline-none focus:border-(--border-strong) transition-colors"
            autoFocus
          />
        </div>
      )}

      {/* Heading Tree Body */}
      <div className="flex-1 overflow-y-auto px-2 py-2">
        {filteredTree.length === 0 ? (
          <div className="px-4 py-6 text-center text-xs text-(--text-muted)">
            {searchQuery ? "No matching headings" : "No headings found"}
          </div>
        ) : (
          <div className="flex flex-col gap-0.5">
            {filteredTree.map((node) => renderTreeNode(node, activeNodeId))}
          </div>
        )}
      </div>
    </div>
  );
}
