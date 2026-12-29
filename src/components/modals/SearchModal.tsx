/**
 * Search Modal / Quick Switcher
 *
 * Full-text search across all vault notes with fuzzy matching.
 * Shows recent files when no search query is entered.
 * Supports keyboard navigation (arrow keys + Enter).
 */

import React, {
  useState,
  useEffect,
  useRef,
  useMemo,
} from "react";
import { Search, Clock, FileText, Star, X } from "lucide-react";
import { SearchResult, FileEntry } from "../../types";
import { getNoteName } from "../../utils/helpers";
import { getAPI } from "../../utils/api";

interface SearchModalProps {
  onClose: () => void;
  onSelect: (path: string) => void;
  recentFiles?: string[];
  starredNotes?: string[];
  fileTree?: FileEntry[];
  initialQuery?: string;
  initialMode?: "search" | "switcher";
  focusRequest?: number;
  onQueryChange?: (query: string) => void;
  onModeChange?: (mode: "search" | "switcher") => void;
}

const api = getAPI();
const EMPTY_RESULTS: SearchResult[] = [];

function highlightText(value: string, query: string): React.ReactNode {
  const trimmed = query.trim();
  if (!trimmed) return value;
  const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const parts = value.split(new RegExp(`(${escaped})`, "ig"));
  return parts.map((part, index) =>
    part.toLowerCase() === trimmed.toLowerCase() ? (
      <mark
        key={`${part}-${index}`}
        className="motion-search-highlight rounded-sm bg-[rgba(234,196,74,0.45)] px-0.5 text-[var(--text-primary)]"
      >
        {part}
      </mark>
    ) : (
      <React.Fragment key={`${part}-${index}`}>{part}</React.Fragment>
    ),
  );
}

// Get all notes from file tree
function getAllNotes(entries: FileEntry[]): { name: string; path: string }[] {
  const notes: { name: string; path: string }[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory && entry.extension === ".md") {
      notes.push({ name: getNoteName(entry.name), path: entry.path });
    }
    if (entry.children) {
      notes.push(...getAllNotes(entry.children));
    }
  }
  return notes;
}

export function SearchModal({
  onClose,
  onSelect,
  recentFiles = [],
  starredNotes = [],
  fileTree = [],
  initialQuery = "",
  initialMode = "switcher",
  focusRequest,
  onQueryChange,
  onModeChange,
}: SearchModalProps) {
  const [query, setQuery] = useState(initialQuery);
  const [searchState, setSearchState] = useState<{
    query: string; results: SearchResult[]; status: "idle" | "loading" | "ready" | "error";
  }>({ query: "", results: [], status: "idle" });
  const [retry, setRetry] = useState(0);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [mode, setMode] = useState<"search" | "switcher">(initialMode); // Start in switcher mode
  const inputRef = useRef<HTMLInputElement>(null);
  const resultsRef = useRef<HTMLDivElement>(null);
  const keyboardSelectionRef = useRef(false);
  const results = mode === "search" && query.trim() && searchState.query === query
    ? searchState.results : EMPTY_RESULTS;
  const searching = mode === "search" && Boolean(query.trim()) &&
    (searchState.query !== query || searchState.status === "loading");

  // All notes for quick switching
  const allNotes = useMemo(() => getAllNotes(fileTree), [fileTree]);

  // Quick filter for switcher mode (just filename matching, no content search)
  const filteredNotes = useMemo(() => {
    if (!query.trim()) return [];
    const q = query.toLowerCase();
    return allNotes
      .filter(
        (n) =>
          n.name.toLowerCase().includes(q) || n.path.toLowerCase().includes(q),
      )
      .slice(0, 20);
  }, [query, allNotes]);

  useEffect(() => {
    // The palette can invoke Quick Switcher while this panel is already mounted.
    inputRef.current?.focus();
  }, [focusRequest]);

  // Keep input immediate, debounce only the expensive request. Results belong
  // to one query/mode lifetime, so a slower old request cannot overwrite it.
  useEffect(() => {
    setSelectedIndex(0);
    if (mode !== "search" || !query.trim()) {
      setSearchState({ query, results: [], status: "idle" });
      return;
    }
    let cancelled = false;
    setSearchState({ query, results: [], status: "loading" });
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const results = await api.search(query);
          if (!cancelled) setSearchState({ query, results, status: "ready" });
        } catch {
          if (!cancelled) setSearchState({ query, results: [], status: "error" });
        }
      })();
    }, 200);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [query, mode, retry]);

  // Sync persisted search state when the sidebar swaps between Explorer/Search.
  useEffect(() => {
    setQuery(initialQuery);
    setMode(initialMode);
    setSelectedIndex(0);
  }, [initialQuery, initialMode]);

  const handleInputChange = (value: string) => {
    setQuery(value);
    onQueryChange?.(value);
  };

  // Current display items
  const displayItems = useMemo(() => {
    if (mode === "search") {
      if (results.length > 0) {
        return results.map((r) => ({
          name: getNoteName(r.name),
          path: r.path,
          match: r.matches[0]?.value,
        }));
      }
      return [];
    } else {
      // Switcher mode: show filtered notes or recent+starred
      if (query.trim()) {
        return filteredNotes;
      } else {
        // Show starred first, then recent
        const items: {
          name: string;
          path: string;
          isStarred?: boolean;
          isRecent?: boolean;
        }[] = [];
        const added = new Set<string>();

        starredNotes.forEach((path) => {
          if (!added.has(path)) {
            items.push({ name: getNoteName(path), path, isStarred: true });
            added.add(path);
          }
        });

        recentFiles.forEach((path) => {
          if (!added.has(path)) {
            items.push({ name: getNoteName(path), path, isRecent: true });
            added.add(path);
          }
        });

        return items.slice(0, 10);
      }
    }
  }, [mode, query, results, filteredNotes, recentFiles, starredNotes]);

  useEffect(() => {
    if (!keyboardSelectionRef.current) return;
    keyboardSelectionRef.current = false;
    resultsRef.current?.querySelector<HTMLElement>('[data-search-selected="true"]')
      ?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [selectedIndex, displayItems]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      keyboardSelectionRef.current = true;
      setSelectedIndex((i) => Math.max(0, Math.min(i + 1, displayItems.length - 1)));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      keyboardSelectionRef.current = true;
      setSelectedIndex((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (displayItems[selectedIndex]) {
        onSelect(displayItems[selectedIndex].path);
      }
    } else if (e.key === "Escape") {
      onClose();
    } else if (e.key === "Tab") {
      e.preventDefault();
      const nextMode = mode === "search" ? "switcher" : "search";
      setMode(nextMode);
      onModeChange?.(nextMode);
      setSelectedIndex(0);
    }
  };

  const groupedSearchResults = useMemo(
    () =>
      results.map((result) => ({
        ...result,
        title: getNoteName(result.name),
        snippets: result.matches.slice(0, 3).map((match) => match.value),
      })),
    [results],
  );

  return (
    <div className="sidebar relative flex h-full w-full min-w-0 shrink-0 flex-col overflow-hidden border-t border-[var(--divider-color)] bg-[var(--bg-secondary)] text-[var(--text-primary)]">
      <div className="flex shrink-0 items-center gap-2 border-b border-[var(--border-subtle)] px-3 py-2">
        <div className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md border border-[var(--border-medium)] bg-[var(--bg-primary)] px-2.5">
          <Search size={16} className="shrink-0 text-[var(--text-muted)]" />
          <input
            ref={inputRef}
            className="min-w-0 flex-1 border-0 bg-transparent text-sm text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
            type="text"
            placeholder={mode === "search" ? "Search vault..." : "Quick switch..."}
            value={query}
            onChange={(e) => handleInputChange(e.target.value)}
            onKeyDown={handleKeyDown}
          />
          {query && (
            <button
              aria-label="Clear search"
              className="flex h-5 w-5 cursor-pointer items-center justify-center rounded-full border-0 bg-[var(--bg-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              onClick={() => {
                setQuery("");
                onQueryChange?.("");
              }}
            >
              <X size={12} />
            </button>
          )}
        </div>
      </div>

      <div className="flex shrink-0 items-center justify-between px-4 pb-1 text-xs text-[var(--text-muted)]">
        <span>
          {mode === "search"
            ? `${results.length} result${results.length === 1 ? "" : "s"}`
            : `${displayItems.length} item${displayItems.length === 1 ? "" : "s"}`}
        </span>
        <span>{mode === "search" ? "Best matches" : "Quick switch"}</span>
      </div>

      <div ref={resultsRef} className="motion-search-results min-h-0 flex-1 overflow-y-auto px-3 pb-4">
        {mode === "search" ? (
          searching ? <div role="status" className="flex h-32 items-center justify-center text-xs text-[var(--text-muted)]">Searching…</div>
          : searchState.query === query && searchState.status === "error" ? (
            <div role="alert" className="flex h-32 flex-col items-center justify-center gap-2 text-xs text-[var(--text-muted)]">
              Search could not finish.
              <button className="cursor-pointer border-0 bg-transparent text-[var(--text-primary)] underline" onClick={() => setRetry(value => value + 1)}>Try again</button>
            </div>
          ) : groupedSearchResults.length > 0 ? (
            groupedSearchResults.map((result, index) => (
              <div key={result.path} className="mb-3" data-search-selected={index === selectedIndex ? "true" : undefined} onMouseEnter={() => setSelectedIndex(index)}>
                <button
                  className={`flex w-full cursor-pointer items-center justify-between rounded border-0 px-1 py-1 text-left text-sm hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] ${index === selectedIndex ? "bg-[var(--bg-active)] text-[var(--text-primary)]" : "bg-transparent text-[var(--text-secondary)]"}`}
                  aria-current={index === selectedIndex ? "true" : undefined}
                  onClick={() => onSelect(result.path)}
                  title={result.path}
                >
                  <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">
                    {result.title}
                  </span>
                  <span className="ml-2 text-xs text-[var(--text-muted)]">
                    {result.matches.length}
                  </span>
                </button>
                <div className="overflow-hidden rounded-md border border-[var(--border-medium)] bg-[var(--bg-primary)]">
                  {result.snippets.map((snippet, index) => (
                    <button
                      key={`${result.path}-${index}`}
                      className="block w-full cursor-pointer border-0 border-b border-[var(--border-subtle)] bg-transparent px-3 py-2 text-left text-xs leading-relaxed text-[var(--text-secondary)] last:border-b-0 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      onClick={() => onSelect(result.path)}
                    >
                      ...{highlightText(snippet.slice(0, 220), query)}...
                    </button>
                  ))}
                </div>
              </div>
            ))
          ) : (
            <div className="flex h-32 items-center justify-center text-xs text-[var(--text-muted)]">
              {query ? "No results found" : "Type to search the vault"}
            </div>
          )
        ) : displayItems.length > 0 ? (
          displayItems.map((item: any, index) => (
            <button
              key={item.path}
              data-search-selected={index === selectedIndex ? "true" : undefined}
              className={`flex w-full cursor-pointer items-center gap-2 rounded border-0 px-2 py-1.5 text-left text-sm transition-colors ${
                index === selectedIndex
                  ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                  : "bg-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              }`}
              onClick={() => onSelect(item.path)}
              onMouseEnter={() => setSelectedIndex(index)}
              title={item.path}
            >
              <span className="shrink-0 text-[var(--text-muted)]">
                {item.isStarred ? <Star size={14} /> : item.isRecent ? <Clock size={14} /> : <FileText size={14} />}
              </span>
              <span className="min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap">
                {item.name}
              </span>
            </button>
          ))
        ) : (
          <div className="flex h-32 items-center justify-center text-xs text-[var(--text-muted)]">
            {query ? "No results found" : "Start typing to find notes"}
          </div>
        )}
      </div>
    </div>
  );
}
