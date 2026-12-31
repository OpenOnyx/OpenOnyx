/**
 * Search Modal / Quick Switcher
 *
 * Full-text search across all vault notes with fuzzy matching.
 * Shows recent files when no search query is entered.
 * Supports keyboard navigation (arrow keys + Enter).
 */

import React, {
  useId,
  useState,
  useEffect,
  useRef,
  useMemo,
} from "react";
import { Search, Clock, FileText, Star, X, ChevronDown, ChevronRight, BookmarkPlus } from "lucide-react";
import { SearchResult, FileEntry } from "../../types";
import { getNoteName } from "../../utils/helpers";
import { getAPI } from "../../utils/api";
import { highlightText, SearchPreview } from "./SearchPreview";
import { searchTarget, type SearchTarget } from "../../utils/searchPassage";
import "./SearchModal.css";

interface SearchModalProps {
  vaultName?: string;
  quickSwitcherEnabled?: boolean;
  onClose: () => void;
  onSelect: (path: string, target?: SearchTarget) => void;
  isCurrentVault?: () => boolean;
  recentFiles?: string[];
  starredNotes?: string[];
  fileTree?: FileEntry[];
  initialQuery?: string;
  initialMode?: "search" | "switcher";
  focusRequest?: number;
  onQueryChange?: (query: string) => void;
  onModeChange?: (mode: "search" | "switcher") => void;
  onSaveSearch?: (query: string, mode: "search" | "switcher") => void;
}

const api = getAPI();
const EMPTY_RESULTS: SearchResult[] = [];
const EMPTY_TREE: FileEntry[] = [];

function safeNote(path: string) {
  return /\.md$/i.test(path) && !/^(?:[a-z][\w+.-]*:|[\\/])|[\\\0]/i.test(path)
    && !path.split("/").some(part => !part || part === ".." || part === ".");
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
  vaultName = "Vault",
  quickSwitcherEnabled = true,
  onClose,
  onSelect,
  isCurrentVault,
  recentFiles = [],
  starredNotes = [],
  fileTree = EMPTY_TREE,
  initialQuery = "",
  initialMode = "switcher",
  focusRequest,
  onQueryChange,
  onModeChange,
  onSaveSearch,
}: SearchModalProps) {
  const listId = useId();
  const vaultGuard = useRef(isCurrentVault);
  vaultGuard.current = isCurrentVault;
  const [previews, setPreviews] = useState(true);
  const [query, setQuery] = useState(initialQuery);
  const [searchState, setSearchState] = useState<{
    query: string; results: SearchResult[]; status: "idle" | "loading" | "ready" | "error";
  }>({ query: "", results: [], status: "idle" });
  const [retry, setRetry] = useState(0);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [requestedMode, setMode] = useState(initialMode);
  const mode = quickSwitcherEnabled ? requestedMode : "search";
  const inputRef = useRef<HTMLInputElement>(null);
  const resultsRef = useRef<HTMLDivElement>(null);
  const keyboardSelectionRef = useRef(false);
  const results = mode === "search" && query.trim() && searchState.query === query
    ? searchState.results : EMPTY_RESULTS;
  const searching = mode === "search" && Boolean(query.trim()) &&
    (searchState.query !== query || searchState.status === "loading");

  const allNotes = useMemo(() => getAllNotes(fileTree), [fileTree]);
  const knownPaths = useMemo(() => new Set(allNotes.map(note => note.path)), [allNotes]);

  // Quick filter for switcher mode (just filename matching, no content search)
  const filteredNotes = useMemo(() => {
    if (mode !== "switcher" || !query.trim()) return [];
    const q = query.trim().toLowerCase();
    return allNotes
      .filter(
        (n) =>
          n.name.toLowerCase().includes(q) || n.path.toLowerCase().includes(q),
      )
      .slice(0, 20);
  }, [query, allNotes, mode]);

  useEffect(() => {
    // The palette can invoke Quick Switcher while this panel is already mounted.
    inputRef.current?.focus();
  }, [focusRequest, mode]);

  // Keep input immediate, debounce only the expensive request. Results belong
  // to one query/mode lifetime, so a slower old request cannot overwrite it.
  useEffect(() => {
    setSelectedIndex(0);
    if (resultsRef.current) resultsRef.current.scrollTop = 0;
    if (mode !== "search" || !query.trim()) {
      setSearchState({ query, results: [], status: "idle" });
      return;
    }
    let cancelled = false;
    setSearchState({ query, results: [], status: "loading" });
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          if (vaultGuard.current?.() === false) return;
          const results = await api.search(query);
          if (!cancelled && vaultGuard.current?.() !== false) setSearchState({ query, results, status: "ready" });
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

  function changeMode(next: "switcher" | "search") {
    setMode(next);
    onModeChange?.(next);
    setSelectedIndex(0);
    inputRef.current?.focus();
  }

  type Item = { name: string; path: string; matches?: SearchResult["matches"]; starred?: boolean; recent?: boolean };
  // One set of results drives pointer, keyboard and accessibility selection.
  const displayItems = useMemo<Item[]>(() => {
    if (mode === "search") {
      return results.filter(result => safeNote(result.path) && (!fileTree.length || knownPaths.has(result.path))).map(result => ({
        name: getNoteName(result.name), path: result.path, matches: result.matches,
      }));
    }
    if (query.trim()) return filteredNotes;
    const paths = new Set(allNotes.map(note => note.path));
    const stars = new Set(starredNotes);
    return [...new Set([...starredNotes, ...recentFiles])]
      .filter(path => paths.has(path)).slice(0, 10)
      .map(path => ({ path, name: getNoteName(path), starred: stars.has(path), recent: !stars.has(path) }));
  }, [mode, query, results, filteredNotes, recentFiles, starredNotes, allNotes, knownPaths, fileTree]);

  const current = displayItems[selectedIndex];
  const target = useMemo(() => current?.matches ? searchTarget(query, current.matches) : undefined, [current?.matches, query]);
  function open(item: Item, beside = false) {
    if (isCurrentVault && !isCurrentVault()) return;
    if (mode !== "search" || !knownPaths.has(item.path)) {
      onSelect(item.path);
      return;
    }
    const passage = item === current ? target : searchTarget(query, item.matches ?? []);
    if (beside) {
      document.dispatchEvent(new CustomEvent("studio:open-beside", { detail: { path: item.path, passage } }));
      onClose();
    } else onSelect(item.path, passage);
  }

  useEffect(() => {
    if (!keyboardSelectionRef.current) return;
    keyboardSelectionRef.current = false;
    resultsRef.current?.querySelector<HTMLElement>('[data-search-selected="true"]')
      ?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [selectedIndex, displayItems]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) {
      e.stopPropagation();
      return;
    }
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
        open(displayItems[selectedIndex], e.ctrlKey || e.metaKey);
      }
    } else if (e.key === "Escape") {
      onClose();
    } else if (e.key === "Tab" && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && quickSwitcherEnabled) {
      e.preventDefault();
      changeMode(mode === "search" ? "switcher" : "search");
    }
  };

  const content = mode === "search";
  const failed = content && searchState.query === query && searchState.status === "error";
  const selection = displayItems[selectedIndex] ? listId + "-" + selectedIndex : undefined;

  return (
    <div className="sidebar onyx-note-search">
      <div className="ns-modes" role="group" aria-label="Search in">
        <button type="button" aria-pressed={!content} disabled={!quickSwitcherEnabled}
          title={quickSwitcherEnabled ? "Search note names and paths" : "Quick Switcher is disabled"}
          onClick={() => changeMode("switcher")}>Notes</button>
        <button type="button" aria-pressed={content} title="Search note content"
          onClick={() => changeMode("search")}>Content</button>
      </div>
      {/* Tab switches modes in the field. Keep secondary actions reachable with Shift+Tab. */}
      {!searching && !failed && displayItems.length > 0 && (
        <div className="ns-summary">
          <span aria-live="polite">{!query.trim() ? "Starred and recent"
            : displayItems.length + (displayItems.length === 1 ? " result" : " results")}</span>
          {content && (
            <button type="button" aria-expanded={previews} aria-controls={listId}
              onClick={() => setPreviews(value => !value)}>
              {previews ? <ChevronDown size={13} /> : <ChevronRight size={13} />} Previews
            </button>
          )}
        </div>
      )}
      <div className="ns-field">
        <Search size={16} />
        {onSaveSearch && query.trim() && (
          <button type="button" aria-label="Save search" title="Save search"
            onClick={() => onSaveSearch(query.trim(), mode)}><BookmarkPlus size={15} /></button>
        )}
        {query && (
          <button type="button" aria-label="Clear search" onClick={() => {
            handleInputChange(""); inputRef.current?.focus();
          }}><X size={14} /></button>
        )}
        <input ref={inputRef} type="text" role="combobox" aria-autocomplete="list"
          aria-label={content ? "Search note content" : "Search note names and paths"}
          aria-controls={listId} aria-expanded="true" aria-activedescendant={selection}
          placeholder={content ? "Search vault..." : "Quick switch..."} autoComplete="off" spellCheck={false}
          value={query} onChange={event => handleInputChange(event.target.value)} onKeyDown={handleKeyDown} />
      </div>
      {searching ? <div className="ns-message" role="status">Searching…</div>
        : failed ? <div className="ns-message" role="alert">
          Search could not finish.
          <button type="button" onClick={() => setRetry(value => value + 1)}>Try again</button>
        </div> : !displayItems.length && (
          <div className="ns-message" role="status">
            {query.trim() ? "No results found" : content ? "Type to search the vault" : "Start typing to find notes"}
          </div>
        )}
      <div ref={resultsRef} id={listId} className="motion-search-results ns-results" role="listbox"
        aria-label={content ? "Content matches" : "Notes"} aria-busy={searching}>
        {displayItems.map((item, index) => {
          const folder = item.path.split("/").slice(0, -1).join(" / ");
          const Icon = item.starred ? Star : item.recent ? Clock : FileText;
          return (
            <button key={item.path} id={listId + "-" + index} type="button" role="option" tabIndex={-1}
              className="ns-item" title={item.path} aria-selected={index === selectedIndex}
              data-search-selected={index === selectedIndex ? "true" : undefined}
              onMouseDown={event => event.preventDefault()} onClick={event => open(item, event.ctrlKey || event.metaKey)}
              onPointerMove={event => {
                if (event.pointerType === "mouse" && (event.movementX || event.movementY)) setSelectedIndex(index);
              }}>
              <Icon size={16} />
              <span className="ns-name">{highlightText(item.name, query)}</span>
              <span className="ns-folder">{folder ? highlightText(folder, query) : vaultName}</span>
              {!!item.matches?.length && <span className="ns-count">{item.matches.length}</span>}
              {previews && item.matches?.slice(0, 3).map((match, i) => {
                const start = Math.max(0, match.value.toLowerCase().indexOf(query.trim().toLowerCase()) - 32);
                return <span className="ns-preview" key={i}>
                  {start > 0 && "…"}{highlightText(match.value.slice(start, start + 180), query)}
                </span>;
              })}
            </button>
          );
        })}
      </div>
      {content && previews && current && target && knownPaths.has(current.path) && (
        <SearchPreview
          key={current.path}
          path={current.path}
          target={target}
          vaultName={vaultName}
          anchor={resultsRef}
          isCurrentVault={isCurrentVault}
          onOpen={beside => open(current, beside)}
        />
      )}
    </div>
  );
}
