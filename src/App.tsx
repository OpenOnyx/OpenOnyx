/**
 * App - Root Application Component
 *
 * Manages the global application state including vault selection,
 * theme, active notes, and layout. Coordinates between all major
 * components via prop drilling (simple and predictable for this scale).
 */

import { recordRevision } from "./utils/noteHistory";
import React, {
  useState,
  useEffect,
  useLayoutEffect,
  useCallback,
  useRef,
  useMemo,
} from "react";
// Patch HTMLElement.prototype with Obsidian DOM helpers (must be before any plugin code)
import './lib/obsidian-api/dom-extensions';
import { requestAdjacentHeading } from "./utils/adjacentHeading";
import { requestSearchPassage, type SearchTarget } from "./utils/searchPassage";
import { bookmarkFile, moveBookmark, sameBookmark, saveBookmarkEntry } from "./utils/bookmarks";
import { FocusSession } from "./components/focus/FocusSession";
import { Toast, type Notification as ToastNotification } from "./components/layout/Toast";
import { TitleBar } from "./components/layout/TitleBar";
import { Sidebar } from "./components/layout/Sidebar";
import { Editor } from "./components/editor/Editor";
import { EditorHeader } from "./components/editor/EditorHeader";
import { FormattingToolbar } from "./components/layout/FormattingToolbar";
import { LeafPaneEditor } from "./components/layout/LeafPaneEditor";
import { NewTabView } from "./components/layout/NewTabView";
import { BookmarksPanel } from "./components/layout/BookmarksPanel";
import { BacklinksPanel } from "./components/panels/BacklinksPanel";
import { RightSidebar, RightSidebarTabType } from "./components/layout/RightSidebar";
import { StatusBar } from "./components/layout/StatusBar";
import {
  WelcomeScreen,
  type VaultEntryAction,
  type VaultEntryTransitionPhase,
} from "./components/settings/WelcomeScreen";
import { Modal } from "./components/modals/Modal";
import { Ribbon } from "./components/layout/Ribbon";
import { OutlinePane } from "./components/panels/OutlinePane";
import { PanelResizeHandles, useFloatingPanel } from "./hooks/useFloatingPanel";
import { GripVertical } from "lucide-react";
import { NoteToolsMenu } from "./components/layout/NoteToolsMenu";
import { OutgoingLinksPanel } from "./components/panels/OutgoingLinksPanel";
import { isNoteTool } from "./utils/noteTools";
import { UnlinkedMentionsPanel } from "./components/panels/UnlinkedMentionsPanel";
import type { AppSettings } from "./types/settings";
import { resolveStudioAccent, resolveThemeSetting } from "./styles/themePresets";
import { DEFAULT_SETTINGS, normalizeFontFamily } from "./types/settings";

import { folderFromTab, folderTabName, folderTabPath, replaceFolderTab } from "./utils/folderTabs";
const FolderOverview = React.lazy(() => import("./components/layout/FolderOverview").then(m => ({ default: m.FolderOverview })));
const GraphView = React.lazy(() => import("./components/graph/GraphView").then((m) => ({ default: m.GraphView })));
const AIKnowledgeGraph = React.lazy(() => import("./components/graph/AIKnowledgeGraph").then((m) => ({ default: m.AIKnowledgeGraph })));
const CanvasView = React.lazy(() => import("./components/canvas/CanvasView").then((m) => ({ default: m.CanvasView })));
const SearchModal = React.lazy(() => import("./components/modals/SearchModal").then((m) => ({ default: m.SearchModal })));
const MovePicker = React.lazy(() => import("./components/modals/MovePicker").then(m => ({ default: m.MovePicker })));
const BookmarkModal = React.lazy(() => import("./components/modals/BookmarkModal").then((m) => ({ default: m.BookmarkModal })));
const DailyCalendar = React.lazy(() => import("./components/modals/DailyCalendar").then(m => ({ default: m.DailyCalendar })));
const QuickCapture = React.lazy(() => import("./components/modals/QuickCapture").then(m => ({ default: m.QuickCapture })));
const CommandPalette = React.lazy(() => import("./components/modals/CommandPalette").then((m) => ({ default: m.CommandPalette })));
const VaultManager = React.lazy(() => import("./components/settings/VaultManager").then((m) => ({ default: m.VaultManager })));
const SettingsPage = React.lazy(() => import("./components/settings/SettingsPage").then((m) => ({ default: m.SettingsPage })));
const ExportPreview = React.lazy(() => import("./components/modals/ExportPreview").then(m => ({ default:m.ExportPreview })));
const TemplateModal = React.lazy(() => import("./components/modals/TemplateModal").then((m) => ({ default: m.TemplateModal })));
const SpacesPage = React.lazy(() => import("./components/spaces/SpacesPage").then((m) => ({ default: m.SpacesPage })));
const DatabaseView = React.lazy(() => import("./components/settings/DatabaseView").then((m) => ({ default: m.DatabaseView })));
import {
  markEmbeddingTyping,
  loadStore,
  removeEmbedding,
  renameEmbeddingPath,
  renameEmbeddingsByPrefix,
  removeEmbeddingsByPrefix,
  findSimilar,
  applyHistoryWeighting,
  loadSuggestionHistory,
  loadTransitionMap,
  recordSuggestion,
  recordIgnoredSuggestions,
  getTransitionBoost,
  recordTransition,
  resetEmbeddingsStore,
  areEmbeddingsAvailable,
  type EmbeddingStore,
} from "./utils/embeddings";
import { getAnnotation, getCachedAnnotation, generateFirstThoughtExpansion } from "./utils/ai-core";
import { startEmbeddingResponsivenessMonitor } from "./utils/embedding-performance";
import { collectAllMdMetadata, initializeVault, enqueueJob, startProcessing, cancelNoteJobs, setQueueStatusCallback, resetQueueState, type QueueStatus } from "./utils/background-queue";
import { type LinkType } from "./components/ai/SuggestionBanner";
import { enrichSuggestions, type EnrichedSuggestion } from "./utils/suggestion-enrichment";
import { resetSynthesisCache } from "./utils/synthesis";
import { clearCache as clearSpacesCache } from "./utils/spaces-store";
import {
  BookOpen,
  Pin,
  PinOff,
  X,
  Bookmark,
  ChevronRight,
  Clipboard,
  Copy,
  ExternalLink,
  FileDown,
  FileText,
  FolderInput,
  FolderOpen,
  Layout,
  Link as LinkIcon,
  PanelBottomOpen,
  Pencil,
  Replace,
  Search,
  Trash2,
} from "lucide-react";
import { Tab, ViewMode, Theme, Command, FileEntry, PaneNode, PaneLeaf, BookmarkEntry, BookmarkTarget } from "./types";
import {
  SplitPaneContainer,
  createLeaf,
  findLeafWithTab,
  findFirstLeaf,
  findLeafById,
  collectAllTabs,
  insertTabIntoLeaf,
  setActiveTabInLeaf,
  moveTabInTree,
  splitLeaf,
} from "./components/layout/SplitPaneContainer";
import type { PluginCommand, PluginRibbonAction, PluginStatusBarItem, PluginRegistration, PluginSettingTabRegistration } from "./types/plugin";
import { getNoteName, generateId, debounce, isDarkTheme } from "./utils/helpers";
import { useAppCommands } from "./hooks/useAppCommands";
import { useRenameNote } from "./hooks/useRenameNote";
import { reconcilePaneTabs } from "./utils/reconcilePaneTabs";
import { readOrCreateMarkdown } from "./utils/readOrCreateMarkdown";
import { readStartupWorkspace, type StartupWorkspace } from "./utils/startupWorkspace";
import { DraftContext, DraftStatus } from "./context/DraftStatus";
import { BoundedTextCache, NoteTextRef, NoteSnapshot, type NoteContent } from "./utils/boundedTextCache";
import { useTauriVaultIndex } from "./hooks/useTauriVaultIndex";
import { useVaultSession } from "./hooks/useVaultSession";
import { useLayoutGroups } from "./hooks/useLayoutGroups";
import { captureWorkspace, restoreWorkspace, resumeHeading } from "./utils/savedWorkspaces";
import { useInlineSuggestions } from "./hooks/useInlineSuggestions";
import { useFileOperations } from "./hooks/useFileOperations";
import { rewriteWikiLinks } from "./utils/wikiLinks";
import {
  getUngroupedTabsToPreserve,
  isUngroupedTab,
  mergePaneTabsWithPreservedUngrouped,
} from "./utils/tabGroups";
import { matchesSelection, nativeGeneration } from "./utils/vault-transition";
import { getAPI } from "./utils/api";
import { importDocumentFile, pickDocumentFiles } from "./utils/documentImport";
import type { PluginManager } from "./lib/pluginManager";
import type { OOApp } from "./lib/obsidian-api/app";
import { TFile } from "./lib/obsidian-api";
import { PluginPermissionModal } from "./components/plugins/PluginPermissionModal";
import { PluginViewPanel } from "./components/plugins/PluginViewPanel";
import type { PluginPermission, PluginManifest } from "./types/plugin";
import {
  FTUXState,
  loadFTUXState,
  saveFTUXState,
} from "./utils/ftux";
import { canRunPluginTool, runPluginTool } from "./utils/pluginToolCommands";
import { LibraryResizer, libraryBounds } from "./components/layout/LibraryResizer";
import { observeWritingColumn } from "./utils/writingColumn";
import { readStudioPreference, writeStudioPreference } from "./utils/studioTools";
import { readData, writeData } from "./utils/disk-store";
import { DragCtx, DragContextData } from "./context/DragContext";
import { initializePersistedUserDatabase } from "./lib/userDatabase";

type AppPluginViewAction = {
  id: string;
  icon: string;
  title: string;
  el: HTMLElement;
};

type AppPluginViewInfo = {
  viewType: string;
  displayText: string;
  icon: string;
  containerEl: HTMLElement;
  side: 'left' | 'right' | 'main';
  pluginId?: string;
  leaf?: any;
  visible?: boolean;
  actions?: AppPluginViewAction[];
};

function setWritableViewProperty(view: any, key: string, value: unknown): void {
  for (let target = view; target; target = Object.getPrototypeOf(target)) {
    const descriptor = Object.getOwnPropertyDescriptor(target, key);
    if (!descriptor) continue;
    if (!descriptor.writable && !descriptor.set) return;
    break;
  }
  view[key] = value;
}
import {
  initGlobalKeybindings,
  setGlobalKeybindingsEnabled,
} from "./keybindings/globalKeys";
import { GroupModal } from "./components/modals/GroupModal";
const api = getAPI();
const MIN_EDITOR_FONT_SIZE = 12;
const MAX_EDITOR_FONT_SIZE = 24;
type FontZoomScope = "both" | "editor" | "preview";
type GraphMode = "manual" | "ai";

function collectAllActiveTabPaths(node: PaneNode): string[] {
  if ('children' in node && Array.isArray(node.children)) {
    return [
      ...collectAllActiveTabPaths(node.children[0]),
      ...collectAllActiveTabPaths(node.children[1]),
    ];
  } else if ('tabs' in node && Array.isArray(node.tabs)) {
    const activeTab = node.tabs.find((t) => t.id === node.activeTabId);
    return isHostEditableMarkdownPath(activeTab?.path) ? [activeTab.path] : [];
  }
  return [];
}

type RGB = { r: number; g: number; b: number };

const clampByte = (value: number): number =>
  Math.max(0, Math.min(255, Math.round(value)));

const hexToRgb = (hex: string): RGB | null => {
  const raw = hex.trim().replace("#", "");
  if (raw.length === 3) {
    const [r, g, b] = raw.split("").map((c) => parseInt(c + c, 16));
    if ([r, g, b].some(Number.isNaN)) return null;
    return { r, g, b };
  }
  if (raw.length === 6) {
    const r = parseInt(raw.slice(0, 2), 16);
    const g = parseInt(raw.slice(2, 4), 16);
    const b = parseInt(raw.slice(4, 6), 16);
    if ([r, g, b].some(Number.isNaN)) return null;
    return { r, g, b };
  }
  return null;
};

const rgbToHex = ({ r, g, b }: RGB): string => {
  const toHex = (v: number) => clampByte(v).toString(16).padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
};

const mixRgb = (from: RGB, to: RGB, ratio: number): RGB => {
  const t = Math.max(0, Math.min(1, ratio));
  return {
    r: from.r + (to.r - from.r) * t,
    g: from.g + (to.g - from.g) * t,
    b: from.b + (to.b - from.b) * t,
  };
};

const rgbToRgba = ({ r, g, b }: RGB, alpha: number): string =>
  `rgba(${clampByte(r)}, ${clampByte(g)}, ${clampByte(b)}, ${Math.max(
    0,
    Math.min(1, alpha),
  ).toFixed(3)})`;

const relativeLuminance = ({ r, g, b }: RGB): number => {
  const toLinear = (channel: number) => {
    const value = channel / 255;
    return value <= 0.03928
      ? value / 12.92
      : Math.pow((value + 0.055) / 1.055, 2.4);
  };
  const rl = toLinear(r);
  const gl = toLinear(g);
  const bl = toLinear(b);
  return 0.2126 * rl + 0.7152 * gl + 0.0722 * bl;
};

const getReadableTextOn = (bg: RGB): string =>
  relativeLuminance(bg) > 0.5 ? "#0a0a0a" : "#f5f5f5";

const CUSTOM_THEME_VARIABLES = [
  "--accent-color",
  "--color-base-00",
  "--color-base-05",
  "--color-base-10",
  "--color-base-20",
  "--color-base-25",
  "--color-base-30",
  "--color-base-35",
  "--color-base-40",
  "--color-base-50",
  "--color-base-60",
  "--color-base-70",
  "--color-base-100",
  "--bg-primary",
  "--bg-secondary",
  "--bg-tertiary",
  "--bg-elevated",
  "--bg-launcher",
  "--bg-tree",
  "--bg-toolbar",
  "--bg-hover",
  "--bg-active",
  "--bg-glass",
  "--bg-input",
  "--text-primary",
  "--text-secondary",
  "--text-tertiary",
  "--text-muted",
  "--text-faint",
  "--text-link",
  "--color-accent",
  "--color-accent-1",
  "--color-accent-2",
  "--accent-primary",
  "--accent-secondary",
  "--text-on-accent",
  "--accent-glow",
  "--scrollbar-thumb",
  "--scrollbar-thumb-hover",
  "--border-subtle",
  "--border-medium",
  "--border-strong",
  "--divider-color",
  "--titlebar-background",
  "--titlebar-background-focused",
  "--titlebar-text-color",
  "--titlebar-text-color-focused",
  "--status-bar-background",
  "--status-bar-text-color",
  "--tab-container-background",
  "--tab-background-active",
  "--tab-text-color",
  "--tab-text-color-active",
  "--tab-text-color-focused",
  "--tab-text-color-focused-active",
  "--tab-text-color-focused-active-current",
  "--nav-item-color",
  "--nav-item-color-hover",
  "--nav-item-color-active",
  "--nav-item-color-selected",
  "--nav-item-background-hover",
  "--nav-item-background-active",
  "--nav-item-background-selected",
  "--editor-caret",
  "--editor-selection",
  "--editor-selection-focused",
  "--editor-active-line",
  "--editor-active-line-border",
  "--editor-heading",
  "--editor-heading-marker",
  "--editor-link",
  "--editor-link-hover",
  "--editor-tag",
  "--editor-tag-bg",
  "--editor-code",
  "--editor-muted-token",
  "--editor-emphasis",
  "--editor-search-match",
  "--editor-search-match-border",
  "--editor-search-active",
  "--editor-search-active-border",
  "--graph-edge-color",
  "--graph-node-color",
  // Obsidian-standard aliases for plugin compatibility
  "--background-primary",
  "--background-primary-alt",
  "--background-secondary",
  "--background-secondary-alt",
  "--background-modifier-border",
  "--background-modifier-form-field",
  "--background-modifier-error",
  "--background-modifier-success",
  "--background-modifier-box-shadow",
  "--text-normal",
  "--text-accent",
  "--text-accent-hover",
  "--interactive-normal",
  "--interactive-hover",
  "--interactive-accent",
  "--interactive-accent-hover",
  "--interactive-accent-hsl",
  "--link-color",
  "--link-color-hover",
] as const;

const isCanvasFile = (path: string) => path.toLowerCase().endsWith(".canvas");
const isExcalidrawFile = (path: string) => {
  const normalized = path.toLowerCase();
  return normalized.endsWith(".excalidraw") || normalized.endsWith(".excalidraw.md");
};
const isStandaloneExcalidrawFile = (path: string) => {
  const normalized = path.toLowerCase();
  return normalized.endsWith(".excalidraw") && !normalized.endsWith(".excalidraw.md");
};
const isHostEditableMarkdownPath = (path: string | null | undefined): path is string => {
  if (!path) return false;
  if (path === "__new_tab__" || path === GRAPH_TAB_PATH || path === SPACES_TAB_PATH) return false;
  if (path.startsWith("__")) return false;
  if (isCanvasFile(path) || isExcalidrawFile(path)) return false;
  return path.toLowerCase().endsWith(".md");
};
const clampGlobalFileMenuPosition = (x: number, y: number, width = 205, height = 430) => {
  const margin = 8;
  return {
    x: Math.min(Math.max(margin, x - width), Math.max(margin, window.innerWidth - width - margin)),
    y: Math.min(Math.max(margin, y + 4), Math.max(margin, window.innerHeight - height - margin)),
  };
};
const isKanbanBoard = (frontmatter: Record<string, unknown> | undefined) =>
  typeof frontmatter?.['kanban-plugin'] === 'string'
  && frontmatter['kanban-plugin'].replace(/["']/g, '').toLowerCase() === 'board';
const GRAPH_TAB_PATH = "__graph__.view";
const SPACES_TAB_PATH = "__spaces__.view";



import {
  FIRST_THOUGHT_EXPANSION_IDLE_MS,
  randomInt,
  FIRST_THOUGHT_PROMPTS,
  FIRST_THOUGHT_GHOST_EXAMPLES,
  type FirstThoughtExpandableIntent,
  type FirstThoughtNonExpandableIntent,
  type FirstThoughtIntentClassification,
  type FirstThoughtIntentType,
  type FirstThoughtContext,
  type FirstThoughtSemanticIntent,
  type FirstThoughtTemplate,
  type FirstThoughtExpansionPlan,
  TRANSITION_STOP_WORDS,
  getMeaningfulWordCount,
  normalizeFirstThoughtDraft,
  inferTopic,
  inferFirstThoughtSemanticIntent,
  classifyFirstThoughtIntent,
  getFirstThoughtExpansionPlan,
  expandFirstThoughtDraft,
  extractConceptTokens,
  deriveCurrentConcept,
  getTransitionLikelihood,
} from "./utils/firstThought";

import { syncEngine, type SyncStatus } from "./lib/syncEngine";
import { collaborationEngine, type CollabStatus } from "./lib/collaborationEngine";
import { localDB, LocalGroup } from "./lib/localdb";
import { authManager } from "./lib/auth";
import { isSupabaseConfigured } from "./lib/supabase";
import { v4 as uuidv4 } from "uuid";

const resizerClass =
  "resizer relative z-10 w-1 shrink-0 cursor-ew-resize bg-transparent transition-colors duration-100 after:absolute after:inset-y-0 after:left-px after:w-0.5 after:bg-[var(--divider-color)] after:opacity-100 hover:after:left-0.5 hover:after:w-[3px] hover:after:bg-[var(--interactive-accent)] active:after:left-0.5 active:after:w-[3px] active:after:bg-[var(--interactive-accent)]";

type VaultSelection = { path: string | null; generation: number; nativeGeneration: number };
const EMPTY_TREE: FileEntry[] = [];

export default function App() {
  // ── Global State ────────────────────────────────────
  // A successful selection starts a new lifetime even when the path repeats.
  // Carry it with the tree so queued React updates cannot cross selections.
  const [{ selection, tree }, setVault] = useState<{
    selection: VaultSelection;
    tree: FileEntry[] | null;
  }>({ selection: { path: null, generation: 0, nativeGeneration: 0 }, tree: null });
  const vaultPath = selection.path;
  const fileTree = tree ?? EMPTY_TREE;
  const [askContext, setAskContext] = useState<{ text: string; path: string } | null>(null);
  const activeSelection = useRef(selection);
  const [closedPaths, setClosedPaths] = useState<string[]>([]);
  const reopening = useRef<VaultSelection | null>(null);
  const invalidateLibraryPreview = useRef<((path: string, refresh?: boolean) => void) | null>(null);
  const setVaultPath = useCallback((path: string | null) => {
    const next = { path, generation: activeSelection.current.generation + 1, nativeGeneration: nativeGeneration(api) };
    setAskContext(null);
    setShowQuickCapture(false);
    setQuote(undefined);
    setShowDailyCalendar(false);
    setStarredNotes([]);
    setBookmarkTarget(null);
    setBookmarkJump(null);
    setClosedPaths([]);
    setShowTemplateModal(false);
    setExportRequest(undefined);
    setRecentFiles([]);
    setSearchInitialQuery("");
    activeSelection.current = next;
    setVault({ selection: next, tree: null });
    return next;
  }, []);
  const publishTree = useCallback((owner: VaultSelection, entries: FileEntry[]) => {
    if (!owner.path || activeSelection.current !== owner) return false;
    setVault(current => current.selection === owner ? { selection: owner, tree: entries } : current);
    return true;
  }, []);
  const [previouslyOpenedVaults, setPreviouslyOpenedVaults] = useState<string[]>([]);
  const [showVaultManager, setShowVaultManager] = useState(false);
  const [collabStatus, setCollabStatus] = useState<CollabStatus>({ state: 'idle' });
  const [syncStatus, setSyncStatus] = useState<SyncStatus | null>(null);
  const [showSidebar, setShowSidebar] = useState(false);
  const [libraryPinned, setLibraryPinned] = useState(() => readStudioPreference<boolean>("library-pinned", false) === true);
  const [toolsPinned, setToolsPinned] = useState(() => readStudioPreference<boolean>("tools-pinned", false) === true);
  useEffect(() => { writeStudioPreference("library-pinned", libraryPinned); }, [libraryPinned]);
  useEffect(() => { writeStudioPreference("tools-pinned", toolsPinned); }, [toolsPinned]);
  const libraryFloat = useFloatingPanel("library", "left", 300, 250);
  const toolsFloat = useFloatingPanel("tools", "right", 330, 260);
  const [showRightSidebar, setShowRightSidebar] = useState(false);
  const [renderRightSidebar, setRenderRightSidebar] = useState(true);
  const [isNativeFullScreen, setIsNativeFullScreen] = useState(false);
  const [showGraph, setShowGraph] = useState(false);
  const [graphMode, setGraphMode] = useState<GraphMode>("manual");
  const [graphFullScreen, setGraphFullScreen] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const [showBookmarks, setShowBookmarks] = useState(false);
  const [folderRevealRequest, setFolderRevealRequest] = useState<{
    selection: VaultSelection;
    path: string;
    nonce: number;
    filePath?: string;
  } | null>(null);
  const [bookmarkStore, setBookmarkStore] = useState<{
    vaultPath: string | null;
    items: BookmarkEntry[];
  }>({ vaultPath: null, items: [] });
  const [bookmarkTarget, setBookmarkTarget] = useState<BookmarkTarget | null>(null);
  const [bookmarkJump, setBookmarkJump] = useState<BookmarkTarget | null>(null);
  const setBookmarkModalPath = useCallback((path: string) => setBookmarkTarget({ path }), []);
  const [searchInitialQuery, setSearchInitialQuery] = useState("");
  const [searchInitialMode, setSearchInitialMode] = useState<"search" | "switcher">("switcher");
  const [quickSwitcherRequest, setQuickSwitcherRequest] = useState(0);
  const [showQuickCapture, setShowQuickCapture] = useState(false);
  const [quote, setQuote] = useState<{ text: string; path?: string }>();
  const [showDailyCalendar, setShowDailyCalendar] = useState(false);
  const [showCommandPalette, setShowCommandPalette] = useState(false);
  const [rightSidebarTab, setRightSidebarTab] = useState<RightSidebarTabType>(() => {
    const saved = readStudioPreference<unknown>("tools-section", null);
    return isNoteTool(saved) ? saved : "outline";
  });
  useEffect(() => {
    if (isNoteTool(rightSidebarTab)) writeStudioPreference("tools-section", rightSidebarTab);
  }, [rightSidebarTab]);
  const [activeUsers, setActiveUsers] = useState<any[]>([]);
  const [focusMode, setFocusMode] = useState(false);
  const toggleFocusMode = useCallback(() => setFocusMode(value => !value), []);
  useEffect(() => setFocusMode(false), [vaultPath]);
  const [showSettings, setShowSettings] = useState(false);
  const [settingsSection, setSettingsSection] = useState<string>("home");

  const bookmarks = bookmarkStore.vaultPath === vaultPath ? bookmarkStore.items : [];
  const bookmarkDestination: BookmarkTarget | null = bookmarkTarget && !bookmarkTarget.kind
    && bookmarkFile(fileTree, bookmarkTarget.path)?.isDirectory ? { ...bookmarkTarget, kind: "folder" } : bookmarkTarget;
  const existingBookmark = bookmarkDestination && bookmarks.find(entry => sameBookmark(entry, bookmarkDestination));

  // Keep tool state alive across closing and reopening the floating surface.
  useEffect(() => { if (showRightSidebar) setRenderRightSidebar(true); }, [showRightSidebar]);
  useEffect(() => {
    const clear = () => setAskContext(null);
    const capture = (event: Event) => {
      if (activeSelection.current === selection && matchesSelection(api, selection.path, selection.nativeGeneration)) {
        setAskContext((event as CustomEvent).detail);
      }
    };
    const open = () => { document.dispatchEvent(new CustomEvent("studio:capture-selection")); setRightSidebarTab("ai"); setShowRightSidebar(true); };
    window.addEventListener("openonyx:vault-changing", clear);
    document.addEventListener("studio:selection-context", capture);
    document.addEventListener("studio:open-ask", open);
    return () => {
      window.removeEventListener("openonyx:vault-changing", clear);
      document.removeEventListener("studio:selection-context", capture);
      document.removeEventListener("studio:open-ask", open);
    };
  }, [selection]);
  useEffect(() => {
    if (showRightSidebar && !toolsPinned && window.innerWidth < 1000 && !libraryPinned) setShowSidebar(false);
  }, [showRightSidebar, toolsPinned, libraryPinned]);
  useEffect(() => {
    if (showSidebar && !libraryPinned && window.innerWidth < 1000 && !toolsPinned) setShowRightSidebar(false);
  }, [showSidebar, toolsPinned, libraryPinned]);
  const bookmarkGroups = useMemo(
    () => Array.from(new Set(bookmarks.map((bookmark) => bookmark.group).filter(Boolean))).sort(),
    [bookmarks],
  );

  useEffect(() => {
    initializePersistedUserDatabase();
  }, []);

  useEffect(() => {
    if (!vaultPath) {
      setBookmarkStore({ vaultPath: null, items: [] });
      return;
    }
    try {
      const saved = localStorage.getItem(`openonyx-bookmarks:${vaultPath}`);
      const items = saved ? JSON.parse(saved) as BookmarkEntry[] : [];
      setBookmarkStore({ vaultPath, items: Array.isArray(items) ? items.filter(item => item &&
        typeof item.id === "string" && typeof item.path === "string" && typeof item.group === "string"
        && typeof item.title === "string" && (item.query === undefined || typeof item.query === "string")
        && (item.heading === undefined || typeof item.heading === "string")) : [] });
    } catch {
      setBookmarkStore({ vaultPath, items: [] });
    }
  }, [vaultPath]);

  useEffect(() => {
    if (!vaultPath || bookmarkStore.vaultPath !== vaultPath) return;
    localStorage.setItem(
      `openonyx-bookmarks:${vaultPath}`,
      JSON.stringify(bookmarkStore.items),
    );
  }, [bookmarkStore, vaultPath]);

  const saveBookmark = (value: Omit<BookmarkEntry, "id" | "createdAt">) => {
    if (!ownsSelection(selection)) return;
    const incoming = { ...value, id: uuidv4(), createdAt: Date.now() };
    setBookmarkStore(previous => ({
      vaultPath,
      items: saveBookmarkEntry(previous.vaultPath === vaultPath ? previous.items : [], incoming),
    }));
  };

  const removeBookmark = useCallback((id: string) => {
    setBookmarkStore((previous) => ({
      ...previous,
      items: previous.items.filter((bookmark) => bookmark.id !== id),
    }));
  }, []);

  const removeBookmarksForPath = useCallback((path: string, isDirectory: boolean) => {
    const prefix = `${path.replace(/\/$/, "")}/`;
    setBookmarkStore((previous) => ({
      ...previous,
      items: previous.items.filter((bookmark) => (
        isDirectory ? bookmark.path !== path && !bookmark.path.startsWith(prefix) : bookmark.path !== path
      )),
    }));
  }, []);

  const remapBookmarkPaths = useCallback((oldPath: string, newPath: string, isDirectory: boolean) => {
    const oldPrefix = `${oldPath.replace(/\/$/, "")}/`;
    const newPrefix = `${newPath.replace(/\/$/, "")}/`;
    setBookmarkStore((previous) => ({
      ...previous,
      items: previous.items.map((bookmark) => {
        if (bookmark.path === oldPath) return { ...bookmark, path: newPath };
        if (isDirectory && bookmark.path.startsWith(oldPrefix)) {
          return { ...bookmark, path: `${newPrefix}${bookmark.path.slice(oldPrefix.length)}` };
        }
        return bookmark;
      }),
    }));
  }, []);

  useEffect(() => {
    const handleOpenSettings = (e: Event) => {
      const customEvent = e as CustomEvent<{ section?: string }>;
      if (customEvent.detail?.section) {
        setSettingsSection(customEvent.detail.section);
      } else {
        setSettingsSection("home");
      }
      setShowSettings(true);
    };
    window.addEventListener("open-settings", handleOpenSettings);
    return () => window.removeEventListener("open-settings", handleOpenSettings);
  }, []);

  const [exportRequest, setExportRequest] = useState<import("./components/modals/ExportPreview").ExportRequest>();
  const [showTemplateModal, setShowTemplateModal] = useState(false);
  const [showUnlinkedMentions, setShowUnlinkedMentions] = useState(false);
  const [showThoughtModel, setShowThoughtModel] = useState(false);
  const [showCanvas, setShowCanvas] = useState(false);
  const [canvasFilePath, setCanvasFilePath] = useState<string | null>(null);
  const [canvasFullScreen, setCanvasFullScreen] = useState(false);

  const handleToggleBacklinks = useCallback(() => {
    if (!showRightSidebar) {
      setShowRightSidebar(true);
      setRightSidebarTab("backlinks");
    } else if (rightSidebarTab === "backlinks") {
      setShowRightSidebar(false);
    } else {
      setRightSidebarTab("backlinks");
    }
  }, [showRightSidebar, rightSidebarTab]);

  const handleToggleOutgoingLinks = useCallback(() => {
    if (!showRightSidebar) {
      setShowRightSidebar(true);
      setRightSidebarTab("outgoing");
    } else if (rightSidebarTab === "outgoing") {
      setShowRightSidebar(false);
    } else {
      setRightSidebarTab("outgoing");
    }
  }, [showRightSidebar, rightSidebarTab]);

  const handleToggleOutline = useCallback(() => {
    if (!showRightSidebar) {
      setShowRightSidebar(true);
      setRightSidebarTab("outline");
    } else if (rightSidebarTab === "outline") {
      setShowRightSidebar(false);
    } else {
      setRightSidebarTab("outline");
    }
  }, [showRightSidebar, rightSidebarTab]);

  const handleSelectRightTab = useCallback((tab: RightSidebarTabType) => {
    setShowRightSidebar(true);
    setRightSidebarTab(tab);
  }, []);
  const [settings, setSettings] = useState<AppSettings>(() => {
    // Load settings from localStorage on initial render
    try {
      const saved = localStorage.getItem("openonyx-settings");
      if (saved) {
        const parsed = JSON.parse(saved);
        parsed.theme = resolveThemeSetting(parsed.theme);
        // Only older palettes ever shipped the retired violet default.
        if (parsed.theme !== "onyx" && parsed.accentColor === "#8b5cf6") parsed.accentColor = DEFAULT_SETTINGS.accentColor;
        parsed.fontFamily = normalizeFontFamily(parsed.fontFamily);
        return { ...DEFAULT_SETTINGS, ...parsed };
      }
    } catch (e) {
      console.error("Failed to load settings:", e);
    }
    return DEFAULT_SETTINGS;
  });
  const [starredNotes, setStarredNotes] = useState<string[]>([]);
  const [recentFiles, setRecentFiles] = useState<string[]>([]);
  const [recentCanvasFiles, setRecentCanvasFiles] = useState<string[]>([]);
  const [noteContentCache, setNoteContentCache] = useState<Map<string, string>>(
    new Map(),
  );
  const [queueStatus, setQueueStatus] = useState<QueueStatus | null>(null);

  // ── Plugin System State ───────────────────────────
  const [pluginCommands, setPluginCommands] = useState<PluginCommand[]>([]);
  const [pluginRibbonActions, setPluginRibbonActions] = useState<PluginRibbonAction[]>([]);
  const [pluginStatusBarItems, setPluginStatusBarItems] = useState<PluginStatusBarItem[]>([]);
  const [pluginList, setPluginList] = useState<PluginRegistration[]>([]);
  const [pluginSettingTabs, setPluginSettingTabs] = useState<PluginSettingTabRegistration[]>([]);
  const pluginManagerRef = useRef<PluginManager | null>(null);
  const [pluginRuntimeReady, setPluginRuntimeReady] = useState(false);
  const ooAppRef = useRef<OOApp | null>(null);
  const openFileRef = useRef<(path: string, mode?: ViewMode, existingOnly?: boolean) => Promise<void>>(async () => {});
  const openGraphAsTabRef = useRef<(mode?: GraphMode) => void>(() => {});
  const pluginFileOpenQueueRef = useRef<Promise<void>>(Promise.resolve());
  const renameRedirectsRef = useRef<Map<string, string>>(new Map());
  const collabSubRef = useRef<{
    vaultPath: string | null;
    userId: string | null;
    spaceId: string | null;
  }>({ vaultPath: null, userId: null, spaceId: null });
  const [pluginViews, setPluginViews] = useState<AppPluginViewInfo[]>([]);
  const leftPluginViews = pluginViews.filter(v => v.side === 'left');
  const activeLeftPluginViews = leftPluginViews.filter(v => v.visible);
  const activeLeftPluginView = activeLeftPluginViews[0] || null;
  const rightPluginViews = pluginViews.filter(v => v.side === 'right');
  const mainPluginViews = pluginViews.filter(v => v.side === 'main');
  // Permission modal state
  const [permissionModalData, setPermissionModalData] = useState<{
    manifest: PluginManifest;
    permissions: PluginPermission[];
    resolve: (approved: boolean) => void;
  } | null>(null);
  const [ftuxState, setFtuxState] = useState<FTUXState>(() => loadFTUXState());
  const [firstThoughtDraft, setFirstThoughtDraft] = useState("");
  const [firstThoughtPromptIndex, setFirstThoughtPromptIndex] = useState(0);
  const [firstThoughtPromptNextIndex, setFirstThoughtPromptNextIndex] = useState<number | null>(null);
  const [firstThoughtPromptCrossfading, setFirstThoughtPromptCrossfading] = useState(false);
  const [firstThoughtPromptFadeMs, setFirstThoughtPromptFadeMs] = useState(220);
  const [firstThoughtPromptOverlapDelayMs, setFirstThoughtPromptOverlapDelayMs] = useState(70);
  const [showFirstThoughtPromptEntry, setShowFirstThoughtPromptEntry] = useState(false);
  const [showFirstThoughtGhostEntry, setShowFirstThoughtGhostEntry] = useState(false);
  const [showFirstThoughtHintEntry, setShowFirstThoughtHintEntry] = useState(false);
  const [isFirstThoughtFocused, setIsFirstThoughtFocused] = useState(false);
  const [hasFirstThoughtKeystroke, setHasFirstThoughtKeystroke] = useState(false);
  const [firstThoughtExpansionPlan, setFirstThoughtExpansionPlan] = useState<FirstThoughtExpansionPlan | null>(null);
  const [selectedSuggestionIndex, setSelectedSuggestionIndex] = useState<number>(0);
  const [showFirstThoughtExpansionHint, setShowFirstThoughtExpansionHint] = useState(false);
  const [shownFirstThoughtExpansionDraftKey, setShownFirstThoughtExpansionDraftKey] = useState<string | null>(null);
  const [dismissedFirstThoughtExpansionDraftKey, setDismissedFirstThoughtExpansionDraftKey] = useState<string | null>(null);
  const [vaultEntryTransitionPhase, setVaultEntryTransitionPhase] =
    useState<VaultEntryTransitionPhase>("idle");
  const [isVaultEntryCalmReady, setIsVaultEntryCalmReady] = useState(true);
  const firstThoughtInputRef = useRef<HTMLTextAreaElement | null>(null);
  const firstThoughtPromptIntervalRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const firstThoughtPromptFadeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const firstThoughtEntryPromptTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const firstThoughtEntryGhostTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const firstThoughtEntryHintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const firstThoughtExpansionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const firstThoughtAutoFocusSkipRef = useRef(false);
  const vaultEntryTransitionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const vaultEntryCalmTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Split pane references and dragging
  const mainContentRef = useRef<HTMLDivElement>(null);
  const [editorPaneWidth, setEditorPaneWidth] = useState(50);

  const handlePaneDrag = useCallback((e: MouseEvent) => {
    if (!mainContentRef.current) return;
    const rect = mainContentRef.current.getBoundingClientRect();
    const newWidth = ((e.clientX - rect.left) / rect.width) * 100;
    if (newWidth > 20 && newWidth < 80) setEditorPaneWidth(newWidth);
  }, []);

  const stopPaneDrag = useCallback(() => {
    document.removeEventListener("mousemove", handlePaneDrag);
    document.removeEventListener("mouseup", stopPaneDrag);
    document.body.style.cursor = "default";
  }, [handlePaneDrag]);

  const startPaneDrag = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      document.addEventListener("mousemove", handlePaneDrag);
      document.addEventListener("mouseup", stopPaneDrag);
      document.body.style.cursor = "ew-resize";
    },
    [handlePaneDrag, stopPaneDrag],
  );

  // ── Sidebar drag resizer (Obsidian-style: CSS-only during drag, no React re-renders) ──
  const [sidebarWidth, setSidebarWidth] = useState<number | null>(() => {
    const saved = readStudioPreference<unknown>("library-width", null);
    return typeof saved === "number" && Number.isFinite(saved) && saved > 0 ? saved : null;
  });
  const [dragCtx, setDragCtx] = useState<DragContextData | null>(null);
  const sidebarWidthRef = useRef(260);
  const editorColumnRef = useRef<HTMLDivElement>(null);
  const libraryHeadingRef = useRef<HTMLSpanElement>(null);
  const leftSidebarShellRef = useRef<HTMLDivElement>(null);
  const rightSidebarShellRef = useRef<HTMLDivElement>(null);


  useEffect(() => {
    if (!navigator.platform.includes("Mac")) return;

    let disposed = false;
    void api.isFullScreen?.().then((fullScreen) => {
      if (!disposed) setIsNativeFullScreen(fullScreen);
    });

    const unsubscribe = api.onFullScreenChange?.((fullScreen) => {
      setIsNativeFullScreen(fullScreen);
    });

    return () => {
      disposed = true;
      unsubscribe?.();
    };
  }, []);

  useEffect(() => {
    const workspace = ooAppRef.current?.workspace;
    if (workspace) workspace.leftSplit.collapsed = !showSidebar;
  }, [showSidebar]);

  useEffect(() => {
    const workspace = ooAppRef.current?.workspace;
    if (workspace) workspace.rightSplit.collapsed = !showRightSidebar;
  }, [showRightSidebar]);

  const commitLibraryWidth = useCallback((width: number | null) => {
    setSidebarWidth(width);
    writeStudioPreference("library-width", width);
  }, []);
  const [rightSidebarWidth, setRightSidebarWidth] = useState(() => {
    const width = readStudioPreference<unknown>("tools-width", null);
    return typeof width === "number" && Number.isFinite(width) && width > 0 ? Math.min(960, width) : 300;
  });
  const commitToolsWidth = useCallback((width: number | null) => {
    setRightSidebarWidth(width ?? 300);
    writeStudioPreference("tools-width", width);
  }, []);
  const startSidebarDrag = useCallback((e: React.MouseEvent) => {
    if (e.button !== 0) return;
    const pointer = e.type === "pointerdown";
    e.preventDefault();
    document.body.style.cursor = "ew-resize";
    // Disable pointer events on iframes/embeds during drag to prevent stealing mouse
    document.body.classList.add("is-dragging");
    const right = e.currentTarget.getAttribute("data-side") === "right";
    const shell = right ? rightSidebarShellRef.current : leftSidebarShellRef.current;
    if (shell) {
      shell.style.transition = "none";
      shell.style.willChange = "width";
    }

    const inset = shell?.offsetLeft ?? 0;
    const workspace = shell?.closest<HTMLElement>(".studio-app");
    const core = right || shell?.hasAttribute("data-core-panel");
    const appWidth = workspace?.clientWidth || window.innerWidth;
    const scale = appWidth / (workspace?.getBoundingClientRect().width || appWidth);
    const bounds = libraryBounds(appWidth, !!workspace?.classList.contains("has-two-pinned-panels"));
    const startX = e.clientX;
    const startWidth = shell?.offsetWidth ?? sidebarWidthRef.current;
    let pendingWidth = startWidth;
    let rafId: number | null = null;

    const applyWidth = () => {
      rafId = null;
      const newWidth = pendingWidth;
      if (!right) sidebarWidthRef.current = newWidth;
      if (shell) {
        shell.style.width = `${newWidth}px`;
      }
    };

    const onMove = (ev: MouseEvent) => {
      const requestedWidth = startWidth + Math.round((ev.clientX - startX) * scale * (right ? -1 : 1));
      // Keep enough room for the editor while allowing wide plugin layouts.
      // Notebook Navigator's dual-pane minimum can exceed 600px when its
      // navigation pane is resized or its UI scale is increased.
      const maxWidth = Math.max(320, Math.min(960, window.innerWidth - inset - 320));
      if (core || requestedWidth > 150) {
        const newWidth = core ? Math.max(bounds.min, Math.min(requestedWidth, bounds.max)) : Math.min(requestedWidth, maxWidth);
        if (newWidth === pendingWidth) return;
        pendingWidth = newWidth;
        if (rafId === null) {
          rafId = requestAnimationFrame(applyWidth);
        }
      }
    };

    const onUp = () => {
      document.removeEventListener(pointer ? "pointermove" : "mousemove", onMove);
      document.removeEventListener(pointer ? "pointerup" : "mouseup", onUp);
      document.removeEventListener("pointercancel", onUp);
      window.removeEventListener("blur", onUp);
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        applyWidth();
      }
      document.body.style.cursor = "default";
      document.body.classList.remove("is-dragging");
      if (shell) {
        shell.style.transition = "";
        shell.style.willChange = "";
        shell.style.width = right ? "var(--right-sidebar-width)" : "var(--sidebar-width)";
      }
      // A click or vertical motion must leave the responsive default intact.
      if (pendingWidth !== startWidth) (right ? commitToolsWidth : core ? commitLibraryWidth : setSidebarWidth)(pendingWidth);
    };

    document.addEventListener(pointer ? "pointermove" : "mousemove", onMove);
    document.addEventListener(pointer ? "pointerup" : "mouseup", onUp);
    if (pointer) document.addEventListener("pointercancel", onUp);
    window.addEventListener("blur", onUp);
  }, [commitLibraryWidth, commitToolsWidth]);

  // ── Thought Model panel drag resizer ──
  const [thoughtModelWidth, setThoughtModelWidth] = useState(400);
  const thoughtModelWidthRef = useRef(400);

  useEffect(() => { thoughtModelWidthRef.current = thoughtModelWidth; }, [thoughtModelWidth]);

  const startThoughtModelDrag = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    document.body.style.cursor = "ew-resize";
    document.body.classList.add("is-dragging");

    const onMove = (ev: MouseEvent) => {
      const appWidth = window.innerWidth - 48;
      const newWidth = appWidth - ev.clientX;
      if (newWidth > 300 && newWidth < 800) {
        thoughtModelWidthRef.current = newWidth;
        const panel = document.querySelector('.thought-model-panel') as HTMLElement;
        if (panel) panel.style.width = `${newWidth}px`;
      }
    };

    const onUp = () => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
      document.body.style.cursor = "default";
      document.body.classList.remove("is-dragging");
      setThoughtModelWidth(thoughtModelWidthRef.current);
    };

    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
  }, []);

  // ── File & Editor State ─────────────────────────────
  const [tabs, setTabs] = useState<Tab[]>([]);


  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const drafts = useMemo(() => new DraftStatus(), [vaultPath]);
  useEffect(() => drafts.retain(tabs), [drafts, tabs]);
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const activeTabIdRef = useRef(activeTabId);
  activeTabIdRef.current = activeTabId;
  const protectedTabContentRef = useRef(new Set<string>());
  protectedTabContentRef.current = new Set(tabs.filter(tab => tab.isModified || drafts.get(tab.id) || tab.id === activeTabId)
    .map(tab => `${vaultPath}\0${tab.path}`));
  const tabContentCacheRef = useRef(new BoundedTextCache({
    maxBytes: 8 * 1024 * 1024, maxEntries: 32,
    protect: key => protectedTabContentRef.current.has(key),
  }));
  const tabContentPrefetchRef = useRef<Map<string, Promise<string>>>(new Map());
  useEffect(() => {
    // Preserve the current vault's prefetched startup notes across its first
    // commit, while removing every entry belonging to a previous vault.
    for (const key of tabContentCacheRef.current.keys()) {
      if (!vaultPath || !key.startsWith(`${vaultPath}\0`)) tabContentCacheRef.current.delete(key);
    }
  }, [vaultPath]);
  const rememberTabContent = useCallback((path: string, content: NoteContent) => {
    if (!vaultPath) return;
    const cache = tabContentCacheRef.current;
    const key = `${vaultPath}\0${path}`;
    cache.set(key, content);
  }, [vaultPath]);
  const [currentContent, setCurrentContent] = useState<string>("");
  const currentContentRef = useMemo(() => new NoteTextRef(), []);
  const currentContentPathRef = useRef<string | null>(null);
  const currentContentOwnerRef = useRef(selection);
  const contentUpdateTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  const publishContent = useCallback((owner: VaultSelection, path: string, content: NoteContent) => {
    if (activeSelection.current !== owner || !matchesSelection(api, owner.path, owner.nativeGeneration)) return;
    if (!isHostEditableMarkdownPath(path)) return;
    window.dispatchEvent(new CustomEvent("openonyx:note-content-changed", {
      detail: { path, content: content.toString(), vaultGeneration: owner.generation },
    }));
  }, []);

  useEffect(() => () => {
    if (contentUpdateTimeoutRef.current) clearTimeout(contentUpdateTimeoutRef.current);
    contentUpdateTimeoutRef.current = null;
  }, []);

  useEffect(() => {
    currentContentRef.current = currentContent;
  }, [currentContent]);

  useEffect(() => {
    const activePath = tabs.find((tab) => tab.id === activeTabId)?.path || null;
    if (activePath && currentContentPathRef.current !== activePath) {
      currentContentPathRef.current = null;
      currentContentRef.current = "";
    }
  }, [activeTabId, tabs]);

  const [viewMode, setViewMode] = useState<ViewMode>("editor");
  const [backlinks, publishBacklinks] = useState<string[]>([]);
  const backlinkRequest = useRef(0);
  const setBacklinks = useCallback((links: string[]) => {
    backlinkRequest.current++;
    publishBacklinks(links);
  }, []);
  
  // Toast notifications state
  const [toast, setToast] = useState<ToastNotification | null>(null);
  const dismissToast = useCallback((entry: ToastNotification) => {
    setToast(current => current === entry ? null : current);
  }, []);
  const showToast = useCallback((message: string, type: ToastNotification["type"] = "info") => {
    const entry = { message, type };
    setToast(entry);
    return () => dismissToast(entry);
  }, [dismissToast]);

  // ── Split Pane Tree ──
  const [initialLeaf] = useState(() => createLeaf([]));
  const [paneTree, setPaneTree] = useState<PaneNode>(initialLeaf);
  const [focusedLeafId, setFocusedLeafId] = useState<string>(initialLeaf.id);

  // ── Layout Groups State & Refs ──
  const [groups, setGroups] = useState<LocalGroup[]>([]);
  const [activeGroupId, setActiveGroupId] = useState<string | null>(null);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState<boolean>(false);
  const [collapsedGroupIds, setCollapsedGroupIds] = useState<Set<string>>(() => new Set<string>());


  const [groupModalData, setGroupModalData] = useState<{
    type: "create" | "rename" | "color";
    groupId?: string;
    title: string;
    initialName?: string;
    initialColor?: string;
    tabId?: string;
    filePath?: string;
  } | null>(null);

  const handleOpenNewTab = useCallback((groupId?: any) => {
    const targetGroupId = typeof groupId === "string" ? groupId : null;

    if (activeGroupId && !targetGroupId) {
      // Auto-save the current layout state to the database before exiting the group
      const activeGroup = groups.find((g) => g.id === activeGroupId);
      if (activeGroup) {
        const currentScrolls: Record<string, number> = {};
        const currentCursors: Record<string, number> = {};
        const currentViewModes: Record<string, string> = {};

        const allOpenTabs = collectAllTabs(paneTree);
        for (const tab of allOpenTabs) {
          const cached = scrollCursorCacheRef.current[tab.path];
          if (cached) {
            if (cached.scroll !== undefined) currentScrolls[tab.path] = cached.scroll;
            if (cached.cursor !== undefined) currentCursors[tab.path] = cached.cursor;
            if (cached.viewMode !== undefined) currentViewModes[tab.path] = cached.viewMode;
          }
        }

        const updatedGroup: LocalGroup = {
          ...activeGroup,
          updated_at: new Date().toISOString(),
          layout_state: {
            paneTree,
            activeTabId,
            focusedLeafId,
            scrollPositions: currentScrolls,
            cursorPositions: currentCursors,
            viewModes: currentViewModes,
          },
        };

        // Save layout to local database
        localDB.putGroup(updatedGroup)
          .then(() => {
            setGroups((prev) =>
              prev.map((g) => (g.id === activeGroupId ? updatedGroup : g))
            );
          })
          .catch((err) => console.error("Auto-save group failed before opening blank tab:", err));
      }

      setActiveGroupId(null);

      const ungroupedTabs = getUngroupedTabsToPreserve(tabs, collectAllTabs(paneTree), groups);

      const newTab: Tab = {
        id: generateId(),
        path: "__new_tab__",
        name: "New tab",
        isModified: false,
        groupId: null,
      };

      ungroupedTabs.push(newTab);

      const newTree: PaneLeaf = {
        type: 'leaf',
        id: generateId(),
        tabs: ungroupedTabs,
        activeTabId: newTab.id,
      };

      skipTabSyncRef.current = true;
      setPaneTree(newTree);
      setTabs(ungroupedTabs);
      setActiveTabId(newTab.id);
      setFocusedLeafId(newTree.id);
      setCurrentContent("");
      setBacklinks([]);
      return;
    }

    const newTab: Tab = {
      id: generateId(),
      path: "__new_tab__",
      name: "New tab",
      isModified: false,
      groupId: targetGroupId,
    };
    setTabs((prev) => [...prev, newTab]);
    setActiveTabId(newTab.id);
    setCurrentContent("");
    setBacklinks([]);
  }, [generateId, activeGroupId, groups, paneTree, activeTabId, focusedLeafId, tabs]);

  // Position and mode cache per file path
  const scrollCursorCacheRef = useRef<Record<string, { scroll?: number, cursor?: number, viewMode?: ViewMode }>>({});

  const handleScrollAndCursorChange = useCallback((path: string, stateUpdate: { scroll?: number, cursor?: number, viewMode?: ViewMode }) => {
    if (!path || path === "__new_tab__") return;
    const current = scrollCursorCacheRef.current[path] || {};
    scrollCursorCacheRef.current[path] = {
      ...current,
      ...stateUpdate,
    };
  }, []);

  useEffect(() => {
    document.body.classList.toggle("has-wallpaper", Boolean(settings.backgroundImage));
    return () => document.body.classList.remove("has-wallpaper");
  }, [settings.backgroundImage]);

  const getViewState = useCallback((path: string) => {
    return scrollCursorCacheRef.current[path];
  }, []);

  // Load layout groups for current vault
  useEffect(() => {
    if (!vaultPath) {
      setGroups([]);
      setActiveGroupId(null);
      setHasUnsavedChanges(false);
      return;
    }
    
    localDB.getGroups(vaultPath)
      .then((g) => {
        setGroups(g);
        setActiveGroupId(null);
        setHasUnsavedChanges(false);
      })
      .catch((err) => console.error("Failed to load layout groups:", err));
  }, [vaultPath]);

  // Layout change detection & Auto-save
  useEffect(() => {
    if (!activeGroupId) {
      setHasUnsavedChanges(false);
      return;
    }

    const activeGroup = groups.find((g) => g.id === activeGroupId);
    if (!activeGroup) {
      setHasUnsavedChanges(false);
      return;
    }

    // Normalizing tree helper
    function normalizePaneTree(node: any): any {
      if (!node) return null;
      if (node.type === 'leaf') {
        return {
          type: 'leaf',
          id: node.id,
          activeTabId: node.activeTabId,
          tabs: node.tabs.map((t: any) => ({
            id: t.id,
            path: t.path,
            name: t.name
          }))
        };
      } else if (node.type === 'split') {
        return {
          type: 'split',
          id: node.id,
          direction: node.direction,
          ratio: Math.round(node.ratio * 100) / 100,
          children: [
            normalizePaneTree(node.children[0]),
            normalizePaneTree(node.children[1])
          ]
        };
      }
      return null;
    }

    const currentNorm = JSON.stringify(normalizePaneTree(paneTree));
    const savedNorm = JSON.stringify(normalizePaneTree(activeGroup.layout_state?.paneTree));

    const structChanged =
      currentNorm !== savedNorm ||
      activeTabId !== activeGroup.layout_state?.activeTabId ||
      focusedLeafId !== activeGroup.layout_state?.focusedLeafId;

    if (activeGroup.auto_save_enabled) {
      if (structChanged) {
        // Auto-save: debounce saving to prevent DB spam
        const saveTimer = setTimeout(() => {
          const currentScrolls: Record<string, number> = {};
          const currentCursors: Record<string, number> = {};
          const currentViewModes: Record<string, string> = {};

          const allOpenTabs = collectAllTabs(paneTree);
          for (const tab of allOpenTabs) {
            const cached = scrollCursorCacheRef.current[tab.path];
            if (cached) {
              if (cached.scroll !== undefined) currentScrolls[tab.path] = cached.scroll;
              if (cached.cursor !== undefined) currentCursors[tab.path] = cached.cursor;
              if (cached.viewMode !== undefined) currentViewModes[tab.path] = cached.viewMode;
            }
          }

          const updatedGroup: LocalGroup = {
            ...activeGroup,
            updated_at: new Date().toISOString(),
            layout_state: {
              paneTree,
              activeTabId,
              focusedLeafId,
              scrollPositions: currentScrolls,
              cursorPositions: currentCursors,
              viewModes: currentViewModes,
            },
          };

          localDB.putGroup(updatedGroup)
            .then(() => {
              setGroups((prev) =>
                prev.map((g) => (g.id === activeGroupId ? updatedGroup : g))
              );
              setHasUnsavedChanges(false);
            })
            .catch((err) => console.error("Auto-save group failed:", err));
        }, 1500);

        return () => clearTimeout(saveTimer);
      }
    } else {
      setHasUnsavedChanges(structChanged);
    }
  }, [paneTree, activeTabId, focusedLeafId, activeGroupId, groups]);

  // Sync flat tabs -> pane tree (bridge legacy state to new split system)
  const skipTabSyncRef = useRef<boolean>(false);
  const prevTabsRef = useRef<Tab[]>([]);
  useEffect(() => {
    if (skipTabSyncRef.current) {
      skipTabSyncRef.current = false;
      prevTabsRef.current = tabs;
      return;
    }
    const prevTabs = prevTabsRef.current;
    prevTabsRef.current = tabs;

    // Find tabs that were added
    const prevIds = new Set(prevTabs.map((t) => t.id));
    let addedTabs = tabs.filter((t) => !prevIds.has(t.id));

    if (activeGroupId) {
      addedTabs = addedTabs.filter((t) => t.groupId === activeGroupId);
    } else {
      addedTabs = addedTabs.filter((t) => isUngroupedTab(t, groups));
    }

    // Find tabs that were removed
    const currentIds = new Set(tabs.map((t) => t.id));
    const removedIds = prevTabs.filter((t) => !currentIds.has(t.id)).map((t) => t.id);

    if (addedTabs.length === 0 && removedIds.length === 0) return;

    setPaneTree((prev) => {
      const { tree, newFocusedLeafId } = reconcilePaneTabs(prev, removedIds, addedTabs, focusedLeafId);
      if (newFocusedLeafId) setFocusedLeafId(newFocusedLeafId);
      return tree;
    });
  }, [tabs, focusedLeafId, activeGroupId, groups]);

  // Sync activeTabId -> focused leaf's activeTabId
  useEffect(() => {
    if (!activeTabId) return;
    setPaneTree((prev) => {
      // Find which leaf has this tab and make it active there
      const leaf = findLeafWithTab(prev, activeTabId);
      if (!leaf) return prev;
      if (leaf.activeTabId === activeTabId) return prev;
      return setActiveTabInLeaf(prev, leaf.id, activeTabId);
    });
  }, [activeTabId]);

  // Pane tree change handler (when user drags tabs between panes)
  const handlePaneTreeChange = useCallback((newTree: PaneNode) => {
    setPaneTree(newTree);
    // Sync the flat tabs list from the pane tree
    const allTabs = collectAllTabs(newTree);
    setTabs((prev) =>
      activeGroupId
        ? mergePaneTabsWithPreservedUngrouped(allTabs, prev, groups)
        : allTabs,
    );

    // Sync plugin sides — if a plugin is now in the main pane tree, set its side to 'main'
    const app = ooAppRef.current;
    if (app) {
      let changed = false;
      allTabs.forEach(t => {
        if (t.path.startsWith('__plugin__.')) {
          const viewType = t.path.replace('__plugin__.', '');
          const leaves = app.workspace.getLeavesOfType(viewType);
          leaves.forEach(l => {
            if (l.side !== 'main') {
              l.side = 'main';
              changed = true;
            }
          });
        }
      });
      if (changed) app.workspace.trigger('plugin-views-changed');
    }
  }, [activeGroupId, groups]);

  // Handle tab selection within a specific leaf pane
  const handlePaneTabSelect = useCallback(async (leafId: string, tabId: string) => {
    setFocusedLeafId(leafId);
    setActiveTabId(tabId);
    // Load content for the selected tab
    const tab = tabs.find((t) => t.id === tabId);
    if (tab) {
      if (tab.path === "__new_tab__" || tab.path === GRAPH_TAB_PATH || tab.path === SPACES_TAB_PATH || tab.path.startsWith('__plugin__.')) {
        setCurrentContent("");
        setBacklinks([]);
        return;
      }
      if (isCanvasFile(tab.path)) {
        setCanvasFilePath(tab.path);
        setCurrentContent("");
        setBacklinks([]);
        return;
      }
      setCurrentContent("");
      setBacklinks([]);
    }
  }, [tabs]);

  // Handle focus change to a leaf pane
  const handleFocusLeaf = useCallback((leafId: string) => {
    setFocusedLeafId(leafId);
    // Read the committed tree at click time. A queued pane updater may
    // replay after close and reselect the tab that was just removed.
    const leaf = findLeafById(paneTree, leafId);
    if (leaf?.activeTabId) setActiveTabId(leaf.activeTabId);
  }, [paneTree]);

  const adjustEditorFontSize = useCallback(
    (delta: number, scope: FontZoomScope = "both") => {
      if (delta === 0) return;

      setSettings((prev) => {
        const clampFontSize = (value: number) =>
          Math.max(MIN_EDITOR_FONT_SIZE, Math.min(MAX_EDITOR_FONT_SIZE, value));

        const currentEditorSize = prev.editorFontSize ?? prev.fontSize;
        const currentPreviewSize = prev.previewFontSize ?? prev.fontSize;

        const nextEditorSize =
          scope === "both" || scope === "editor"
            ? clampFontSize(currentEditorSize + delta)
            : currentEditorSize;
        const nextPreviewSize =
          scope === "both" || scope === "preview"
            ? clampFontSize(currentPreviewSize + delta)
            : currentPreviewSize;
        const nextFontSize =
          scope === "both"
            ? clampFontSize(prev.fontSize + delta)
            : prev.fontSize;

        if (
          nextEditorSize === currentEditorSize &&
          nextPreviewSize === currentPreviewSize &&
          nextFontSize === prev.fontSize
        ) {
          return prev;
        }

        return {
          ...prev,
          fontSize: nextFontSize,
          editorFontSize: nextEditorSize,
          previewFontSize: nextPreviewSize,
        };
      });
    },
    [],
  );

  // ── Modal State ─────────────────────────────────────
  const [modal, setModal] = useState<{
    type: "prompt" | "confirm";
    title: string;
    message: string;
    defaultValue?: string;
    onConfirm?: (result: string | boolean) => void;
  } | null>(null);

  const autoSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearAutoSaveTimer = useCallback(() => {
    if (autoSaveTimer.current) {
      clearTimeout(autoSaveTimer.current);
      autoSaveTimer.current = null;
    }
  }, []);

  // Track system color scheme for 'system' theme option
  const [systemPrefersDark, setSystemPrefersDark] = useState(
    window.matchMedia("(prefers-color-scheme: dark)").matches,
  );

  // Listen for system theme changes
  useEffect(() => {
    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    const handler = (e: MediaQueryListEvent) => setSystemPrefersDark(e.matches);
    mediaQuery.addEventListener("change", handler);
    return () => mediaQuery.removeEventListener("change", handler);
  }, []);

  // ── Initial Vault Load ──────────────────────────────
  const [initialVaultChecked, setInitialVaultChecked] = useState(false);
  useEffect(() => {
    let cancelled = false;
    const cancelStartup = () => { cancelled = true; setInitialVaultChecked(true); };
    if ('__TAURI_INTERNALS__' in window) window.addEventListener('openonyx:vault-changing', cancelStartup, { once: true });
    const checkInitialVault = async () => {
      try {
        const snapshot = await readStartupWorkspace({
          getVaultPath: api.getVaultPath,
          readWorkspace: () => readData<StartupWorkspace>("workspace.json"),
          readNote: api.readFile,
          activePaths: collectAllActiveTabPaths,
          restoreNotes: settings.defaultFileToOpen !== "new-tab",
          isCurrent: path => !cancelled && (!(window as any).__oo_vault_path || (window as any).__oo_vault_path === path),
        });
        if (cancelled) return;
        setInitialVaultChecked(true);
        if (snapshot) {
          const { vault: path, workspace: workspaceData, contents } = snapshot;
          for (const [notePath, content] of contents) tabContentCacheRef.current.set(`${path}\0${notePath}`, content);
          // A successful visible-note read proves this vault is not empty.
          // Do not let the initial empty tree put onboarding in front of it.
          const knownNotes = [...contents.keys()].filter(notePath => isHostEditableMarkdownPath(notePath) || isCanvasFile(notePath)).length;
          if (knownNotes) setFtuxState(previous => ({ ...previous, notesCount: Math.max(previous.notesCount, knownNotes) }));
          const owner = setVaultPath(path);
          (window as any).__oo_vault_path = path;
          setShowSidebar(readStudioPreference<boolean>("library-pinned", false) === true);
          try {
            if (settings.defaultFileToOpen !== "new-tab" && workspaceData && workspaceData.paneTree) {
              setPaneTree(workspaceData.paneTree);
              setTabs(collectAllTabs(workspaceData.paneTree));
              if (workspaceData.activeTabId) setActiveTabId(workspaceData.activeTabId);
              if (workspaceData.focusedLeafId) setFocusedLeafId(workspaceData.focusedLeafId);
            } else {
              handleOpenNewTab();
            }
          } catch (err) {
            handleOpenNewTab();
          }
          const tree = await api.getFileTree();
          if (cancelled || (window as any).__oo_vault_path !== path) return;
          if (!publishTree(owner, tree)) return;
          if (!('__TAURI_INTERNALS__' in window)) runVaultInit(tree);
        }

        try {
          const previous = await api.getPreviouslyOpenedVaults();
          setPreviouslyOpenedVaults(previous || []);
        } catch (prevErr) {
          console.warn("Failed to load previously opened vaults:", prevErr);
        }
      } catch (err) {
        if (!cancelled) setInitialVaultChecked(true);
        console.error("Failed to auto-load vault:", err);
      }
    };
    void checkInitialVault();
    return () => {
      cancelled = true;
      window.removeEventListener('openonyx:vault-changing', cancelStartup);
    };
  }, []);

  // ── Workspace State Persistence ─────────────────────
  useEffect(() => {
    if (!vaultPath) return;
    if (activeGroupId) return;

    const saveTimer = setTimeout(() => {
      writeData("workspace.json", {
        paneTree,
        activeTabId,
        focusedLeafId,
      }).catch((err) => console.error("Failed to save workspace:", err));
    }, 1000);

    return () => clearTimeout(saveTimer);
  }, [paneTree, activeTabId, focusedLeafId, vaultPath, activeGroupId]);

  // Derive theme from settings (handles 'system' preference)
  const theme: Theme =
    settings.theme === "system"
      ? systemPrefersDark
        ? "dark"
        : "light"
      : settings.theme;

  // Apply settings (theme, colors, fonts, etc.)
  useLayoutEffect(() => {
    // Apply theme
    document.documentElement.setAttribute("data-theme", theme);
    
    // Determine and apply base theme mode (dark/light) for embeds and components
    const isDark = isDarkTheme(theme, settings);
    document.documentElement.setAttribute("data-theme-mode", isDark ? "dark" : "light");
    document.body.classList.toggle("theme-dark", isDark);
    document.body.classList.toggle("theme-light", !isDark);

    // Apply CSS custom properties from settings
    const root = document.documentElement;
    root.style.setProperty("--font-family", settings.fontFamily);
    root.style.setProperty("--editor-font-size", `${settings.fontSize}px`);
    root.style.setProperty(
      "--editor-pane-font-size",
      `${settings.editorFontSize ?? settings.fontSize}px`,
    );
    root.style.setProperty(
      "--preview-font-size",
      `${settings.previewFontSize ?? settings.fontSize}px`,
    );
    root.style.setProperty(
      "--reading-view-width",
      settings.readableLineLength === false
        ? "none"
        : `${settings.readingViewWidth ?? DEFAULT_SETTINGS.readingViewWidth}px`,
    );
    root.style.setProperty("--editor-line-height", `${settings.lineHeight}`);
    root.style.setProperty("--note-paragraph-ratio", String(settings.paragraphSpacing ?? DEFAULT_SETTINGS.paragraphSpacing));
    document.body.style.zoom = `${(settings.zoomLevel ?? DEFAULT_SETTINGS.zoomLevel) / 100}`;

    if (theme === "custom") {
      const bg = hexToRgb(settings.customBgPrimary) ?? { r: 21, g: 21, b: 21 };
      const text = hexToRgb(settings.customTextPrimary) ?? { r: 230, g: 230, b: 230 };
      const accent = hexToRgb(settings.accentColor) ?? { r: 59, g: 130, b: 246 };
      const baseBg = rgbToHex(bg);
      const baseText = rgbToHex(text);

      // Accent color variables (solely dependent on settings.accentColor)
      root.style.setProperty("--accent-color", settings.accentColor);
      root.style.setProperty("--color-accent", settings.accentColor);
      root.style.setProperty("--color-accent-1", rgbToRgba(accent, 0.85));
      root.style.setProperty("--color-accent-2", rgbToRgba(accent, 0.7));
      root.style.setProperty("--accent-primary", settings.accentColor);
      root.style.setProperty("--accent-secondary", rgbToRgba(accent, 0.8));
      root.style.setProperty("--text-on-accent", getReadableTextOn(accent));
      root.style.setProperty("--accent-glow", rgbToRgba(accent, 0.16));

      // Background color variables (solely dependent on customBgPrimary)
      root.style.setProperty("--color-base-00", baseBg);
      root.style.setProperty("--color-base-05", baseBg);
      root.style.setProperty("--color-base-10", baseBg);
      root.style.setProperty("--color-base-20", baseBg);
      root.style.setProperty("--color-base-25", baseBg);
      root.style.setProperty("--color-base-30", baseBg);
      root.style.setProperty("--color-base-35", baseBg);

      root.style.setProperty("--bg-primary", baseBg);
      root.style.setProperty("--bg-secondary", baseBg);
      root.style.setProperty("--bg-tertiary", baseBg);
      root.style.setProperty("--bg-elevated", baseBg);
      root.style.setProperty("--bg-launcher", baseBg);
      root.style.setProperty("--bg-tree", baseBg);
      root.style.setProperty("--bg-toolbar", baseBg);
      root.style.setProperty("--bg-input", baseBg);
      root.style.setProperty("--bg-glass", rgbToRgba(bg, 0.98));

      root.style.setProperty("--titlebar-background", baseBg);
      root.style.setProperty("--titlebar-background-focused", baseBg);
      root.style.setProperty("--status-bar-background", baseBg);
      root.style.setProperty("--tab-container-background", baseBg);
      root.style.setProperty("--tab-background-active", baseBg);

      // Text color variables (solely dependent on customTextPrimary)
      root.style.setProperty("--color-base-40", rgbToRgba(text, 0.2));
      root.style.setProperty("--color-base-50", rgbToRgba(text, 0.35));
      root.style.setProperty("--color-base-60", rgbToRgba(text, 0.5));
      root.style.setProperty("--color-base-70", rgbToRgba(text, 0.7));
      root.style.setProperty("--color-base-100", baseText);

      root.style.setProperty("--bg-hover", rgbToRgba(text, 0.08));
      root.style.setProperty("--bg-active", rgbToRgba(text, 0.14));

      root.style.setProperty("--text-primary", baseText);
      root.style.setProperty("--text-secondary", rgbToRgba(text, 0.8));
      root.style.setProperty("--text-tertiary", rgbToRgba(text, 0.65));
      root.style.setProperty("--text-muted", rgbToRgba(text, 0.5));
      root.style.setProperty("--text-faint", rgbToRgba(text, 0.35));
      root.style.setProperty("--text-link", settings.accentColor);

      root.style.setProperty("--scrollbar-thumb", rgbToRgba(text, 0.26));
      root.style.setProperty("--scrollbar-thumb-hover", rgbToRgba(text, 0.42));
      root.style.setProperty("--border-subtle", rgbToRgba(text, 0.1));
      root.style.setProperty("--border-medium", rgbToRgba(text, 0.16));
      root.style.setProperty("--border-strong", rgbToRgba(text, 0.24));
      root.style.setProperty("--divider-color", rgbToRgba(text, 0.1));

      root.style.setProperty("--titlebar-text-color", rgbToRgba(text, 0.8));
      root.style.setProperty("--titlebar-text-color-focused", baseText);
      root.style.setProperty("--status-bar-text-color", rgbToRgba(text, 0.5));

      root.style.setProperty("--tab-text-color", rgbToRgba(text, 0.6));
      root.style.setProperty("--tab-text-color-active", baseText);
      root.style.setProperty("--tab-text-color-focused", baseText);
      root.style.setProperty("--tab-text-color-focused-active", baseText);
      root.style.setProperty("--tab-text-color-focused-active-current", baseText);

      root.style.setProperty("--nav-item-color", rgbToRgba(text, 0.75));
      root.style.setProperty("--nav-item-color-hover", baseText);
      root.style.setProperty("--nav-item-color-active", baseText);
      root.style.setProperty("--nav-item-color-selected", baseText);
      root.style.setProperty("--nav-item-background-hover", rgbToRgba(text, 0.08));
      root.style.setProperty("--nav-item-background-active", rgbToRgba(text, 0.1));
      root.style.setProperty("--nav-item-background-selected", rgbToRgba(text, 0.12));

      root.style.setProperty("--editor-caret", baseText);
      root.style.setProperty("--editor-selection", rgbToRgba(accent, 0.2));
      root.style.setProperty("--editor-selection-focused", rgbToRgba(accent, 0.3));
      root.style.setProperty("--editor-active-line", rgbToRgba(text, 0.04));
      root.style.setProperty("--editor-active-line-border", rgbToRgba(text, 0.1));
      root.style.setProperty("--editor-heading", baseText);
      root.style.setProperty("--editor-heading-marker", rgbToRgba(text, 0.6));
      root.style.setProperty("--editor-link", settings.accentColor);
      root.style.setProperty("--editor-link-hover", settings.accentColor);
      root.style.setProperty("--editor-tag", settings.accentColor);
      root.style.setProperty("--editor-tag-bg", rgbToRgba(accent, 0.18));
      root.style.setProperty("--editor-code", rgbToRgba(text, 0.85));
      root.style.setProperty("--editor-muted-token", rgbToRgba(text, 0.5));
      root.style.setProperty("--editor-emphasis", baseText);
      root.style.setProperty("--editor-search-match", rgbToRgba(accent, 0.24));
      root.style.setProperty("--editor-search-match-border", rgbToRgba(accent, 0.45));
      root.style.setProperty("--editor-search-active", rgbToRgba(accent, 0.34));
      root.style.setProperty("--editor-search-active-border", rgbToRgba(accent, 0.72));

      root.style.setProperty("--graph-edge-color", rgbToRgba(text, 0.35));
      root.style.setProperty("--graph-node-color", settings.accentColor);

      // ── Obsidian-standard CSS variable aliases for plugin compatibility ──
      root.style.setProperty("--background-primary", baseBg);
      root.style.setProperty("--background-primary-alt", baseBg);
      root.style.setProperty("--background-secondary", baseBg);
      root.style.setProperty("--background-secondary-alt", baseBg);
      root.style.setProperty("--background-modifier-border", rgbToRgba(text, 0.16));
      root.style.setProperty("--background-modifier-form-field", rgbToRgba(bg, 0.5));
      root.style.setProperty("--background-modifier-error", "#e05050");
      root.style.setProperty("--background-modifier-success", "#22c55e");
      root.style.setProperty("--background-modifier-box-shadow", rgbToRgba(bg, 0.4));
      root.style.setProperty("--text-normal", baseText);
      root.style.setProperty("--text-accent", settings.accentColor);
      root.style.setProperty("--text-accent-hover", settings.accentColor);
      root.style.setProperty("--interactive-normal", rgbToRgba(text, 0.04));
      root.style.setProperty("--interactive-hover", rgbToRgba(text, 0.08));
      root.style.setProperty("--interactive-accent", settings.accentColor);
      root.style.setProperty("--interactive-accent-hover", settings.accentColor);
      root.style.setProperty("--interactive-accent-hsl", (() => { const r = accent.r / 255, g = accent.g / 255, b = accent.b / 255; const max = Math.max(r, g, b), min = Math.min(r, g, b); let h = 0, s = 0; const l = (max + min) / 2; if (max !== min) { const d = max - min; s = l > 0.5 ? d / (2 - max - min) : d / (max + min); h = max === r ? ((g - b) / d + (g < b ? 6 : 0)) / 6 : max === g ? ((b - r) / d + 2) / 6 : ((r - g) / d + 4) / 6; } return `${Math.round(h * 360)}, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%`; })());
      root.style.setProperty("--link-color", settings.accentColor);
      root.style.setProperty("--link-color-hover", settings.accentColor);
    } else {
      for (const variableName of CUSTOM_THEME_VARIABLES) {
        root.style.removeProperty(variableName);
      }
    }

    (window as any).__oo_sync_theme_variables_to_body?.();
    // The dock is portaled to body. Share only the explicit studio preference
    // with it, leaving the rest of the selected palette untouched.
    const userAccent = resolveStudioAccent(settings.accentColor, isDark);
    document.body.style.setProperty("--studio-user-accent", userAccent);
    document.body.toggleAttribute("data-studio-accent", Boolean(userAccent));

    window.dispatchEvent(
      new CustomEvent("oo:theme-settings-changed", {
        detail: { theme },
      }),
    );
  }, [settings, theme]);

  useEffect(() => {
    localStorage.setItem("openonyx-settings", JSON.stringify(settings));
  }, [settings]);

  useEffect(() => {
    if (settings.vimMode) {
      initGlobalKeybindings();
      setGlobalKeybindingsEnabled(true);
    } else {
      setGlobalKeybindingsEnabled(false);
    }

    window.dispatchEvent(
      new CustomEvent("oo:vim-setting-change", {
        detail: { enabled: settings.vimMode },
      }),
    );
  }, [settings.vimMode]);

  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent("oo:spellcheck-setting-change", {
        detail: { enabled: settings.spellcheck },
      }),
    );
  }, [settings.spellcheck]);

  // ── Queue status listener ───────────────────────────
  useEffect(() => {
    setQueueStatusCallback((status) => setQueueStatus(status));
    return () => setQueueStatusCallback(null);
  }, []);

  useEffect(() => {
    saveFTUXState(ftuxState);
  }, [ftuxState]);

  useEffect(() => {
    const currentTab = tabs.find((tab) => tab.id === activeTabId);
    if (
      !settings.backlinksOpenByDefault ||
      settings.coreBacklinks === false ||
      !currentTab?.path ||
      currentTab.path.startsWith("__") ||
      !currentTab.path.toLowerCase().endsWith(".md")
    ) {
      return;
    }
    setShowRightSidebar(true);
    setRightSidebarTab("backlinks");
  }, [activeTabId, settings.backlinksOpenByDefault, settings.coreBacklinks, tabs]);

  useEffect(() => {
    return () => {
      if (firstThoughtPromptIntervalRef.current) {
        clearTimeout(firstThoughtPromptIntervalRef.current);
      }
      if (firstThoughtPromptFadeTimerRef.current) {
        clearTimeout(firstThoughtPromptFadeTimerRef.current);
      }
      if (firstThoughtEntryPromptTimerRef.current) {
        clearTimeout(firstThoughtEntryPromptTimerRef.current);
      }
      if (firstThoughtEntryGhostTimerRef.current) {
        clearTimeout(firstThoughtEntryGhostTimerRef.current);
      }
      if (firstThoughtEntryHintTimerRef.current) {
        clearTimeout(firstThoughtEntryHintTimerRef.current);
      }
      if (firstThoughtExpansionTimerRef.current) {
        clearTimeout(firstThoughtExpansionTimerRef.current);
      }
      if (vaultEntryTransitionTimerRef.current) {
        clearTimeout(vaultEntryTransitionTimerRef.current);
      }
      if (vaultEntryCalmTimerRef.current) {
        clearTimeout(vaultEntryCalmTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (vaultEntryTransitionPhase !== "transitioning") {
      return;
    }

    if (vaultPath && ftuxState.notesCount === 0) {
      setVaultEntryTransitionPhase("entered");
      return;
    }

    if (vaultPath && ftuxState.notesCount > 0) {
      setVaultEntryTransitionPhase("idle");
    }
  }, [ftuxState.notesCount, vaultEntryTransitionPhase, vaultPath]);

  useEffect(() => {
    if (vaultEntryTransitionPhase === "idle") {
      setIsVaultEntryCalmReady(true);
      if (vaultEntryTransitionTimerRef.current) {
        clearTimeout(vaultEntryTransitionTimerRef.current);
        vaultEntryTransitionTimerRef.current = null;
      }
      if (vaultEntryCalmTimerRef.current) {
        clearTimeout(vaultEntryCalmTimerRef.current);
        vaultEntryCalmTimerRef.current = null;
      }
      return;
    }

    setIsVaultEntryCalmReady(false);

    if (vaultEntryTransitionPhase === "entered") {
      if (vaultEntryTransitionTimerRef.current) {
        clearTimeout(vaultEntryTransitionTimerRef.current);
      }
      vaultEntryTransitionTimerRef.current = setTimeout(() => {
        setVaultEntryTransitionPhase("idle");
        vaultEntryTransitionTimerRef.current = null;
      }, 420);

      if (vaultEntryCalmTimerRef.current) {
        clearTimeout(vaultEntryCalmTimerRef.current);
      }
      vaultEntryCalmTimerRef.current = setTimeout(() => {
        setIsVaultEntryCalmReady(true);
        vaultEntryCalmTimerRef.current = null;
      }, 150);
    }

    return () => {
      if (vaultEntryTransitionTimerRef.current) {
        clearTimeout(vaultEntryTransitionTimerRef.current);
        vaultEntryTransitionTimerRef.current = null;
      }
      if (vaultEntryCalmTimerRef.current) {
        clearTimeout(vaultEntryCalmTimerRef.current);
        vaultEntryCalmTimerRef.current = null;
      }
    };
  }, [vaultEntryTransitionPhase]);

  useEffect(() => {
    if (vaultEntryTransitionPhase !== "entered") {
      return;
    }
    if (!(vaultPath !== null && ftuxState.notesCount === 0)) {
      return;
    }

    const focusTimer = setTimeout(() => {
      firstThoughtInputRef.current?.focus();
    }, 80);

    return () => clearTimeout(focusTimer);
  }, [ftuxState.notesCount, vaultPath, vaultEntryTransitionPhase]);

  useEffect(() => {
    const isZeroState = vaultPath !== null && ftuxState.notesCount === 0;
    const shouldPausePromptRotation =
      isFirstThoughtFocused || hasFirstThoughtKeystroke;

    const clearPromptTimers = () => {
      if (firstThoughtPromptIntervalRef.current) {
        clearTimeout(firstThoughtPromptIntervalRef.current);
        firstThoughtPromptIntervalRef.current = null;
      }
      if (firstThoughtPromptFadeTimerRef.current) {
        clearTimeout(firstThoughtPromptFadeTimerRef.current);
        firstThoughtPromptFadeTimerRef.current = null;
      }
    };

    if (!isZeroState || shouldPausePromptRotation || !isVaultEntryCalmReady) {
      clearPromptTimers();
      setFirstThoughtPromptCrossfading(false);
      setFirstThoughtPromptNextIndex(null);
      return;
    }

    const cycleDelayMs = randomInt(2200, 2800);
    firstThoughtPromptIntervalRef.current = setTimeout(() => {
      const fadeMs = randomInt(180, 260);
      const overlapRatio = randomInt(62, 72) / 100;
      const overlapDelayMs = Math.max(40, Math.round(fadeMs * overlapRatio));
      const nextIndex =
        (firstThoughtPromptIndex + 1) % FIRST_THOUGHT_PROMPTS.length;

      setFirstThoughtPromptFadeMs(fadeMs);
      setFirstThoughtPromptOverlapDelayMs(overlapDelayMs);
      setFirstThoughtPromptNextIndex(nextIndex);
      setFirstThoughtPromptCrossfading(true);

      if (firstThoughtPromptFadeTimerRef.current) {
        clearTimeout(firstThoughtPromptFadeTimerRef.current);
      }
      firstThoughtPromptFadeTimerRef.current = setTimeout(() => {
        setFirstThoughtPromptIndex(nextIndex);
        setFirstThoughtPromptNextIndex(null);
        setFirstThoughtPromptCrossfading(false);
        firstThoughtPromptFadeTimerRef.current = null;
      }, fadeMs + overlapDelayMs);
    }, cycleDelayMs);

    return () => {
      clearPromptTimers();
    };
  }, [
    firstThoughtPromptIndex,
    ftuxState.notesCount,
    hasFirstThoughtKeystroke,
    isVaultEntryCalmReady,
    isFirstThoughtFocused,
    vaultPath,
  ]);

  useEffect(() => {
    const isZeroState = vaultPath !== null && ftuxState.notesCount === 0;

    if (!isZeroState || !isVaultEntryCalmReady) {
      setShowFirstThoughtPromptEntry(false);
      setShowFirstThoughtGhostEntry(false);
      setShowFirstThoughtHintEntry(false);
      setFirstThoughtExpansionPlan(null);
      setShowFirstThoughtExpansionHint(false);
      setShownFirstThoughtExpansionDraftKey(null);
      setDismissedFirstThoughtExpansionDraftKey(null);
      if (firstThoughtExpansionTimerRef.current) {
        clearTimeout(firstThoughtExpansionTimerRef.current);
        firstThoughtExpansionTimerRef.current = null;
      }
      return;
    }

    setShowFirstThoughtPromptEntry(false);
    setShowFirstThoughtGhostEntry(false);
    setShowFirstThoughtHintEntry(false);
    setFirstThoughtExpansionPlan(null);
    setShowFirstThoughtExpansionHint(false);
    setShownFirstThoughtExpansionDraftKey(null);
    setDismissedFirstThoughtExpansionDraftKey(null);

    const promptDelayMs = vaultEntryTransitionPhase === "entered" ? 0 : 120;
    const ghostDelayMs = vaultEntryTransitionPhase === "entered" ? 180 : 250;
    const hintDelayMs = vaultEntryTransitionPhase === "entered" ? 260 : 350;

    firstThoughtEntryPromptTimerRef.current = setTimeout(() => {
      setShowFirstThoughtPromptEntry(true);
    }, promptDelayMs);
    firstThoughtEntryGhostTimerRef.current = setTimeout(() => {
      setShowFirstThoughtGhostEntry(true);
    }, ghostDelayMs);
    firstThoughtEntryHintTimerRef.current = setTimeout(() => {
      setShowFirstThoughtHintEntry(true);
    }, hintDelayMs);

    return () => {
      if (firstThoughtEntryPromptTimerRef.current) {
        clearTimeout(firstThoughtEntryPromptTimerRef.current);
        firstThoughtEntryPromptTimerRef.current = null;
      }
      if (firstThoughtEntryGhostTimerRef.current) {
        clearTimeout(firstThoughtEntryGhostTimerRef.current);
        firstThoughtEntryGhostTimerRef.current = null;
      }
      if (firstThoughtEntryHintTimerRef.current) {
        clearTimeout(firstThoughtEntryHintTimerRef.current);
        firstThoughtEntryHintTimerRef.current = null;
      }
      if (firstThoughtExpansionTimerRef.current) {
        clearTimeout(firstThoughtExpansionTimerRef.current);
        firstThoughtExpansionTimerRef.current = null;
      }
    };
  }, [
    ftuxState.notesCount,
    isVaultEntryCalmReady,
    vaultEntryTransitionPhase,
    vaultPath,
  ]);

  useEffect(() => {
    const element = firstThoughtInputRef.current;
    if (!element) return;

    element.style.height = "auto";
    element.style.height = `${Math.max(96, element.scrollHeight)}px`;
  }, [firstThoughtDraft]);

  useEffect(() => {
    const isZeroState = vaultPath !== null && ftuxState.notesCount === 0;

    if (!isZeroState || !isVaultEntryCalmReady) {
      setFirstThoughtExpansionPlan(null);
      setShowFirstThoughtExpansionHint(false);
      setShownFirstThoughtExpansionDraftKey(null);
      setDismissedFirstThoughtExpansionDraftKey(null);
      if (firstThoughtExpansionTimerRef.current) {
        clearTimeout(firstThoughtExpansionTimerRef.current);
        firstThoughtExpansionTimerRef.current = null;
      }
      return;
    }

    const trimmedDraft = firstThoughtDraft.trim();
    const draftKey = normalizeFirstThoughtDraft(firstThoughtDraft);

    if (!trimmedDraft) {
      setFirstThoughtExpansionPlan(null);
      setShowFirstThoughtExpansionHint(false);
      setShownFirstThoughtExpansionDraftKey(null);
      setDismissedFirstThoughtExpansionDraftKey(null);
      if (firstThoughtExpansionTimerRef.current) {
        clearTimeout(firstThoughtExpansionTimerRef.current);
        firstThoughtExpansionTimerRef.current = null;
      }
      return;
    }

    const immediatePlan = getFirstThoughtExpansionPlan(firstThoughtDraft);
    if (!immediatePlan) {
      setFirstThoughtExpansionPlan(null);
      setShowFirstThoughtExpansionHint(false);
      if (firstThoughtExpansionTimerRef.current) {
        clearTimeout(firstThoughtExpansionTimerRef.current);
        firstThoughtExpansionTimerRef.current = null;
      }
      return;
    }

    if (dismissedFirstThoughtExpansionDraftKey === draftKey) {
      setShowFirstThoughtExpansionHint(false);
      if (firstThoughtExpansionTimerRef.current) {
        clearTimeout(firstThoughtExpansionTimerRef.current);
        firstThoughtExpansionTimerRef.current = null;
      }
      return;
    }

    if (shownFirstThoughtExpansionDraftKey === draftKey) {
      if (firstThoughtExpansionTimerRef.current) {
        clearTimeout(firstThoughtExpansionTimerRef.current);
        firstThoughtExpansionTimerRef.current = null;
      }
      return;
    }

    if (firstThoughtExpansionTimerRef.current) {
      clearTimeout(firstThoughtExpansionTimerRef.current);
    }

    firstThoughtExpansionTimerRef.current = setTimeout(async () => {
      const draft = firstThoughtDraft;
      if (dismissedFirstThoughtExpansionDraftKey === normalizeFirstThoughtDraft(draft)) {
        setShowFirstThoughtExpansionHint(false);
        return;
      }
      
      const llmPlan = await generateFirstThoughtExpansion(draft);
      let mappedPlan: FirstThoughtExpansionPlan | null = null;

      if (llmPlan && llmPlan.continuations && llmPlan.continuations.length === 3) {
        mappedPlan = {
          intent: "goal",
          suggestions: llmPlan.continuations.map((c) => ({
            label: c.text,
            template: c.structure,
          })) as [FirstThoughtTemplate, FirstThoughtTemplate, FirstThoughtTemplate],
        };
      } else {
        mappedPlan = getFirstThoughtExpansionPlan(draft);
      }

      const validPlan = mappedPlan;

      if (validPlan && validPlan.suggestions && validPlan.suggestions.length > 0) {
        setFirstThoughtExpansionPlan(validPlan);
        setSelectedSuggestionIndex(0);
        setShowFirstThoughtExpansionHint(true);
        setShownFirstThoughtExpansionDraftKey(
          normalizeFirstThoughtDraft(draft),
        );
      } else {
        setShowFirstThoughtExpansionHint(false);
      }
      firstThoughtExpansionTimerRef.current = null;
    }, FIRST_THOUGHT_EXPANSION_IDLE_MS);

    return () => {
      if (firstThoughtExpansionTimerRef.current) {
        clearTimeout(firstThoughtExpansionTimerRef.current);
        firstThoughtExpansionTimerRef.current = null;
      }
    };
  }, [
    firstThoughtDraft,
    shownFirstThoughtExpansionDraftKey,
    dismissedFirstThoughtExpansionDraftKey,
    ftuxState.notesCount,
    isVaultEntryCalmReady,
    vaultPath,
  ]);

  // Helper: run vault initialization (scan + enqueue missing embeddings)
  const runVaultInit = useCallback(async (tree: FileEntry[]) => {
    const mdNotes = collectAllMdMetadata(tree);

    // Get current active note and recent files for priority
    const activeTab = tabs.find((t) => t.id === activeTabId);
    const activePath = activeTab?.path || null;

    await initializeVault(mdNotes, activePath, recentFiles, api);
  }, [tabs, activeTabId, recentFiles]);

  const initializeRef = useRef(false);
  useEffect(startEmbeddingResponsivenessMonitor, []);
  useEffect(() => {
    // Navigation and scrolling need the same foreground priority as typing.
    const foregroundInput = () => markEmbeddingTyping();
    const options = { capture: true, passive: true };
    window.addEventListener('pointerdown', foregroundInput, options);
    window.addEventListener('wheel', foregroundInput, options);
    window.addEventListener('keydown', foregroundInput, options);
    return () => {
      window.removeEventListener('pointerdown', foregroundInput, true);
      window.removeEventListener('wheel', foregroundInput, true);
      window.removeEventListener('keydown', foregroundInput, true);
    };
  }, []);

  // ── Sync global window property for plugin compatibility ─────
  useEffect(() => {
    (window as any).__oo_vault_path = vaultPath;
  }, [vaultPath]);

  // ── Reset Caches and Queue on Vault Path Change ─────
  const prevVaultPathRef = useRef<string | null>(null);
  useEffect(() => {
    if (!vaultPath) return;

    // Only reset caches when switching to a genuinely different vault,
    // not on initial mount. This preserves disk-backed embedding cache
    // so initializeVault can skip notes that are already indexed.
    const isVaultSwitch = prevVaultPathRef.current !== null && prevVaultPathRef.current !== vaultPath;
    prevVaultPathRef.current = vaultPath;

    resetQueueState();
    if (isVaultSwitch) {
      resetEmbeddingsStore();
    }
    clearSpacesCache();
    resetSynthesisCache();
  }, [vaultPath]);

  // A fast tree may commit with the vault. Start its scan after queue reset.
  useTauriVaultIndex(vaultPath, tree, runVaultInit);

  // ── Initialize Core Systems ────────────────────────
  useEffect(() => {
    // Rust has already restored the selected vault. Re-selecting it here
    // races initial note reads, resets watchers and duplicates startup I/O.
    if ('__TAURI_INTERNALS__' in window) return;
    const init = async () => {
      // Always initialize plugin system (needed for marketplace even without vault)
      if (!('__TAURI_INTERNALS__' in window) && !pluginManagerRef.current && !initializeRef.current) {
        initializeRef.current = true;
        try {
          const [{ OOApp }, { PluginManager }] = await Promise.all([
            import("./lib/obsidian-api/app"), import("./lib/pluginManager"),
          ]);
          const ooApp = new OOApp();
          ooAppRef.current = ooApp;
          
          const pm = new PluginManager(ooApp, {
            onCommandsChanged: setPluginCommands,
            onRibbonChanged: setPluginRibbonActions,
            onStatusBarChanged: setPluginStatusBarItems,
            onSettingTabsChanged: setPluginSettingTabs,
            onPluginsChanged: setPluginList,
            onPermissionRequired: (manifest, permissions) => {
              return new Promise<boolean>((resolve) => {
                setPermissionModalData({ manifest, permissions, resolve });
              });
            },
          });
          pluginManagerRef.current = pm;

          // Wire up file navigation from plugins
          (window as any).__oo_open_file = (path: string, mode?: ViewMode) => {
            const queuedOpen = pluginFileOpenQueueRef.current.then(async () => {
              await openFileRef.current(path, mode);
              // Plugins can queue several leaf.openFile calls in one turn.
              // Let React commit each tab before the next call reads tab state.
              await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
            });
            pluginFileOpenQueueRef.current = queuedOpen.catch(() => {});
            return queuedOpen;
          };

          // Listen for plugin view changes from workspace
          ooApp.workspace.on('plugin-views-changed', () => {
            const views = ooApp.workspace.getActivePluginViews();
            setPluginViews(views.map(v => ({
              viewType: v.viewType,
              displayText: v.displayText,
              icon: v.icon,
              containerEl: v.containerEl,
              side: v.side,
              pluginId: v.pluginId,
              leaf: v.leaf,
              visible: v.visible,
              actions: v.actions || [],
            })));

            // Sync main plugin views to tabs
            const mainViews = views.filter(v => v.side === 'main');
            setTabs((prev) => {
              let updated = [...prev];
              let changed = false;
              mainViews.forEach(v => {
                const path = `__plugin__.${v.viewType}`;
                if (!updated.find(t => t.path === path)) {
                  const id = Math.random().toString(36).substr(2, 9);
                  updated.push({
                    id,
                    path,
                    name: v.displayText || v.viewType,
                    isModified: false,
                  });
                  changed = true;
                  setTimeout(() => setActiveTabId(id), 0);
                }
              });
              const currentMainPaths = mainViews.map(v => `__plugin__.${v.viewType}`);
              updated = updated.filter(t => !t.path.startsWith('__plugin__.') || currentMainPaths.includes(t.path));
              if (updated.length !== prev.length) changed = true;
              return changed ? updated : prev;
            });
          });

          ooApp.workspace.on('sidebar-change', (state: { side: 'left' | 'right'; collapsed: boolean }) => {
            if (state.side === 'left') setShowSidebar(!state.collapsed);
            else setShowRightSidebar(!state.collapsed);
          });

          console.log('[PluginSystem] Plugin manager initialized');
          setPluginRuntimeReady(true);
        } catch (pluginErr) {
          console.warn('[PluginSystem] Initialization failed:', pluginErr);
        }
      }

      // Check for saved vault path on startup
      try {
        const savedPath = await api.getVaultPath();
        if (savedPath) {
          // Re-affirm vault path to main process to ensure CWD is set correctly on startup
          await api.setVaultPath(savedPath);
          setVaultPath(savedPath);
          (window as any).__oo_vault_path = savedPath;
          setShowSidebar(true);
        }
      } catch (e) {
        console.log("No saved vault path on startup");
      }
    };
    init();
  }, []);

  // ── Load Plugins when Vault is Active ────────────────
  useEffect(() => {
    if (!vaultPath || !pluginRuntimeReady) return;

    const loadPlugins = async () => {
      const pm = pluginManagerRef.current;
      const ooApp = ooAppRef.current;
      
      if (pm && ooApp) {
        try {
          // Initialize ooApp (now that we have a path)
          try {
            await ooApp.initialize();
          } catch (err) {
            console.error('[OOApp] Initialization failed:', err);
          }

          if (activeSelection.current !== selection) return;
          const tree = await api.getFileTree();
          if (!publishTree(selection, tree)) return;
          // Trigger background vault initialization
          runVaultInit(tree);

          // Discover and load enabled plugins (requires vault)
          try {
            await pm.discoverPlugins();
            await pm.loadEnabledPlugins();
            // Trigger view initialization after all plugins are loaded
            await ooApp.workspace.initializeViews();
            console.log('[PluginSystem] Plugins loaded successfully for vault:', vaultPath);
          } catch (pluginErr) {
            console.warn('[PluginSystem] Plugin loading failed:', pluginErr);
          }
        } catch (err) {
          console.error('[PluginSystem] Error during vault activation:', err);
        }
      }
    };

    loadPlugins();
  }, [selection, pluginRuntimeReady, publishTree]);

  // ── Menu Event Handlers ─────────────────────────────
  useEffect(() => {
    const openGraphFromMenu = () => {
      openGraphAsTabRef.current("manual");
    };
    const openAIGraphFromMenu = () => {
      openGraphAsTabRef.current("ai");
    };

    api.onMenuEvent("menu:open-vault", handleOpenVault);
    api.onMenuEvent("menu:import-files", () => window.dispatchEvent(new Event("oo:import-files")));
    api.onMenuEvent("menu:new-note", handleNewNote);
    api.onMenuEvent("menu:save", handleSave);
    api.onMenuEvent("menu:toggle-graph", openGraphFromMenu);
    api.onMenuEvent("menu:open-ai-graph", openAIGraphFromMenu);
    api.onMenuEvent("menu:command-palette", () => {
      if (settings.coreCommandPalette !== false) setShowCommandPalette(true);
    });
    api.onMenuEvent("menu:toggle-sidebar", () => setShowSidebar((s) => !s));

    return () => {
      [
        "menu:open-vault",
        "menu:import-files",
        "menu:new-note",
        "menu:save",
        "menu:toggle-graph",
        "menu:open-ai-graph",
        "menu:command-palette",
        "menu:toggle-sidebar",
      ].forEach((ch) => api.removeMenuListener(ch));
    };
  }, [settings.coreCommandPalette]);

  const canFocus = Boolean(vaultPath) && ftuxState.notesCount > 0;

  // ── Keyboard Shortcuts ──────────────────────────────
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const ctrl = e.ctrlKey || e.metaKey;
      const shift = e.shiftKey;

      if (e.key === "F8" && !ctrl && !shift && !e.altKey && canFocus) {
        if (e.repeat || e.defaultPrevented || e.isComposing || document.querySelector(".motion-dialog-backdrop, [aria-modal=true]")) return;
        e.preventDefault();
        toggleFocusMode();
      } else if (ctrl && e.key === "p" && settings.coreCommandPalette !== false) {
        e.preventDefault();
        setShowCommandPalette(true);
      } else if (ctrl && !shift && !e.altKey && !e.defaultPrevented && e.key.toLowerCase() === "f") {
        e.preventDefault();
        document.dispatchEvent(new CustomEvent("editor:open-search"));
      } else if (ctrl && shift && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setShowBookmarks(false);
        setShowSidebar(true);
        setQuickSwitcherRequest(request => request + 1);
        setSearchInitialMode("search");
        setShowSearch(true);
      } else if (ctrl && e.key === "n") {
        e.preventDefault();
        handleNewNote();
      } else if (ctrl && shift && !e.altKey && e.key.toLowerCase() === "o" && settings.coreQuickSwitcher !== false) {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent("oo:fuzzy-search"));
      } else if (ctrl && !shift && !e.altKey && e.key.toLowerCase() === "o") {
        e.preventDefault();
        window.dispatchEvent(new Event("oo:import-files"));
      } else if (ctrl && e.key === "s") {
        e.preventDefault();
        handleSave();
      } else if (ctrl && e.key.toLowerCase() === "g") {
        e.preventDefault();
        openGraphAsTabRef.current(shift ? "ai" : "manual");
      } else if (ctrl && e.shiftKey && e.key.toLowerCase() === "c" && settings.coreCanvas !== false) {
        e.preventDefault();
        void handleToggleCanvas();
      } else if (ctrl && shift && e.key.toLowerCase() === "b") {
        e.preventDefault();
        setShowSidebar((s) => !s);
      } else if (ctrl && e.key === "Tab") {
        e.preventDefault();
        if (tabs.length <= 1) return;
        const currentIndex = tabs.findIndex((t) => t.id === activeTabId);
        if (currentIndex === -1) return;
        
        let nextIndex;
        if (shift) {
          nextIndex = (currentIndex - 1 + tabs.length) % tabs.length;
        } else {
          nextIndex = (currentIndex + 1) % tabs.length;
        }
        
        const nextTab = tabs[nextIndex];
        if (nextTab) {
          handleTabSelect(nextTab.id);
        }
      } else if (ctrl && shift && !e.altKey && e.key.toLowerCase() === "t") {
        if (e.defaultPrevented || e.isComposing || document.querySelector(".motion-dialog-backdrop, [aria-modal=true]")) return;
        e.preventDefault();
        if (!e.repeat) void reopenClosedTab();
      } else if (ctrl && e.key === "w") {
        e.preventDefault();
        if (activeTabId) closeTab(activeTabId);
      } else if (e.key === "Escape") {
        setShowSearch(false);
        setShowCommandPalette(false);
        setShowSettings(false);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    
    // Listen for custom events
    const handleOpenDatabase = (e: CustomEvent<{path: string}>) => {
      const tabId = `__database__.${e.detail.path}`;
      const existingLeaf = findLeafWithTab(paneTree, tabId);
      if (existingLeaf) {
        setFocusedLeafId(existingLeaf.id);
        setActiveTabId(tabId);
        setPaneTree((prev) => setActiveTabInLeaf(prev, existingLeaf.id, tabId));
        return;
      }

      const newTab: Tab = {
        id: tabId,
        name: `DB: ${getNoteName(e.detail.path)}`,
        path: tabId,
        isModified: false,
      };

      setPaneTree(prev => {
        // Find leaf to insert into
        const leaf = findLeafWithTab(prev, activeTabId || "") || findFirstLeaf(prev);
        if (leaf) {
          const newTree = insertTabIntoLeaf(prev, leaf.id, newTab);
          return setActiveTabInLeaf(newTree, leaf.id, tabId);
        }
        return prev;
      });
      setActiveTabId(tabId);
    };
    
    window.addEventListener('oo:open-database', handleOpenDatabase as EventListener);
    
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener('oo:open-database', handleOpenDatabase as EventListener);
    };
  }, [activeTabId, tabs, paneTree, selection, closedPaths, settings.coreCommandPalette, settings.coreQuickSwitcher, settings.coreCanvas, canFocus, toggleFocusMode]);


  const refreshTreeFor = useCallback(async (owner: VaultSelection) => {
    if (!owner.path || activeSelection.current !== owner) return;
    try {
      const entries = await api.getFileTree();
      if (publishTree(owner, entries)) return entries;
    } catch (e) {
      console.error("Failed to refresh file tree:", e);
    }
  }, [publishTree]);

  const refreshFileTree = useCallback(async () => {
    // Menu handlers can outlive a render. Capture ownership at dispatch.
    await refreshTreeFor(activeSelection.current);
  }, [refreshTreeFor]);

  const indexMarkdownFileNow = useCallback(async (path: string, content?: string) => {
    if (!path.toLowerCase().endsWith(".md")) return;
    if (path.startsWith(".trash/") || path.startsWith(".openonyx/")) return;
    if (!areEmbeddingsAvailable()) return;

    enqueueJob({
      id: `embed-${path}`, type: "embed", path,
      content: typeof content === "string" ? content : "",
      priority: currentContentPathRef.current === path ? 0 : 2,
      enqueuedAt: Date.now(),
    });
    void startProcessing(api);
  }, []);

  useEffect(() => {
    const onFileCreated = () => {
      if (activeSelection.current === selection) void refreshFileTree();
    };

    const onFileWritten = (event: Event) => {
      const detail = (event as CustomEvent<{ path?: string; content?: string }>).detail;
      if (!detail?.path || activeSelection.current !== selection) return;
      invalidateLibraryPreview.current?.(detail.path);
      void indexMarkdownFileNow(detail.path, detail.content);
    };

    window.addEventListener("openonyx:file-created", onFileCreated as EventListener);
    window.addEventListener("openonyx:directory-created", onFileCreated as EventListener);
    window.addEventListener("openonyx:file-written", onFileWritten as EventListener);

    const unsubscribeVaultWatcher = api.onVaultFileChanges?.((changes) => {
      if (activeSelection.current !== selection) return;
      const meaningfulChanges = changes.filter((change) => {
        const path = change.path || "";
        return path && !path.startsWith(".openonyx/") && !path.startsWith(".trash/");
      });
      if (meaningfulChanges.length === 0) return;

      const needsTreeRefresh = meaningfulChanges.some(
        (change) => change.isDirectory || change.type === "create" || change.type === "delete" || change.type === "rename",
      );
      if (needsTreeRefresh) {
        void refreshFileTree();
      }
      for (const change of meaningfulChanges) {
        if (!change.isDirectory) invalidateLibraryPreview.current?.(change.path, change.type === "modify");
        if (!change.isDirectory && change.type !== "delete") {
          void indexMarkdownFileNow(change.path);
        } else if (change.type === "delete") {
          cancelNoteJobs(change.path, change.isDirectory);
          void (async () => {
            try {
              const store = loadStore();
              if (change.isDirectory) removeEmbeddingsByPrefix(store, change.path);
              else removeEmbedding(store, change.path);
            } catch (err) {
              console.warn("[Auto-index] Failed to remove deleted file embedding:", err);
            }
          })();
        }
      }
    });

    return () => {
      window.removeEventListener("openonyx:file-created", onFileCreated as EventListener);
      window.removeEventListener("openonyx:directory-created", onFileCreated as EventListener);
      window.removeEventListener("openonyx:file-written", onFileWritten as EventListener);
      unsubscribeVaultWatcher?.();
    };
  }, [indexMarkdownFileNow, refreshFileTree, selection]);

  const promptForInput = useCallback(
    (
      title: string,
      message: string,
      defaultValue = "",
    ): Promise<string | null> => {
      return new Promise((resolve) => {
        setModal({
          type: "prompt",
          title,
          message,
          defaultValue,
          onConfirm: (result) => {
            if (typeof result !== "string") {
              resolve(null);
              return;
            }
            const trimmed = result.trim();
            resolve(trimmed ? trimmed : null);
          },
        });
      });
    },
    [],
  );

  // useVaultSession calls these setters on either side of its awaited tree
  // read. Bind the pair to this invocation's selection, never to the root
  // that happens to be current when the promise settles.
  const sessionTree = useMemo(() => {
    let owner: VaultSelection | undefined;
    return {
      setVaultPath(path: string | null) {
        const next = setVaultPath(path);
        if (!owner) {
          owner = next;
        } else if (path) {
          // Two overlapping opens from the same render share untagged
          // callbacks. Neither result can be attributed safely. Read once
          // with the new owner instead of guessing by completion order.
          void refreshTreeFor(next).then(entries => {
            if (entries && activeSelection.current === next) void runVaultInit(entries);
          });
        }
      },
      setFileTree(entries: FileEntry[]) {
        if (owner) publishTree(owner, entries);
      },
      runVaultInit(entries: FileEntry[]) {
        if (owner && activeSelection.current === owner) {
          owner = undefined;
          return runVaultInit(entries);
        }
      },
    };
  }, [selection, setVaultPath, publishTree, refreshTreeFor, runVaultInit]);

  const {
    loadVaultData,
    refreshPreviouslyOpenedVaults,
    handleShowVaultManager,
    handleOpenVault,
    handleCreateVault,
    handleSwitchVault,
    handleCloseVault,
    handleWelcomeVaultAction,
    handleCopyVaultId,
    handleRenameVault,
    handleMoveVault,
    handleRemoveVaultFromList,
  } = useVaultSession({
    vaultPath,
    ...sessionTree,
    previouslyOpenedVaults,
    setPreviouslyOpenedVaults,
    showVaultManager,
    setShowVaultManager,
    vaultEntryTransitionPhase,
    setVaultEntryTransitionPhase,
    settings,
    setShowSidebar,
    setPaneTree,
    setTabs,
    setActiveTabId,
    setFocusedLeafId,
    handleOpenNewTab,
    showToast,
    promptForInput,
  });

  const getParentPath = (targetPath: string): string => {
    const normalized = targetPath.replace(/[\\/]+$/, "");
    const index = Math.max(normalized.lastIndexOf("/"), normalized.lastIndexOf("\\"));
    return index > 0 ? normalized.slice(0, index) : normalized;
  };

  const getPathLeafName = (targetPath: string): string =>
    targetPath.replace(/[\\/]+$/, "").split(/[/\\]/).filter(Boolean).pop() ||
    "Untitled vault";

  const joinNativePath = (parentPath: string, name: string): string => {
    const separator = parentPath.includes("\\") ? "\\" : "/";
    return `${parentPath.replace(/[\\/]+$/, "")}${separator}${name}`;
  };


  const getUniqueCanvasPath = useCallback(
    async (requestedName: string): Promise<string> => {
      const safeBase =
        requestedName.replace(/[\\/:*?"<>|]/g, "-").trim() || "Untitled canvas";
      const canonical = isCanvasFile(safeBase)
        ? safeBase
        : `${safeBase}.canvas`;
      const currentTab = tabs.find((tab) => tab.id === activeTabId);
      const activeFolder =
        settings.canvasDefaultLocation === "same-folder" &&
        currentTab?.path &&
        !currentTab.path.startsWith("__") &&
        currentTab.path.includes("/")
          ? currentTab.path.slice(0, currentTab.path.lastIndexOf("/") + 1)
          : "";
      const basePath = canonical.includes("/") ? canonical : `${activeFolder}${canonical}`;
      const stem = basePath.replace(/\.canvas$/i, "");

      let candidate = basePath;
      let suffix = 2;
      while (await api.fileExists(candidate)) {
        candidate = `${stem} ${suffix}.canvas`;
        suffix += 1;
      }
      return candidate;
    },
    [activeTabId, settings.canvasDefaultLocation, tabs],
  );

  const createCanvasDocumentWithPrompt = useCallback(
    async (defaultName = "Untitled canvas"): Promise<string | null> => {
      if (!vaultPath) return null;

      const input = await promptForInput(
        "New Canvas",
        "Enter canvas name:",
        defaultName,
      );
      if (!input) return null;

      const filePath = await getUniqueCanvasPath(input);
      const initialCanvas = JSON.stringify({ nodes: [], edges: [] }, null, 2);

      try {
        await api.createFile(filePath, initialCanvas);
        await refreshFileTree();
        return filePath;
      } catch {
        return null;
      }
    },
    [vaultPath, refreshFileTree, promptForInput, getUniqueCanvasPath],
  );

  // ── Layout Groups Operations ─────────────────────────
  const {
    handleOpenCreateGroupModal,
    handleSaveGroupConfirm,
    handleRestoreGroup,
    handleOpenPathsAsGroup,
    handleCreateGroupFromPaths,
    handleCreateGroupFromFolder,
    handleCreateGroupFromFile,
    handleCreateGroupFromTab,
    handleUpdateActiveGroup,
    handleRenameGroup,
    handleChangeGroupColor,
    handleDeleteGroup,
    handleDuplicateGroup,
    handleToggleGroupAutoSave,
    handleAddFileToGroup,
    handleToggleGroupCollapse,
    handleAddTabToGroup,
    handleGroupModalClose,
  } = useLayoutGroups({
    vaultPath,
    groups,
    setGroups,
    activeGroupId,
    setActiveGroupId,
    paneTree,
    setPaneTree,
    activeTabId,
    setActiveTabId,
    focusedLeafId,
    setFocusedLeafId,
    tabs,
    setTabs,
    collapsedGroupIds,
    setCollapsedGroupIds,
    hasUnsavedChanges,
    setHasUnsavedChanges,
    setCanvasFilePath,
    setCurrentContent,
    setBacklinks,
    setGroupModalData,
    groupModalData,
    showToast,
    scrollCursorCacheRef,
    skipTabSyncRef,
  });

  const handleCreateDailyNote = useCallback(() => {
    if (settings.coreDailyNotes !== false && vaultPath) setShowDailyCalendar(true);
  }, [settings.coreDailyNotes, vaultPath]);

  // ── Backlinks ───────────────────────────────────────
  const ownsSelection = useCallback((owner: VaultSelection) =>
    activeSelection.current === owner && matchesSelection(api, owner.path, owner.nativeGeneration), []);

  const loadBacklinks = useCallback(async (filePath: string) => {
    const owner = activeSelection.current;
    const request = ++backlinkRequest.current;
    const root = (window as any).__oo_vault_path;
    const current = () => request === backlinkRequest.current && root === (window as any).__oo_vault_path
      && ownsSelection(owner);
    try {
      const links = await api.getBacklinks(filePath);
      if (current()) setBacklinks(links);
    } catch {
      if (current()) setBacklinks([]);
    }
  }, [api, setBacklinks, ownsSelection]);

  // The visible leaf owns note loading. Avoid a second read for every tab switch.
  useEffect(() => {
    if (!activeTabId) {
      setCurrentContent("");
      setBacklinks([]);
    }
  }, [activeTabId]);

  // Read open notes concurrently so their first selection can paint from memory.
  useEffect(() => {
    if (!vaultPath) return;
    let cancelled = false;
    const paths = [...new Set(tabs.map((tab) => tab.path))]
      .filter(isHostEditableMarkdownPath)
      .slice(0, 12);
    for (const path of paths) {
      const key = `${vaultPath}\0${path}`;
      if (tabContentCacheRef.current.has(key)) continue;
      let pending = tabContentPrefetchRef.current.get(key);
      if (!pending) {
        pending = api.readFile(path);
        tabContentPrefetchRef.current.set(key, pending);
        void pending.finally(() => tabContentPrefetchRef.current.delete(key)).catch(() => {});
      }
      void pending.then((content) => {
        if (!cancelled && typeof content === "string" && !tabContentCacheRef.current.has(key)) rememberTabContent(path, content);
      }).catch(() => {
        // The active leaf reports read errors when the user opens the note.
      });
    }
    return () => { cancelled = true; };
  }, [tabs, vaultPath, rememberTabContent]);

  const rememberRenameRedirect = useCallback((oldPath: string, newPath: string) => {
    const redirects = renameRedirectsRef.current;
    redirects.set(oldPath, newPath);
    window.setTimeout(() => {
      if (redirects.get(oldPath) === newPath) redirects.delete(oldPath);
    }, 30_000);
  }, []);

  const resolveRenamedPath = useCallback((path: string): string => {
    const redirects = renameRedirectsRef.current;
    const exact = redirects.get(path);
    if (exact) return exact;
    for (const [oldPath, newPath] of redirects) {
      const oldPrefix = oldPath.endsWith("/") ? oldPath : `${oldPath}/`;
      if (path.startsWith(oldPrefix)) {
        const newPrefix = newPath.endsWith("/") ? newPath : `${newPath}/`;
        return `${newPrefix}${path.slice(oldPrefix.length)}`;
      }
    }
    return path;
  }, []);

  const updateOpenPathsAfterRename = useCallback((oldPath: string, newPath: string, isDirectory: boolean) => {
    rememberRenameRedirect(oldPath, newPath);

    const remapPath = (path: string) => {
      if (path === oldPath) return newPath;
      if (isDirectory) {
        const oldPrefix = oldPath.endsWith("/") ? oldPath : `${oldPath}/`;
        if (path.startsWith(oldPrefix)) {
          const newPrefix = newPath.endsWith("/") ? newPath : `${newPath}/`;
          return `${newPrefix}${path.slice(oldPrefix.length)}`;
        }
      }
      return path;
    };

    setTabs((prev) =>
      prev.map((tab) => {
        const nextPath = remapPath(tab.path);
        return nextPath === tab.path ? tab : { ...tab, path: nextPath, name: getNoteName(nextPath) };
      }),
    );

    setStarredNotes((prev) => prev.map(remapPath));

    if (activeTabId) {
      const active = tabs.find((tab) => tab.id === activeTabId);
      if (active && remapPath(active.path) !== active.path) {
        loadBacklinks(remapPath(active.path));
      }
    }
  }, [activeTabId, loadBacklinks, rememberRenameRedirect, setStarredNotes, setTabs, tabs]);

  const updateEmbeddingsAfterRename = useCallback((oldPath: string, newPath: string, isDirectory: boolean) => {
    cancelNoteJobs(oldPath, isDirectory);
    const store = loadStore();
    if (isDirectory) {
      renameEmbeddingsByPrefix(store, oldPath, newPath);
      return;
    }
    if (!oldPath.toLowerCase().endsWith(".md")) return;
    if (newPath.toLowerCase().endsWith(".md")) {
      renameEmbeddingPath(store, oldPath, newPath);
    } else {
      removeEmbedding(store, oldPath);
    }
  }, []);

  // ── File Operations ─────────────────────────────────
  const openFile = async (filePath: string, mode?: ViewMode, existingOnly = false, passage?: SearchTarget) => {
    // Bind the open to the render that supplied the Library handler. A
    // repeated path (even the same vault root) can belong to a new selection.
    // Once an IPC was skipped, a later confirmation cannot revive this open.
    let cancelled = false;
    const current = () => {
      if (!ownsSelection(selection)) cancelled = true;
      return !cancelled;
    };
    filePath = resolveRenamedPath(filePath);
    if (isHostEditableMarkdownPath(filePath) && !current()) return;
    const targetMode = mode ?? settings.defaultView ?? "editor";
    const cachedViewState = scrollCursorCacheRef.current[filePath] || {};
    if (mode || !cachedViewState.viewMode) {
      scrollCursorCacheRef.current[filePath] = {
        ...cachedViewState,
        viewMode: targetMode,
      };
    }
    // Excalidraw drawings are Markdown-backed but must be opened in the
    // registered Excalidraw view, not the host Markdown editor.
    const app = ooAppRef.current;
    const file = app?.vault.getFileByPath(filePath);
    // Files created or edited by plugins can reach the UI before the regular
    // vault event has populated MetadataCache. Refresh it before routing a
    // Markdown-backed custom view such as Kanban or Excalidraw.
    if (file?.extension === 'md') {
      await app?.metadataCache.updateFileCache(file);
      if (!current()) return;
    }
    const isExcalidrawDrawing = isStandaloneExcalidrawFile(filePath)
      || Boolean(file && app?.metadataCache.getFileCache(file)?.frontmatter?.['excalidraw-plugin']);
    if (isExcalidrawDrawing) {
      const workspace = app?.workspace as any;
      if (file && workspace?._viewCreators?.has('excalidraw')) {
        const leaf = workspace.getLeaf('tab');
        await leaf.setViewState({ type: 'excalidraw', state: { file: file.path }, active: true });
        if (!current()) return;
        if (leaf.view?.getViewType?.() === 'excalidraw') {
          workspace.setActiveLeaf(leaf);
          return;
        }
      }
    }

    // Kanban boards are Markdown files, distinguished by their frontmatter.
    // Route them through the plugin view before the normal Markdown reader.
    const isKanbanDrawing = Boolean(file && isKanbanBoard(
      app?.metadataCache.getFileCache(file)?.frontmatter,
    ));
    if (isKanbanDrawing) {
      const workspace = app?.workspace as any;
      if (file && workspace?._viewCreators?.has('kanban')) {
        const leaf = workspace.getLeaf('tab');
        await leaf.setViewState({ type: 'kanban', state: { file: file.path }, active: true });
        if (!current()) return;
        if (leaf.view?.getViewType?.() === 'kanban') {
          workspace.setActiveLeaf(leaf);
          return;
        }
      }
    }

    const readOrCreateMissingMarkdown = async (path: string): Promise<string | null> => {
      // PDF bytes are read by the shared document viewer, never as Markdown.
      if (path.toLowerCase().endsWith(".pdf")) return "";
      const existing = app?.vault.getFileByPath(path);
      const noteTitle = getNoteName(path);
      const fallback = `# ${noteTitle}\n\n`;
      // The existence check and a possible create each precede another IPC.
      const result = await readOrCreateMarkdown({
        fileExists: name => api.fileExists(name),
        createFile: async (name, text) => { if (current()) await api.createFile(name, text); },
        readFile: async name => current() ? api.readFile(name) : "",
      }, path, existingOnly || Boolean(existing), fallback);
      if (!current()) return null;
      if (result.created) {
        if (collaborationEngine.activeSpaceId) {
          await collaborationEngine.persistNoteEdit(path, result.content);
          if (!current()) return null;
          syncEngine.triggerPush();
        }
        await refreshFileTree();
      }
      return current() ? result.content : null;
    };

    // Track recent files (keep last 20)
    setRecentFiles((prev) => {
      const filtered = prev.filter((p) => p !== filePath);
      return [filePath, ...filtered].slice(0, 20);
    });

    // Determine starting tabs for this operation (filter out active "New tab" if we're replacing it)
    let baseTabs = tabs;
    let replacingNewTabId: string | null = null;
    if (activeTab?.path === "__new_tab__") {
      replacingNewTabId = activeTabId;
      baseTabs = tabs.filter(t => t.id !== activeTabId);
    }

    const existingBaseTab = baseTabs.find((t) => t.path === filePath);
    const isGroupTab = existingBaseTab && existingBaseTab.groupId === activeGroupId;

    if (activeGroupId && !isGroupTab) {
      setActiveGroupId(null);

      const ungroupedTabs = getUngroupedTabsToPreserve(baseTabs, collectAllTabs(paneTree), groups);
      const existingUngroupedTab = existingBaseTab && isUngroupedTab(existingBaseTab, groups)
        ? existingBaseTab
        : null;
      const targetTab = existingUngroupedTab || {
        id: generateId(),
        path: filePath,
        name: getNoteName(filePath),
        isModified: false,
        groupId: null,
      };

      if (!ungroupedTabs.some((tab) => tab.id === targetTab.id)) {
        ungroupedTabs.push(targetTab);
      }

      const newTree: PaneLeaf = {
        type: 'leaf',
        id: generateId(),
        tabs: ungroupedTabs,
        activeTabId: targetTab.id,
      };

      skipTabSyncRef.current = true;
      setPaneTree(newTree);
      setTabs(ungroupedTabs);
      setActiveTabId(targetTab.id);
      if (passage) requestSearchPassage(targetTab.id, filePath, passage);
      setFocusedLeafId(newTree.id);

      if (isCanvasFile(filePath)) {
        setRecentCanvasFiles((prev) => {
          const filtered = prev.filter((p) => p !== filePath);
          return [filePath, ...filtered].slice(0, 12);
        });
        setShowThoughtModel(false);
        setShowGraph(false);
        setShowCanvas(false);
        setCanvasFullScreen(false);
        setCanvasFilePath(filePath);
        setCurrentContent("");
        setBacklinks([]);
      } else {
        const content = await readOrCreateMissingMarkdown(filePath);
        if (content === null || !current()) return;
        setCurrentContent(content);
        setViewMode(targetMode);
        loadBacklinks(filePath);
      }
      return;
    }

    if (isCanvasFile(filePath)) {
      setRecentCanvasFiles((prev) => {
        const filtered = prev.filter((p) => p !== filePath);
        return [filePath, ...filtered].slice(0, 12);
      });
      setShowThoughtModel(false);
      setShowGraph(false);
      setShowCanvas(false);
      setCanvasFullScreen(false);
      setCanvasFilePath(filePath);
      
      const existingCanvasTab = baseTabs.find((t) => t.path === filePath);
      if (existingCanvasTab) {
        setTabs(baseTabs); // Apply the removal of New Tab if it happened
        setActiveTabId(existingCanvasTab.id);
        const leaf = findLeafWithTab(paneTree, existingCanvasTab.id);
        if (leaf) {
          setFocusedLeafId(leaf.id);
        }
      } else {
        const canvasTab: Tab = {
          id: generateId(),
          path: filePath,
          name: getNoteName(filePath),
          isModified: false,
        };
        setTabs([...baseTabs, canvasTab]);
        setActiveTabId(canvasTab.id);
      }
      setCurrentContent("");
      setBacklinks([]);
      return;
    }

    // Check if tab already exists in our base set
    const existingTab = baseTabs.find((t) => t.path === filePath);
    if (existingTab) {
      setTabs(baseTabs); // Apply removal of New Tab if it happened
      setActiveTabId(existingTab.id);
      if (passage) requestSearchPassage(existingTab.id, filePath, passage);
      const leaf = findLeafWithTab(paneTree, existingTab.id);
      if (leaf) {
        setFocusedLeafId(leaf.id);
      }
      const content = await readOrCreateMissingMarkdown(filePath);
      if (content === null || !current()) return;
      setCurrentContent(content);
      setViewMode(targetMode);
      loadBacklinks(filePath);
      return;
    }

    // Open new tab
    const content = await readOrCreateMissingMarkdown(filePath);
    if (content === null || !current()) return;
    const newTab: Tab = {
      id: generateId(),
      path: filePath,
      name: getNoteName(filePath),
      isModified: false,
    };

    setTabs([...baseTabs, newTab]);
    setActiveTabId(newTab.id);
    if (passage) requestSearchPassage(newTab.id, filePath, passage);
    setCurrentContent(content);
    setViewMode(targetMode);
    loadBacklinks(filePath);
  };

  // Keep plugin-originated opens bound to the current render's tab state.
  openFileRef.current = openFile;

  // Restored tabs are rehydrated from the local workspace layout rather than
  // opened through openFile(). Promote an already-open Kanban Markdown tab as
  // soon as the plugin has registered its view creator.
  useEffect(() => {
    const tabPath = tabs.find((tab) => tab.id === activeTabId)?.path;
    if (!tabPath?.toLowerCase().endsWith('.md')) return;

    let cancelled = false;
    const routeRestoredKanbanTab = async () => {
      const app = ooAppRef.current;
      const file = app?.vault.getFileByPath(tabPath);
      const workspace = app?.workspace as any;
      if (!app || !file || !workspace?._viewCreators?.has('kanban')) return;

      await app.metadataCache.updateFileCache(file);
      if (cancelled || !isKanbanBoard(app.metadataCache.getFileCache(file)?.frontmatter)) return;
      if (workspace.activeLeaf?.view?.getViewType?.() === 'kanban') return;

      const leaf = workspace.getLeaf('tab');
      await leaf.setViewState({ type: 'kanban', state: { file: file.path }, active: true });
      if (!cancelled && leaf.view?.getViewType?.() === 'kanban') workspace.setActiveLeaf(leaf);
    };

    void routeRestoredKanbanTab().catch((error) => {
      console.error('[Kanban] Failed to route restored board:', error);
    });
    return () => { cancelled = true; };
  }, [activeTabId, pluginList, tabs]);


  const openGraphAsTab = useCallback(
    (mode: GraphMode = "manual") => {
      setGraphMode(mode);
      setShowThoughtModel(false);
      setShowCanvas(false);
      setShowGraph(false);

      const tabName = mode === "ai" ? "AI Graph" : "Graph";
      const existingGraphTab = tabs.find((t) => t.path === GRAPH_TAB_PATH);
      if (existingGraphTab) {
        if (existingGraphTab.name !== tabName) {
          setTabs((prev) =>
            prev.map((t) => (t.id === existingGraphTab.id ? { ...t, name: tabName } : t))
          );
        }
        setActiveTabId(existingGraphTab.id);
        const leaf = findLeafWithTab(paneTree, existingGraphTab.id);
        if (leaf) {
          setFocusedLeafId(leaf.id);
          setPaneTree((prev) => setActiveTabInLeaf(prev, leaf.id, existingGraphTab.id));
        }
      } else {
        const graphTab: Tab = {
          id: generateId(),
          path: GRAPH_TAB_PATH,
          name: tabName,
          isModified: false,
        };
        setTabs((prev) => [...prev, graphTab]);
        setActiveTabId(graphTab.id);
      }

      setCurrentContent("");
      setBacklinks([]);

      requestAnimationFrame(() => {
        window.dispatchEvent(new Event("resize"));
      });
    },
    [tabs, paneTree],
  );
  openGraphAsTabRef.current = openGraphAsTab;

  const openSpacesAsTab = () => {
    setShowThoughtModel(false);
    setShowCanvas(false);
    setShowGraph(false);

    const existingSpacesTab = tabs.find((t) => t.path === SPACES_TAB_PATH);
    if (existingSpacesTab) {
      setActiveTabId(existingSpacesTab.id);
      const leaf = findLeafWithTab(paneTree, existingSpacesTab.id);
      if (leaf) {
        setFocusedLeafId(leaf.id);
      }
    } else {
      const spacesTab: Tab = {
        id: generateId(),
        path: SPACES_TAB_PATH,
        name: "Spaces",
        isModified: false,
      };
      setTabs((prev) => [...prev, spacesTab]);
      setActiveTabId(spacesTab.id);
    }

    setCurrentContent("");
    setBacklinks([]);
  };

  const handleExpandFirstThought = useCallback(() => {
    if (!firstThoughtExpansionPlan) return;
    if (!firstThoughtDraft.trim()) return;

    const suggestion = firstThoughtExpansionPlan.suggestions[selectedSuggestionIndex];
    if (!suggestion) return;

    const expandedDraft = expandFirstThoughtDraft(
      firstThoughtDraft,
      suggestion.template,
    );

    setFirstThoughtDraft(expandedDraft.value);
    setShowFirstThoughtExpansionHint(false);
    setDismissedFirstThoughtExpansionDraftKey(
      normalizeFirstThoughtDraft(expandedDraft.value),
    );

    window.requestAnimationFrame(() => {
      const element = firstThoughtInputRef.current;
      if (!element) return;
      element.focus();
      const cursor = Math.min(expandedDraft.cursor, expandedDraft.value.length);
      element.setSelectionRange(cursor, cursor);
    });
  }, [firstThoughtDraft, firstThoughtExpansionPlan, selectedSuggestionIndex]);

  const handleIgnoreFirstThoughtExpansion = useCallback(() => {
    setShowFirstThoughtExpansionHint(false);
    setDismissedFirstThoughtExpansionDraftKey(
      normalizeFirstThoughtDraft(firstThoughtDraft),
    );
  }, [firstThoughtDraft]);

  const handleCreateFirstThought = useCallback(async () => {
    if (!vaultPath) return;

    const thought = firstThoughtDraft.trim();
    if (!thought) return;

    const slugBase = thought
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, " ")
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 6)
      .join("-") || `first-thought-${Date.now()}`;

    let candidatePath = `${slugBase}.md`;
    let suffix = 2;
    while (await api.fileExists(candidatePath)) {
      candidatePath = `${slugBase}-${suffix}.md`;
      suffix += 1;
    }

    const heading = thought
      .split(/\n+/)
      .find((line) => line.trim().length > 0)
      ?.trim()
      .slice(0, 80) || "First thought";

    const content = `# ${heading}\n\n${thought}\n`;
    await api.createFile(candidatePath, content);
    if (collaborationEngine.activeSpaceId) {
      await collaborationEngine.persistNoteEdit(candidatePath, content);
      syncEngine.triggerPush();
    }
    setFtuxState((prev) => ({ ...prev, notesCount: Math.max(1, prev.notesCount + 1) }));
    setVaultEntryTransitionPhase("idle");
    await refreshFileTree();
    await openFile(candidatePath, "editor");
    setFirstThoughtDraft("");
    setFirstThoughtExpansionPlan(null);
    setShowFirstThoughtExpansionHint(false);
    setShownFirstThoughtExpansionDraftKey(null);
    setDismissedFirstThoughtExpansionDraftKey(null);

    // createFile emits the authoritative indexing event.
    void getAnnotation(candidatePath, content)
      .then((annotation) => {
        if (annotation) {
          setInlineAnnotationByPath(prev => ({ ...prev, [candidatePath]: annotation }));
        }
      })
      .catch(() => {
        // ignore annotation failures in FTUX entry
      });
  }, [firstThoughtDraft, refreshFileTree, vaultPath, openFile]);

  const handleToggleCanvas = async () => {
    const path = await createCanvasDocumentWithPrompt("Untitled canvas");
    if (!path) return;
    await openFile(path, "preview");
  };

  const getActiveCanvasPath = useCallback((): string | null => {
    const tab = tabs.find((t) => t.id === activeTabId);
    if (tab && isCanvasFile(tab.path)) return tab.path;
    if (showCanvas && canvasFilePath) return canvasFilePath;
    return null;
  }, [tabs, activeTabId, showCanvas, canvasFilePath]);

  const readCanvasDocument = useCallback(async (): Promise<{
    path: string;
    content: string;
  } | null> => {
    const path = getActiveCanvasPath();
    if (!path) return null;
    try {
      const content = await api.readFile(path);
      return {
        path,
        content: content?.trim()
          ? content
          : JSON.stringify({ nodes: [], edges: [] }, null, 2),
      };
    } catch {
      return {
        path,
        content: JSON.stringify({ nodes: [], edges: [] }, null, 2),
      };
    }
  }, [getActiveCanvasPath]);

  const handleDuplicateCanvas = useCallback(async () => {
    const source = await readCanvasDocument();
    if (!source) return;
    const baseName =
      source.path
        .replace(/\.canvas$/i, "")
        .split("/")
        .pop() || "Canvas copy";
    const targetName = await promptForInput(
      "Duplicate Canvas",
      "Enter duplicate canvas name:",
      `${baseName} copy`,
    );
    if (!targetName) return;

    const targetPath = await getUniqueCanvasPath(targetName);
    await api.createFile(targetPath, source.content);
    await refreshFileTree();
    await openFile(targetPath, "preview");
  }, [
    readCanvasDocument,
    promptForInput,
    getUniqueCanvasPath,
    refreshFileTree,
    openFile,
  ]);

  const handleSaveCanvasAs = useCallback(async () => {
    const source = await readCanvasDocument();
    if (!source) return;
    const baseName =
      source.path
        .replace(/\.canvas$/i, "")
        .split("/")
        .pop() || "Canvas";
    const targetName = await promptForInput(
      "Save Canvas As",
      "Enter new canvas name:",
      `${baseName} copy`,
    );
    if (!targetName) return;

    const targetPath = await getUniqueCanvasPath(targetName);
    await api.createFile(targetPath, source.content);
    await refreshFileTree();
    await openFile(targetPath, "preview");
  }, [
    readCanvasDocument,
    promptForInput,
    getUniqueCanvasPath,
    refreshFileTree,
    openFile,
  ]);

  const handleNewNote = async (parentPath?: string) => {
    if (!vaultPath) return;

    setModal({
      type: "prompt",
      title: "New Note",
      message: "Enter note name:",
      onConfirm: async (name) => {
        if (typeof name !== "string" || !name.trim()) return;

        const trimmed = name.trim();
        const fileName = /\.(md|canvas)$/i.test(trimmed)
          ? trimmed
          : `${trimmed}.md`;
        
        let activeFolder = "";
        if (parentPath) {
          activeFolder = parentPath.endsWith("/") ? parentPath : `${parentPath}/`;
        } else if (parentPath === undefined) {
          // Library passes "" for an explicit vault-root destination.
          activeFolder =
            settings.defaultNoteLocation === "same-folder" &&
            activeTab?.path &&
            !activeTab.path.startsWith("__") &&
            activeTab.path.includes("/")
              ? activeTab.path.slice(0, activeTab.path.lastIndexOf("/") + 1)
              : "";
        }
        const targetPath = fileName.includes("/") ? fileName : `${activeFolder}${fileName}`;
        const content = isCanvasFile(fileName)
          ? JSON.stringify({ nodes: [], edges: [] }, null, 2)
          : `# ${trimmed.replace(".md", "")}\n\n`;

        await api.createFile(targetPath, content);
        if (collaborationEngine.activeSpaceId && !isCanvasFile(fileName)) {
          await collaborationEngine.persistNoteEdit(targetPath, content);
          syncEngine.triggerPush();
        }
        await refreshFileTree();
        await openFile(targetPath);
      },
    });
  };

  const handleCreateNamedNote = useCallback(
    async (rawName?: string, fromNewTab = false) => {
      if (!vaultPath) return;

      const trimmed = (rawName || "").trim();
      if (!trimmed && !fromNewTab) {
        await handleNewNote();
        return;
      }

      let fileName = /\.(md|canvas)$/i.test(trimmed)
        ? trimmed
        : `${trimmed}.md`;
      if (fromNewTab) {
        if (!ownsSelection(selection)) return;
        if (!trimmed) {
          let suffix = 1;
          fileName = "Untitled.md";
          while (await api.fileExists(fileName)) {
            if (!ownsSelection(selection)) return;
            fileName = `Untitled ${++suffix}.md`;
          }
        } else if (await api.fileExists(fileName)) {
          throw new Error("A note with this name already exists.");
        }
        if (!ownsSelection(selection)) return;
      }
      const content = !trimmed ? "" : isCanvasFile(fileName)
        ? JSON.stringify({ nodes: [], edges: [] }, null, 2)
        : `# ${trimmed.replace(/\.md$/i, "")}` + "\n\n";

      await api.createFile(fileName, content);
      if (!ownsSelection(selection)) return;
      if (collaborationEngine.activeSpaceId && !isCanvasFile(fileName)) {
        await collaborationEngine.persistNoteEdit(fileName, content);
        syncEngine.triggerPush();
      }
      await refreshFileTree();
      if (ownsSelection(selection)) await openFile(fileName);
    },
    [vaultPath, selection, ownsSelection, handleNewNote, refreshFileTree, openFile],
  );

  // ── Inline suggestions (appear inside editor) ──────────────────────────
  const {
    inlineSuggestions,
    nextStepSuggestions,
    inlineSuggestionsByPath,
    setInlineSuggestionsByPath,
    nextStepSuggestionsByPath,
    setNextStepSuggestionsByPath,
    inlineAnnotationByPath,
    setInlineAnnotationByPath,
    generatingInsightPaths,
    setGeneratingInsightPaths,
    showInlineInsightByTab,
    setShowInlineInsightByTab,
    refreshInlineSuggestions,
    refreshInlineAnnotation,
    handleInlineAccept,
    handleInlineReject,
    handleGenerateInsight,
  } = useInlineSuggestions({
    vaultPath,
    vaultGeneration: selection.generation,
    nativeVaultGeneration: selection.nativeGeneration,
    tabs,
    activeTabId,
    paneTree,
    setCurrentContent,
    loadBacklinks,
    currentContentRef,
    collectAllActiveTabPaths,
  });

  const handleSave = async () => {
    if (!activeTabId) return;
    const tab = tabs.find((t) => t.id === activeTabId);
    if (!tab) return;
    if (!isHostEditableMarkdownPath(tab.path)) return;
    if (currentContentPathRef.current !== tab.path) {
      console.warn("[Editor] Refusing to save content for mismatched path", {
        targetPath: tab.path,
        contentPath: currentContentPathRef.current,
      });
      showToast("Save skipped because editor content is still loading. Try again in a moment.", "error");
      return;
    }

    const snapshot = drafts.get(tab.id);
    const owner = currentContentOwnerRef.current;
    const saveContent = currentContentRef.current;
    await api.writeFile(tab.path, saveContent);
    recordRevision(vaultPath, tab.path, saveContent);
    if (drafts.get(tab.id) !== snapshot) return;
    drafts.saved(tab.id, snapshot);
    publishContent(owner, tab.path, saveContent);
    // The API file-written event owns save-triggered indexing.

    setTabs((prev) =>
      prev.map((t) => (t.id === activeTabId ? { ...t, isModified: false } : t)),
    );
    await refreshFileTree();
  };

  const handleContentChangeGlobal = useCallback(
    (path: string, content: NoteContent, markModified = true) => {
      if (activeSelection.current !== selection || !isHostEditableMarkdownPath(path)) return;
      rememberTabContent(path, content);

      // Keep currentContentRef updated synchronously
      const currentActiveTabId = activeTabIdRef.current;
      const isCurrentActiveTabPath =
        Boolean(currentActiveTabId && tabsRef.current.find((t) => t.id === currentActiveTabId)?.path === path);
      if (isCurrentActiveTabPath) {
        currentContentRef.current = content;
        currentContentPathRef.current = path;
        currentContentOwnerRef.current = selection;

        if (!markModified) {
          if (contentUpdateTimeoutRef.current) {
            clearTimeout(contentUpdateTimeoutRef.current);
            contentUpdateTimeoutRef.current = null;
          }
          setCurrentContent(content.toString());
          loadBacklinks(path);
          return;
        }

        // The save buffer is already current. Debounce only the notification.
        // Never write a delayed snapshot back into the active editor refs.
        if (contentUpdateTimeoutRef.current) clearTimeout(contentUpdateTimeoutRef.current);
        const timer = setTimeout(() => {
          if (contentUpdateTimeoutRef.current !== timer) return;
          contentUpdateTimeoutRef.current = null;
          publishContent(selection, path, content);
        }, 250);
        contentUpdateTimeoutRef.current = timer;
      }

      if (!markModified) return;
      markEmbeddingTyping();

      // Local CodeMirror edits have an immutable snapshot. Keep tab layout,
      // pane reconciliation and vault effects out of the typing path.
      if (content instanceof NoteSnapshot) {
        for (const tab of tabsRef.current) {
          if (tab.path === path) drafts.edit(tab.id, content);
        }
        return;
      }

      // Mark tab as modified
      if (tabsRef.current.some(tab => tab.path === path && !tab.isModified)) {
        setTabs(prev => prev.map(tab =>
          tab.path === path && !tab.isModified ? { ...tab, isModified: true } : tab,
        ));
      }

      // LeafPaneEditor saves the latest draft. The file-written event
      // above owns indexing, including saves flushed during tab switches.
    },
    [drafts, loadBacklinks, publishContent, rememberTabContent, selection],
  );

  // Auto-save with debounce
  const handleContentChange = useCallback(
    (content: string) => {
      if (activeSelection.current !== selection) return;
      markEmbeddingTyping();
      currentContentRef.current = content;
      const activeTab = tabs.find((t) => t.id === activeTabId);
      currentContentPathRef.current = activeTab?.path || null;
      currentContentOwnerRef.current = selection;
      setCurrentContent(content);

      if (
        activeTab &&
        isHostEditableMarkdownPath(activeTab.path)
      ) {
        publishContent(selection, activeTab.path, content);
      }

      // Mark tab as modified
      setTabs((prev) => {
        const target = prev.find((t) => t.id === activeTabId);
        if (target && target.isModified) return prev;
        return prev.map((t) =>
          t.id === activeTabId ? { ...t, isModified: true } : t,
        );
      });

      // Auto-save after 2 seconds of no typing
      clearAutoSaveTimer();
      autoSaveTimer.current = setTimeout(async () => {
        autoSaveTimer.current = null;
        const tab = tabs.find((t) => t.id === activeTabId);
        if (tab && isHostEditableMarkdownPath(tab.path)) {
          await api.writeFile(tab.path, content);
          publishContent(selection, tab.path, content);
          // The API file-written event owns save-triggered indexing.

          setTabs((prev) =>
            prev.map((t) =>
              t.id === activeTabId ? { ...t, isModified: false } : t,
            ),
          );
        }
      }, 2000);
    },
    [activeTabId, tabs, clearAutoSaveTimer, publishContent, selection],
  );

  useEffect(() => {
    return () => {
      clearAutoSaveTimer();
    };
  }, [clearAutoSaveTimer]);

  const handleTabReorder = useCallback((draggedId: string, targetId: string, insertBefore: boolean) => {
    // Find target tab's groupId
    const targetTab = tabs.find(t => t.id === targetId);
    const targetGroupId = targetTab ? targetTab.groupId : null;

    setPaneTree((prev) => {
      // First update the groupId of the dragged tab in the tree
      const updateTabGroup = (node: PaneNode): PaneNode => {
        if (node.type === 'leaf') {
          return {
            ...node,
            tabs: node.tabs.map(t => t.id === draggedId ? { ...t, groupId: targetGroupId } : t)
          };
        }
        return {
          ...node,
          children: [
            updateTabGroup(node.children[0]),
            updateTabGroup(node.children[1])
          ] as [PaneNode, PaneNode]
        };
      };
      const updatedTree = updateTabGroup(prev);
      const newTree = moveTabInTree(updatedTree, draggedId, targetId, insertBefore);
      // Synchronize flat tabs state
      const allTabs = collectAllTabs(newTree);
      setTabs((previousTabs) =>
        activeGroupId
          ? mergePaneTabsWithPreservedUngrouped(allTabs, previousTabs, groups)
          : allTabs,
      );
      return newTree;
    });
  }, [activeGroupId, groups, tabs]);

  const handleTabSelect = async (id: string) => {
    const selectedTab = tabs.find((t) => t.id === id);
    const targetGroupId = selectedTab ? selectedTab.groupId : null;
    const isKnownGroupTab = !!targetGroupId && groups.some((group) => group.id === targetGroupId);

    if (!activeGroupId && isKnownGroupTab) {
      await handleRestoreGroup(targetGroupId, undefined, id);
      return;
    }

    if (activeGroupId && targetGroupId !== activeGroupId) {
      // Auto-save the current layout state to the database before exiting the group
      const activeGroup = groups.find((g) => g.id === activeGroupId);
      if (activeGroup) {
        const currentScrolls: Record<string, number> = {};
        const currentCursors: Record<string, number> = {};
        const currentViewModes: Record<string, string> = {};

        const allOpenTabs = collectAllTabs(paneTree);
        for (const t of allOpenTabs) {
          const cached = scrollCursorCacheRef.current[t.path];
          if (cached) {
            if (cached.scroll !== undefined) currentScrolls[t.path] = cached.scroll;
            if (cached.cursor !== undefined) currentCursors[t.path] = cached.cursor;
            if (cached.viewMode !== undefined) currentViewModes[t.path] = cached.viewMode;
          }
        }

        const updatedGroup: LocalGroup = {
          ...activeGroup,
          updated_at: new Date().toISOString(),
          layout_state: {
            paneTree,
            activeTabId,
            focusedLeafId,
            scrollPositions: currentScrolls,
            cursorPositions: currentCursors,
            viewModes: currentViewModes,
          },
        };

        // Save layout to local database
        localDB.putGroup(updatedGroup)
          .then(() => {
            setGroups((prev) =>
              prev.map((g) => (g.id === activeGroupId ? updatedGroup : g))
            );
          })
          .catch((err) => console.error("Auto-save group failed before switching to ungrouped tab:", err));
      }

      if (isKnownGroupTab) {
        await handleRestoreGroup(targetGroupId, undefined, id);
        return;
      }

      setActiveGroupId(null);

      if (selectedTab) {
        const ungroupedTabs = getUngroupedTabsToPreserve(tabs, collectAllTabs(paneTree), groups);
        if (!ungroupedTabs.some(t => t.id === selectedTab.id)) {
          ungroupedTabs.push(selectedTab);
        }

        const newTree: PaneLeaf = {
          type: 'leaf',
          id: generateId(),
          tabs: ungroupedTabs,
          activeTabId: selectedTab.id,
        };

        skipTabSyncRef.current = true;
        setPaneTree(newTree);
        setTabs(ungroupedTabs);
        setActiveTabId(selectedTab.id);
        setFocusedLeafId(newTree.id);

        if (isCanvasFile(selectedTab.path)) {
          setRecentCanvasFiles((prev) => {
            const filtered = prev.filter((p) => p !== selectedTab.path);
            return [selectedTab.path, ...filtered].slice(0, 12);
          });
          setShowThoughtModel(false);
          setShowGraph(false);
          setShowCanvas(false);
          setCanvasFullScreen(false);
          setCanvasFilePath(selectedTab.path);
          setCurrentContent("");
          setBacklinks([]);
        } else if (selectedTab.path !== "__new_tab__" && selectedTab.path !== GRAPH_TAB_PATH && selectedTab.path !== SPACES_TAB_PATH && !selectedTab.path.startsWith('__plugin__.')) {
          setCurrentContent("");
          setBacklinks([]);
        } else {
          setCurrentContent("");
          setBacklinks([]);
        }
      }
      return;
    }

    setActiveTabId(id);
    
    // Sync with pane tree
    const targetLeaf = findLeafWithTab(paneTree, id);
    if (targetLeaf) {
      setFocusedLeafId(targetLeaf.id);
      setPaneTree((prev) => setActiveTabInLeaf(prev, targetLeaf.id, id));
    }
    const tab = selectedTab;
    if (tab) {
      if (isCanvasFile(tab.path)) {
        await openFile(tab.path, "preview");
        return;
      }
      if (tab.path === GRAPH_TAB_PATH) {
        setCurrentContent("");
        setBacklinks([]);
        requestAnimationFrame(() => {
          window.dispatchEvent(new Event("resize"));
        });
        return;
      }
      if (tab.path === SPACES_TAB_PATH) {
        setCurrentContent("");
        setBacklinks([]);
        return;
      }
      if (tab.path.startsWith('__plugin__.')) {
        setCurrentContent("");
        setBacklinks([]);
        return;
      }
      if (tab.path === "__new_tab__") {
        setCurrentContent("");
        setBacklinks([]);
        return;
      }
      setCurrentContent("");
      setBacklinks([]);
    }
  };

  // History is scoped to one vault selection. Split panes that still hold
  // the same file are already reachable through the open-tab list.
  const reopenPath = closedPaths.find(path => !tabs.some(tab => tab.path === path));
  const reopenClosedTab = async () => {
    if (!reopenPath || !ownsSelection(selection) || reopening.current === selection) return;
    reopening.current = selection;
    try {
      const path = resolveRenamedPath(reopenPath);
      const exists = await api.fileExists(path);
      if (!ownsSelection(selection)) return;
      if (!exists) {
        showToast("That file is no longer available.");
      } else if (!tabsRef.current.some(tab => tab.path === path)) {
        // A deletion between the existence check and the read must never
        // turn undo-close into an implicit note creation.
        await openFileRef.current(path, undefined, true);
      }
      if (ownsSelection(selection)) setClosedPaths(prev => prev.filter(path => path !== reopenPath));
    } catch {
      if (ownsSelection(selection)) showToast("Could not reopen this file.", "error");
    } finally {
      if (reopening.current === selection) reopening.current = null;
    }
  };

  const removeTabs = (ids: Set<string>, keepId?: string) => {
    if (!ownsSelection(selection) || !ids.size) return;
    const current = tabsRef.current;
    const remaining = current.filter(tab => !ids.has(tab.id));
    if (current.length === remaining.length) return;
    const paths = current.filter(tab => ids.has(tab.id) && !tab.path.startsWith("__")
      && !remaining.some(other => other.path === tab.path)).map(tab => tab.path);
    if (paths.length) setClosedPaths(prev => [...new Set([...paths.reverse(), ...prev])].slice(0, 20));
    tabsRef.current = remaining;
    setTabs(remaining);
    if (activeTabIdRef.current && ids.has(activeTabIdRef.current)) {
      const next = remaining.find(tab => tab.id === keepId) ?? remaining[remaining.length - 1];
      if (!next) {
        handleOpenNewTab();
        return;
      }
      setActiveTabId(next.id);
      setCurrentContent("");
      setBacklinks([]);
    }
  };

  const closeTabs = (ids: string[], keepId?: string) => {
    // A draft may have appeared since the menu opened. One state change
    // lets the pane reconciler remove the entire batch without stale writes.
    const requested = new Set(ids);
    const clean = tabsRef.current.filter(tab => requested.has(tab.id) && tab.id !== keepId
      && !tab.isModified && !drafts.get(tab.id));
    removeTabs(new Set(clean.map(tab => tab.id)), keepId);
  };

  const closeTab = async (tabId: string) => {
    if (!ownsSelection(selection)) return;
    const tab = tabsRef.current.find((t) => t.id === tabId);
    if (!tab) return;

    // Auto-save before closing
    if (
      (tab.isModified || drafts.get(tab.id)) &&
      tab.id === activeTabIdRef.current &&
      isHostEditableMarkdownPath(tab.path) &&
      currentContentPathRef.current === tab.path
    ) {
      await api.writeFile(tab.path, currentContentRef.current);
    } else if (
      (tab.isModified || drafts.get(tab.id)) &&
      tab.id === activeTabIdRef.current &&
      isHostEditableMarkdownPath(tab.path) &&
      currentContentPathRef.current !== tab.path
    ) {
      console.warn("[Editor] Skipped close-tab write for mismatched content path", {
        targetPath: tab.path,
        contentPath: currentContentPathRef.current,
      });
    }

    removeTabs(new Set([tabId]));
  };

  const selectRelativeTab = useCallback(
    (direction: 1 | -1) => {
      if (tabs.length <= 1) return;
      const currentIndex = tabs.findIndex((t) => t.id === activeTabId);
      if (currentIndex === -1) return;

      const nextIndex =
        direction === 1
          ? (currentIndex + 1) % tabs.length
          : (currentIndex - 1 + tabs.length) % tabs.length;

      const nextTab = tabs[nextIndex];
      if (nextTab) {
        void handleTabSelect(nextTab.id);
      }
    },
    [activeTabId, tabs, handleTabSelect],
  );

  useEffect(() => {
    const onSave = () => {
      void handleSave();
    };

    const onCloseTab = () => {
      if (activeTabId) {
        void closeTab(activeTabId);
      }
    };

    const onNewNote = (event: Event) => {
      const customEvent = event as CustomEvent<{ name?: string }>;
      void handleCreateNamedNote(customEvent.detail?.name);
    };

    const onSplitView = () => {
      setViewMode("split");
    };

    const onOpenGraph = (event?: Event) => {
      const customEvent = event as CustomEvent<{ mode?: GraphMode }> | undefined;
      const mode = customEvent?.detail?.mode || "manual";
      openGraphAsTab(mode);
    };

    const onOpenAIGraph = () => {
      openGraphAsTab("ai");
    };

    const onOpenChat = () => {
      setShowGraph(false);
      setShowCanvas(false);
      setShowThoughtModel(true);
    };

    const onDailyNote = () => {
      if (settings.coreDailyNotes !== false) void handleCreateDailyNote();
    };

    const onFuzzySearch = (_event: Event) => {
      if (settings.coreQuickSwitcher === false) return;
      setShowCommandPalette(false);
      setSearchInitialMode("switcher");
      setQuickSwitcherRequest(request => request + 1);
      setShowBookmarks(false);
      setShowSidebar(true);
      setShowSearch(true);
    };

    const onToggleBacklinks = () => {
      if (settings.coreBacklinks === false) return;
      handleToggleBacklinks();
    };

    const onGlobalSearch = (event?: Event) => {
      const customEvent = event as CustomEvent<{ query?: string; mode?: "search" | "switcher" }>;
      setSearchInitialQuery(customEvent?.detail?.query || "");
      setSearchInitialMode(customEvent?.detail?.mode || "switcher");
      setShowSidebar(true);
      setShowSearch(true);
    };

    const onShowPrompt = (event: Event) => {
      const customEvent = event as CustomEvent<{
        title: string;
        message: string;
        defaultValue?: string;
        onConfirm: (result: string) => void;
      }>;
      const { title, message, defaultValue, onConfirm } = customEvent.detail || {};
      setModal({
        type: "prompt",
        title: title || "Prompt",
        message: message || "",
        defaultValue: defaultValue || "",
        onConfirm: (result) => {
          if (typeof result === "string") {
            onConfirm?.(result);
          }
        },
      });
    };

    const onRefreshFileTreeEvent = () => {
      void refreshFileTree();
    };

    const onCommandPalette = () => {
      if (settings.coreCommandPalette === false) return;
      setShowCommandPalette(true);
    };

    const onNextTab = () => {
      selectRelativeTab(1);
    };

    const onPrevTab = () => {
      selectRelativeTab(-1);
    };

    const historyError = () => showToast("Saved the note, but could not keep a local history version.", "error");
    window.addEventListener("oo:history-error", historyError);
    const onNoteSaved = (event: Event) => {
      const { path, snapshot } = (event as CustomEvent<{ path: string; snapshot?: NoteContent }>).detail ?? {};
      if (!path) return;
      for (const tab of tabsRef.current) {
        if (tab.path === path && snapshot instanceof NoteSnapshot) drafts.saved(tab.id, snapshot);
      }
      if (tabsRef.current.some(tab => tab.path === path && tab.isModified)) {
        setTabs(prev => prev.map(tab => tab.path === path ? { ...tab, isModified: false } : tab));
      }
    };

    const onFileRenamed = (event: Event) => {
      const customEvent = event as CustomEvent<{ oldPath: string; newPath: string; isDirectory?: boolean }>;
      const { oldPath, newPath, isDirectory } = customEvent.detail || {};
      if (!oldPath || !newPath || oldPath === newPath) return;
      updateEmbeddingsAfterRename(oldPath, newPath, Boolean(isDirectory));
      updateOpenPathsAfterRename(oldPath, newPath, Boolean(isDirectory));
      void refreshFileTree();
    };

    const onFileDeleted = (event: Event) => {
      const customEvent = event as CustomEvent<{ path: string; isDirectory?: boolean }>;
      const { path, isDirectory } = customEvent.detail || {};
      if (!path) return;

      // Close tabs
      tabs.forEach((tab) => {
        if (
          isDirectory
            ? (tab.path === path || tab.path.startsWith(path + "/"))
            : tab.path === path
        ) {
          void closeTab(tab.id);
        }
      });

      // Remove embeddings
      const store = loadStore();
      if (isDirectory) {
        cancelNoteJobs(path, true);
        removeEmbeddingsByPrefix(store, path);
      } else if (path.toLowerCase().endsWith(".md")) {
        cancelNoteJobs(path);
        removeEmbedding(store, path);
      }

      // Remove bookmarks
      removeBookmarksForPath(path, Boolean(isDirectory));

      void refreshFileTree();
    };

    window.addEventListener("oo:save", onSave as EventListener);
    window.addEventListener("oo:close-tab", onCloseTab as EventListener);
    window.addEventListener("oo:new-note", onNewNote as EventListener);
    window.addEventListener("oo:split-view", onSplitView as EventListener);
    window.addEventListener("oo:open-graph", onOpenGraph as EventListener);
    window.addEventListener("oo:open-ai-graph", onOpenAIGraph as EventListener);
    window.addEventListener("oo:open-chat", onOpenChat as EventListener);
    window.addEventListener("oo:daily-note", onDailyNote as EventListener);
    window.addEventListener("oo:fuzzy-search", onFuzzySearch as EventListener);
    window.addEventListener("oo:toggle-backlinks", onToggleBacklinks as EventListener);
    window.addEventListener("oo:global-search", onGlobalSearch as EventListener);
    window.addEventListener("oo:show-prompt", onShowPrompt as EventListener);
    window.addEventListener("oo:refresh-file-tree", onRefreshFileTreeEvent as EventListener);
    window.addEventListener("oo:command-palette", onCommandPalette as EventListener);
    window.addEventListener("oo:next-tab", onNextTab as EventListener);
    window.addEventListener("oo:prev-tab", onPrevTab as EventListener);
    window.addEventListener("openonyx:note-saved", onNoteSaved as EventListener);
    window.addEventListener("openonyx:file-renamed", onFileRenamed as EventListener);
    window.addEventListener("openonyx:file-deleted", onFileDeleted as EventListener);

    return () => {
      window.removeEventListener("oo:save", onSave as EventListener);
      window.removeEventListener("oo:close-tab", onCloseTab as EventListener);
      window.removeEventListener("oo:new-note", onNewNote as EventListener);
      window.removeEventListener("oo:split-view", onSplitView as EventListener);
      window.removeEventListener("oo:open-graph", onOpenGraph as EventListener);
      window.removeEventListener("oo:open-ai-graph", onOpenAIGraph as EventListener);
      window.removeEventListener("oo:open-chat", onOpenChat as EventListener);
      window.removeEventListener("oo:daily-note", onDailyNote as EventListener);
      window.removeEventListener("oo:fuzzy-search", onFuzzySearch as EventListener);
      window.removeEventListener("oo:toggle-backlinks", onToggleBacklinks as EventListener);
      window.removeEventListener("oo:global-search", onGlobalSearch as EventListener);
      window.removeEventListener("oo:show-prompt", onShowPrompt as EventListener);
      window.removeEventListener("oo:refresh-file-tree", onRefreshFileTreeEvent as EventListener);
      window.removeEventListener("oo:command-palette", onCommandPalette as EventListener);
      window.removeEventListener("oo:next-tab", onNextTab as EventListener);
      window.removeEventListener("oo:prev-tab", onPrevTab as EventListener);
      window.removeEventListener("oo:history-error", historyError);
      window.removeEventListener("openonyx:note-saved", onNoteSaved as EventListener);
      window.removeEventListener("openonyx:file-renamed", onFileRenamed as EventListener);
      window.removeEventListener("openonyx:file-deleted", onFileDeleted as EventListener);
    };
  }, [
    activeTabId,
    closeTab,
    drafts,
    handleCreateNamedNote,
    handleSave,
    openGraphAsTab,
    selectRelativeTab,
    refreshFileTree,
    updateEmbeddingsAfterRename,
    updateOpenPathsAfterRename,
    tabs,
    settings.coreBacklinks,
    settings.coreCommandPalette,
    handleCreateDailyNote,
    settings.coreDailyNotes,
    settings.coreQuickSwitcher,
  ]);

  // ── Link Navigation ─────────────────────────────────
  const handleLinkClick = async (linkName: string, heading?: string) => {
    const rawLink = decodeURIComponent(linkName).replace(/\\/g, "/").replace(/^\/+/, "");
    const normalizedLink = rawLink.replace(/\.(md|canvas)$/i, "").toLowerCase();
    const linkBaseName = normalizedLink.split("/").pop() || normalizedLink;

    // Get current note's directory path for relative resolution
    const activePath = activeTab?.path || "";
    const activeDir = activePath.includes("/")
      ? activePath.slice(0, activePath.lastIndexOf("/")).toLowerCase()
      : "";

    // Collect all files from fileTree
    const allFiles: { path: string; notePath: string; noteName: string; dirPath: string }[] = [];
    const collectFiles = (entries: FileEntry[]) => {
      for (const entry of entries) {
        if (!entry.isDirectory) {
          const notePath = entry.path.replace(/\.(md|canvas)$/i, "").toLowerCase();
          const noteName = (entry.path.replace(/\.(md|canvas)$/i, "").split("/").pop() || entry.path).toLowerCase();
          const dirPath = entry.path.includes("/")
            ? entry.path.slice(0, entry.path.lastIndexOf("/")).toLowerCase()
            : "";
          allFiles.push({ path: entry.path, notePath, noteName, dirPath });
        }
        if (entry.children) {
          collectFiles(entry.children);
        }
      }
    };
    collectFiles(fileTree);

    // Resolution strategy:
    // 1. Exact full path match (e.g., "FolderB/Test" === "folderb/test")
    let target = allFiles.find((f) => f.notePath === normalizedLink);

    // 2. Suffix path match (e.g., "sub/folderb/test" ends with "/folderb/test")
    if (!target && normalizedLink.includes("/")) {
      target = allFiles.find(
        (f) => f.notePath.endsWith("/" + normalizedLink) || normalizedLink.endsWith("/" + f.notePath),
      );
    }

    // 3. Same directory match (if link is "Test", prefer "Test" in active file's folder)
    if (!target && activeDir) {
      target = allFiles.find(
        (f) => f.dirPath === activeDir && (f.noteName === linkBaseName || f.notePath.endsWith("/" + linkBaseName)),
      );
    }

    // 4. Exact note name match anywhere in the vault
    if (!target) {
      target = allFiles.find((f) => f.noteName === linkBaseName);
    }

    const filePath = target?.path;
    if (filePath) {
      if (vaultPath && /\.pdf$/i.test(filePath) && heading) {
        const { pageFromLink, requestPage } = await import("./components/documents/pdfStudyState");
        if (!ownsSelection(selection)) return;
        const page = pageFromLink(heading);
        if (page) requestPage(vaultPath, filePath, page);
        await openFile(filePath, "preview");
        return;
      }
      await openFile(filePath, "preview");
      // Scroll to heading if specified
      if (heading) {
        setTimeout(() => {
          const allHeadings = document.querySelectorAll(
            ".markdown-preview h1, .markdown-preview h2, .markdown-preview h3, .markdown-preview h4, .markdown-preview h5, .markdown-preview h6",
          );
          for (const h of allHeadings) {
            if (h.textContent?.toLowerCase().includes(heading.toLowerCase())) {
              h.scrollIntoView({ behavior: "smooth", block: "start" });
              break;
            }
          }
        }, 100);
      }
    } else {
      // Auto-create note if it doesn't exist
      const newPath = rawLink.toLowerCase().endsWith(".md") || rawLink.toLowerCase().endsWith(".canvas")
        ? rawLink
        : `${rawLink}.md`;
      const targetPath = newPath.includes("/")
        ? newPath
        : (activeDir ? `${activeDir}/${newPath}` : newPath);
      const content = `# ${rawLink.split("/").pop()?.replace(/\.(md|canvas)$/i, "") || rawLink}\n\n`;
      await api.createFile(targetPath, content);
      // Sync newly auto-created note to cloud
      if (collaborationEngine.activeSpaceId) {
        await collaborationEngine.persistNoteEdit(targetPath, content);
        syncEngine.triggerPush();
      }
      await refreshFileTree();
      await openFile(targetPath, "preview");
    }
  };

  // ── File Management ─────────────────────────────────
  // Get list of all note names for autocomplete
  const allNoteNames = useMemo(() => {
    const getNotes = (
      entries: FileEntry[],
    ): { name: string; path: string }[] => {
      const notes: { name: string; path: string }[] = [];
      for (const entry of entries) {
        if (!entry.isDirectory && (entry.extension === ".md" || entry.extension === ".canvas")) {
          // Extract name without extension
          const name =
            entry.path.replace(/\.(md|canvas)$/i, "").split("/").pop() || entry.path;
          notes.push({ name, path: entry.path });
        }
        if (entry.children) {
          notes.push(...getNotes(entry.children));
        }
      }
      return notes;
    };
    return getNotes(fileTree);
  }, [fileTree]);

  // Keep the restored note visible while waiting for the first owned tree.
  const knownNoteCount = vaultPath && tree === null ? null : allNoteNames.length;
  useEffect(() => {
    if (knownNoteCount === null) return;
    setFtuxState((prev) => {
      if (prev.notesCount === knownNoteCount) return prev;
      return { ...prev, notesCount: knownNoteCount };
    });
  }, [knownNoteCount]);

  const { handleRenameFile, handleMoveFile } = useRenameNote({
    fileTree,
    settings,
    allNoteNames,
    ooAppRef,
    clearAutoSaveTimer,
    updateEmbeddingsAfterRename,
    updateOpenPathsAfterRename,
    remapBookmarkPaths,
    refreshFileTree,
    setModal,
  });

  const [moveRequest, setMoveRequest] = useState<{ path: string; owner: VaultSelection } | null>(null);
  const handleNoteMenuMove = useCallback((path: string) => {
    if (ownsSelection(selection) && path && !path.startsWith("__")) setMoveRequest({ path, owner: selection });
  }, [ownsSelection, selection]);

  const revealNoteInLibrary = useCallback((path: string) => {
    if (!path || path.startsWith("__")) return;
    const slash = path.lastIndexOf("/");
    const folder = slash < 0 ? "" : path.slice(0, slash);
    setShowSidebar(true);
    setShowSearch(false);
    setShowBookmarks(false);
    ooAppRef.current?.workspace?.revealDefaultView?.("left");
    setFolderRevealRequest(previous => ({ selection, path: folder, filePath: path, nonce: (previous?.nonce ?? 0) + 1 }));
  }, [selection]);

  const {
    handleDeleteFile,
    getAbsoluteVaultPath,
    handleNoteMenuToggleBacklinks,
    handleSplitNotePane,
    handleNoteMenuRename,
    handleCopyNoteRelativePath,
    handleCopyNoteAbsolutePath,
    handleOpenNoteInDefaultApp,
    handleShowNoteInSystemExplorer,
    handleRevealNoteInNavigation,
    handleCreateFolder,
    openDailyDate,
    handleTemplateInsert,
    handleImagePaste,
    getNoteContent,
  } = useFileOperations({
    vaultPath,
    drafts,
    settings,
    tabs,
    setTabs,
    activeTabId,
    setActiveTabId,
    paneTree,
    setPaneTree,
    focusedLeafId,
    setFocusedLeafId,
    activeGroupId,
    groups,
    closeTab,
    refreshFileTree,
    setModal,
    showToast,
    promptForInput,
    clearAutoSaveTimer,
    updateEmbeddingsAfterRename,
    updateOpenPathsAfterRename,
    remapBookmarkPaths,
    removeBookmarksForPath,
    openFile,
    skipTabSyncRef,
    handleRenameFile,
    allNoteNames,
    noteContentCache,
    setNoteContentCache,
    onRevealNoteInNavigation: revealNoteInLibrary,
  });

  // Breadcrumbs and note previews can open known notes next to the current
  // leaf without replacing it or changing the source tab's reading mode.
  useEffect(() => {
    const openBeside = (event: Event) => {
      const { path, heading, passage } = (event as CustomEvent<{ path?: string; heading?: string; passage?: SearchTarget }>).detail ?? {};
      if (!path || !focusedLeafId || activeSelection.current !== selection ||
          !isHostEditableMarkdownPath(path) || !allNoteNames.some(note => note.path === path)) return;
      const existing = tabs.find(tab => tab.path === path);
      const opened = handleSplitNotePane(focusedLeafId, {
        id: existing?.id ?? generateId(), path, name: getNoteName(path),
        isModified: false, groupId: activeGroupId ?? undefined,
      }, "right");
      if (opened && passage) requestSearchPassage(opened, path, passage);
      else if (opened && typeof heading === "string") requestAdjacentHeading(opened, heading, (event as CustomEvent).detail.occurrence);
    };
    document.addEventListener("studio:open-beside", openBeside);
    return () => document.removeEventListener("studio:open-beside", openBeside);
  }, [activeGroupId, allNoteNames, focusedLeafId, handleSplitNotePane, selection, tabs]);

  const handleRevealFolderInNavigation = useCallback((path: string) => {
    setShowSidebar(true);
    setShowSearch(false);
    setShowBookmarks(false);
    ooAppRef.current?.workspace?.revealDefaultView?.("left");
    setFolderRevealRequest((previous) => ({
      selection,
      path,
      nonce: (previous?.nonce ?? 0) + 1,
    }));
  }, [selection]);
  const handleRevealFolderHandled = useCallback(() => {
    setFolderRevealRequest(null);
  }, []);

  const importInProgressRef = useRef(false);
  const openFilesFromComputer = useCallback(async (targetDir = "") => {
    if (!vaultPath || importInProgressRef.current) return;
    importInProgressRef.current = true;
    try {
      const selected = await pickDocumentFiles();
      if (!selected.length) return;
      const imported: string[] = [];
      let usedLegacyBridge = false;
      for (const file of selected) {
        const result = await importDocumentFile(file, targetDir, api);
        imported.push(result.path);
        usedLegacyBridge ||= result.usedLegacyBridge;
      }
      if (usedLegacyBridge) await api.rebuildIndex();
      await refreshFileTree();
      if (imported[0]) await openFile(imported[0]);
      showToast(`${imported.length} file${imported.length === 1 ? "" : "s"} opened`, "success");
    } catch (error) {
      console.error("File import failed:", error);
      await refreshFileTree();
      showToast(error instanceof Error ? error.message : "Could not import files", "error");
    } finally {
      importInProgressRef.current = false;
    }
  }, [vaultPath, refreshFileTree, showToast, openFile]);

  useEffect(() => {
    const onOpenFiles = () => { void openFilesFromComputer(); };
    window.addEventListener("oo:import-files", onOpenFiles);
    return () => window.removeEventListener("oo:import-files", onOpenFiles);
  }, [openFilesFromComputer]);

  useEffect(() => {
    if (!vaultPath) return;
    const onDragOver = (event: DragEvent) => {
      if (event.dataTransfer?.types.includes("Files")) {
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
      }
    };
    const onDrop = (event: DragEvent) => {
      const files = Array.from(event.dataTransfer?.files || []);
      if (!files.length) return;
      const supported = files.filter(file => /\.(md|canvas|pdf)$/i.test(file.name));
      if (!supported.length) return;
      event.preventDefault();
      event.stopPropagation();
      if (importInProgressRef.current) return;
      importInProgressRef.current = true;
      void (async () => {
        try {
          const imported: string[] = [];
          let usedLegacyBridge = false;
          for (const file of supported) {
            const result = await importDocumentFile(file, "", api);
            imported.push(result.path);
            usedLegacyBridge ||= result.usedLegacyBridge;
          }
          if (usedLegacyBridge) await api.rebuildIndex();
          await refreshFileTree();
          if (imported[0]) await openFile(imported[0]);
          showToast(`${imported.length} file${imported.length === 1 ? "" : "s"} imported`, "success");
          if (supported.length !== files.length) showToast("Unsupported files were skipped", "info");
        } catch (error) {
          console.error("Dropped file import failed:", error);
          await refreshFileTree();
          showToast(error instanceof Error ? error.message : "Could not import dropped files", "error");
        } finally {
          importInProgressRef.current = false;
        }
      })();
    };
    document.addEventListener("dragover", onDragOver, true);
    document.addEventListener("drop", onDrop, true);
    return () => {
      document.removeEventListener("dragover", onDragOver, true);
      document.removeEventListener("drop", onDrop, true);
    };
  }, [vaultPath, refreshFileTree, showToast, openFile]);

  // ── Commands (for Command Palette) ──────────────────
  const toggleTags = useCallback(() => {
    setShowRightSidebar(!showRightSidebar || rightSidebarTab !== "tags");
    setRightSidebarTab("tags");
  }, [showRightSidebar, rightSidebarTab]);
  const toggleProperties = useCallback(() => {
    setShowRightSidebar(!showRightSidebar || rightSidebarTab !== "properties");
    setRightSidebarTab("properties");
  }, [showRightSidebar, rightSidebarTab]);

  const openQuickCapture = useCallback(() => setShowQuickCapture(true), []);
  const commands = useAppCommands({
    openQuickCapture,
    toggleFocusMode: canFocus ? toggleFocusMode : undefined,
    handleNewNote,
    handleOpenVault,
    handleSave,
    openGraphAsTab,
    setShowSidebar,
    setSearchInitialMode,
    setShowSearch,
    settings,
    handleToggleBacklinks,
    handleToggleOutline,
    toggleTags,
    handleToggleOutgoingLinks,
    toggleProperties,
    handleCreateDailyNote,
    setShowTemplateModal,
    setShowThoughtModel,
    setSettings,
    setSettingsSection,
    setShowSettings,
    setViewMode,
    handleToggleCanvas,
    handleDuplicateCanvas,
    handleSaveCanvasAs,
    recentCanvasFiles,
    openFile,
    setShowUnlinkedMentions,
  });

  // Get active tab info
  const focusedLeaf = useMemo(() => {
    return findLeafById(paneTree, focusedLeafId);
  }, [paneTree, focusedLeafId]);

  const activeTab = useMemo(() => {
    if (focusedLeaf) {
      const leafTab = focusedLeaf.tabs.find((t: Tab) => t.id === focusedLeaf.activeTabId);
      if (leafTab) return leafTab;
    }
    return tabs.find((t: Tab) => t.id === activeTabId);
  }, [focusedLeaf, tabs, activeTabId]);
  useEffect(() => {
    if (!bookmarkJump?.heading || activeTab?.path !== bookmarkJump.path) return;
    requestAdjacentHeading(activeTab.id, bookmarkJump.heading, bookmarkJump.occurrence);
    setBookmarkJump(null);
  }, [activeTab, bookmarkJump]);

  const readBookmark = useCallback(async (path: string) => {
    const file = bookmarkFile(fileTree, path);
    if (!file || file.isDirectory || !isHostEditableMarkdownPath(path) || !ownsSelection(selection)) {
      throw new Error("Bookmark unavailable");
    }
    const tab = tabsRef.current.find(tab => tab.path === path && drafts.get(tab.id));
    const text = (tab && drafts.get(tab.id)?.toString()) ?? await api.readFile(path);
    if (!ownsSelection(selection)) throw new Error("Vault changed");
    return text;
  }, [selection, fileTree, drafts, ownsSelection]);

  const openBookmark = async (entry: BookmarkEntry, beside: boolean) => {
    if (!ownsSelection(selection)) return;
    if (entry.kind === "search" && entry.query) {
      setSearchInitialQuery(entry.query);
      setSearchInitialMode(entry.searchMode === "switcher" ? "switcher" : "search");
      setQuickSwitcherRequest(value => value + 1);
      setShowBookmarks(false);
      setShowSearch(true);
      return;
    }
    const file = bookmarkFile(fileTree, entry.path);
    if (!file || file.isDirectory !== (entry.kind === "folder")) {
      showToast("This bookmark is no longer available.");
      return;
    }
    if (file.isDirectory) return handleRevealFolderInNavigation(entry.path);
    try {
      if (!await api.fileExists(entry.path)) throw new Error("Missing note");
      if (!ownsSelection(selection)) return;
      if (beside && isHostEditableMarkdownPath(entry.path)) {
        document.dispatchEvent(new CustomEvent("studio:open-beside", { detail: entry }));
      } else {
        await openFile(entry.path, undefined, true);
        if (ownsSelection(selection)) setBookmarkJump(entry.heading ? entry : null);
      }
    } catch {
      if (ownsSelection(selection)) showToast("Could not open this bookmark.", "error");
    }
  };

  const [globalFileMenuPosition, setGlobalFileMenuPosition] = useState<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const handleOpenFileMenu = (event: Event) => {
      const detail = (event as CustomEvent<{ x?: number; y?: number }>).detail;
      if (!activeTab?.path || activeTab.path === "__new_tab__" || activeTab.path.startsWith("__")) return;
      setGlobalFileMenuPosition(clampGlobalFileMenuPosition(detail?.x ?? window.innerWidth - 16, detail?.y ?? 48));
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setGlobalFileMenuPosition(null);
    };
    document.addEventListener("editor:open-file-menu", handleOpenFileMenu);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("editor:open-file-menu", handleOpenFileMenu);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [activeTab?.path]);

  const handleActiveTabExportPdf = useCallback(async () => {
    if (!activeTab || !isHostEditableMarkdownPath(activeTab.path)) return;
    try {
      const markdown = currentContentPathRef.current === activeTab.path
        ? currentContentRef.current : await api.readFile(activeTab.path);
      if (ownsSelection(selection) && activeTabIdRef.current === activeTab.id) {
        setExportRequest({ notePath: activeTab.path, title: activeTab.name, markdown });
      }
    } catch { showToast("Could not open this note for export.", "error"); }
  }, [activeTab, showToast, selection, ownsSelection]);

  const runGlobalFileMenuAction = useCallback((action?: () => void) => {
    setGlobalFileMenuPosition(null);
    action?.();
  }, []);

  const renderGlobalFileMenuItem = (
    label: string,
    Icon: typeof FileText,
    action?: () => void,
    options: { danger?: boolean; disabled?: boolean; checked?: boolean; trailing?: React.ReactNode } = {},
  ) => (
    <button
      key={label}
      type="button"
      className={`group/menu-item flex min-h-[28px] w-full items-center gap-2 border-0 bg-transparent px-3 py-0.5 text-left text-[13px] font-[inherit] leading-5 text-[var(--text-secondary)] outline-none transition-colors duration-100 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] ${options.danger ? "text-[var(--danger)] hover:text-[var(--danger)]" : ""} ${options.disabled ? "cursor-default opacity-45 hover:bg-transparent hover:text-[var(--text-secondary)]" : "cursor-pointer"}`}
      onClick={() => !options.disabled && runGlobalFileMenuAction(action)}
      disabled={options.disabled}
    >
      <span className="flex h-4 w-4 shrink-0 items-center justify-center text-[var(--text-muted)]">
        <Icon size={15} strokeWidth={1.6} />
      </span>
      <span className="min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap">{label}</span>
      {options.trailing ?? (options.checked ? <span className="ml-auto">✓</span> : null)}
    </button>
  );

  // ── Collaboration State ────────────────────────────────
  const [collaborators, setCollaborators] = useState<any[]>([]);
  const [invitesSent, setInvitesSent] = useState<any[]>([]);
  const [invitesReceived, setInvitesReceived] = useState<any[]>([]);

  const [currentUser, setCurrentUser] = useState(authManager.getUser());
  const [authLoading, setAuthLoading] = useState(authManager.getState().isLoading);

  useEffect(() => {
    const unsub = authManager.subscribe((state) => {
      setCurrentUser(state.user);
      setAuthLoading(state.isLoading);
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (authLoading) return;
    if (!vaultPath) return;
    if (!isSupabaseConfigured) {
      collaborationEngine.clearActiveSpace();
      syncEngine.setActiveVault(null);
      setCollaborators([]);
      setActiveUsers([]);
      setInvitesSent([]);
      setInvitesReceived([]);
      return;
    }

    const currentUserId = currentUser?.id || null;
    const prevSub = collabSubRef.current;
    const didContextChange = prevSub.vaultPath !== vaultPath || prevSub.userId !== currentUserId;

    if (didContextChange) {
      // Context changed (e.g. vault switch or login/logout). Fully clear old space.
      collaborationEngine.clearActiveSpace();
      setCollaborators([]);
      setActiveUsers([]);
      setInvitesSent([]);

      collabSubRef.current = {
        vaultPath,
        userId: currentUserId,
        spaceId: null,
      };
    }

    // Connect sync engine to vault
    syncEngine.setActiveVault(vaultPath);

    // One-time initialization: find the space, subscribe to realtime.
    // This runs once per context change (vault switch or login).
    const initCollab = async () => {
      try {
        const space = await collaborationEngine.getSpaceForVault(vaultPath);
        if (space) {
          collabSubRef.current.spaceId = space.id;

          const collabs = await collaborationEngine.getCollaborators(space.id);
          setCollaborators(collabs);

          const sent = await collaborationEngine.getSentInvites(space.id);
          setInvitesSent(sent);

          // Subscribe to realtime changes + presence (called ONCE, not in polling)
          await collaborationEngine.subscribeToSpace(space.id);
        } else {
          setCollaborators([]);
          setActiveUsers([]);
          setInvitesSent([]);
        }
      } catch (err) {
        console.error('[App] Failed to init collab state:', err);
      }

      try {
        const incoming = await collaborationEngine.getIncomingInvites();
        setInvitesReceived(incoming);
      } catch { /* ignore */ }
    };

    // Lightweight polling: only refreshes collaborator lists and invites.
    // Does NOT call subscribeToSpace (that would tear down and recreate the channel).
    const refreshCollabData = async () => {
      const spaceId = collabSubRef.current.spaceId;
      if (!spaceId) return;

      try {
        const collabs = await collaborationEngine.getCollaborators(spaceId);
        setCollaborators(collabs);

        const sent = await collaborationEngine.getSentInvites(spaceId);
        setInvitesSent(sent);
      } catch { /* ignore */ }

      try {
        const incoming = await collaborationEngine.getIncomingInvites();
        setInvitesReceived(incoming);
      } catch { /* ignore */ }
    };

    // Listen for realtime presence updates from CollaborationEngine
    const unsubActiveUsers = collaborationEngine.onActiveUsersChange((users) => {
      setActiveUsers(users);
    });

    initCollab();
    const interval = setInterval(refreshCollabData, 15000);

    return () => {
      clearInterval(interval);
      unsubActiveUsers();
      // We DO NOT unsubscribe here to avoid tearing down the channel on every render.
      // Unsubscription is handled on context change (above) or actual component unmount (below).
    };
  }, [vaultPath, currentUser, authLoading]);

  // Unmount-only cleanup for collaboration and syncEngine
  useEffect(() => {
    return () => {
      collaborationEngine.clearActiveSpace();
      syncEngine.setActiveVault(null);
    };
  }, []);

  // Listen to collaboration bootstrapping status globally
  useEffect(() => {
    const unsub = collaborationEngine.onStatusChange((status) => {
      setCollabStatus(status);
      if (status.state === 'bootstrapping') {
        setShowSettings(false); // Close Settings modal instantly so the user can see the progress!
      }
      if (status.state === 'syncing' || status.state === 'ready') {
        if (vaultPath) {
          syncEngine.setActiveVault(vaultPath);
        }
        void refreshTreeFor(selection).then(entries => {
          if (entries && activeSelection.current === selection) void runVaultInit(entries);
        });
      }
    });
    return unsub;
  }, [selection, refreshTreeFor]);

  // Listen to sync engine status for the status bar indicator
  useEffect(() => {
    const unsub = syncEngine.onStatusChange((status) => {
      setSyncStatus(status);
      if (status.state === 'idle' && (status.pulled ?? 0) > 0) {
        void refreshFileTree();
      }
      // Auto-clear the "N synced" idle indicator after 5 seconds
      if (status.state === 'idle' && (status.pushed || status.pulled)) {
        const timer = setTimeout(() => {
          setSyncStatus((prev) => {
            if (prev && prev.state === 'idle') {
              return { state: 'idle', lastSync: prev.lastSync };
            }
            return prev;
          });
        }, 5000);
        return () => clearTimeout(timer);
      }
    });
    return unsub;
  }, [refreshFileTree]);

  // Update presence when active note changes
  useEffect(() => {
    collaborationEngine.updatePresenceNote(activeTab?.path || null);
  }, [activeTab?.path]);

  // Combine collaborators for the SettingsPage display
  const displayCollaborators = React.useMemo(() => {
    return [...collaborators].sort((a, b) => {
      if (a.role === 'owner') return -1;
      if (b.role === 'owner') return 1;
      return 0;
    });
  }, [collaborators]);

  const handleInviteUser = async (email: string) => {
    const space = await collaborationEngine.getSpaceForVault(vaultPath || '');
    if (!space) return;
    try {
      await collaborationEngine.sendInvite(space.id, email);
      const sent = await collaborationEngine.getSentInvites(space.id);
      setInvitesSent(sent);
    } catch (err: any) {
      console.error('[App] Failed to send invite:', err);
    }
  };

  const handleRemoveCollaborator = async (id: string) => {
    setCollaborators((prev: any[]) => prev.filter((c: any) => c.id !== id));
  };

  const handleAcceptInvite = async (id: string) => {
    try {
      await collaborationEngine.acceptInvite(id);
      setInvitesReceived((prev: any[]) => prev.filter((i: any) => i.id !== id));
    } catch (err: any) {
      console.error('[App] Failed to accept invite:', err);
    }
  };

  const handleRejectInvite = async (id: string) => {
    try {
      await collaborationEngine.rejectInvite(id);
      setInvitesReceived((prev: any[]) => prev.filter((i: any) => i.id !== id));
    } catch (err: any) {
      console.error('[App] Failed to reject invite:', err);
    }
  };

  const activeTabIsCanvas = !!activeTab && isCanvasFile(activeTab.path);
  const activeTabIsGraph = !!activeTab && activeTab.path === GRAPH_TAB_PATH;
  const activeTabIsSpaces = !!activeTab && activeTab.path === SPACES_TAB_PATH;
  const activeTabIsPlugin = !!activeTab && activeTab.path.startsWith('__plugin__.');

  const handleCloseSidebar = useCallback(() => setShowSidebar(false), []);
  const handleCloseRightSidebar = useCallback(() => setShowRightSidebar(false), []);
  const handleToggleSidebarStar = useCallback((path: string) => {
    setStarredNotes((prev) =>
      prev.includes(path) ? prev.filter((p) => p !== path) : [...prev, path],
    );
  }, []);
  const handleSidebarManageVaults = useCallback(() => {
    void handleShowVaultManager();
  }, [handleShowVaultManager]);
  const handleOpenGeneralSettings = useCallback(() => {
    setSettingsSection("home");
    setShowSettings(true);
  }, []);
  const handleDetachPluginView = useCallback((viewType: string) => {
    const app = ooAppRef.current;
    if (app) app.workspace.detachLeavesOfType(viewType);
  }, []);
  const handleExternalDragUnavailableToast = useCallback(() => {
    showToast("Restart OpenOnyx to enable dragging files to your file manager", "info");
  }, [showToast]);
  const handleSelectLeftPluginView = useCallback((viewType: string) => {
    const view = leftPluginViews.find((v) => v.viewType === viewType);
    if (view?.leaf) {
      void ooAppRef.current?.workspace?.revealLeaf?.(view.leaf);
      setShowSidebar(true);
      setShowSearch(false);
      setShowBookmarks(false);
    }
  }, [leftPluginViews]);
  const ribbonActiveToolIds = useMemo(
    () => [
      ...(showSidebar ? [showSearch ? "search" : showBookmarks ? "bookmarks" : "library"] : []),
      ...(showRightSidebar ? ["note-tools", rightSidebarTab] : []),
      ...(focusMode ? ["focus"] : []),
      ...(activeTabIsGraph ? ["graph"] : []),
      ...(activeTabIsCanvas ? ["canvas"] : []),
    ],
    [showSidebar, showSearch, showBookmarks, showRightSidebar, rightSidebarTab, activeTabIsGraph, activeTabIsCanvas, focusMode],
  );
  const ribbonExtraTools = useMemo(
    () => [
      { id: "note-tools", label: "Note tools", icon: "panel-right", category: "Workspace",
        run: () => setShowRightSidebar(value => !value) },
      ...[
        { id: "outline", label: "Outline", icon: "list" },
        { id: "backlinks", label: "Backlinks", icon: "links-coming-in" },
        { id: "outgoing", label: "Outgoing links", icon: "links-going-out" },
      ].map((tool) => ({
        ...tool,
        category: "Workspace",
        run: () => {
          setRightSidebarTab(tool.id);
          setShowRightSidebar(true);
        },
      })),
      {
        id: "quick-capture",
        label: "Quick capture",
        icon: "pencil",
        category: "Workspace",
        run: openQuickCapture,
      },
      {
        id: "focus",
        label: focusMode ? "Exit focus mode" : "Focus mode",
        icon: "focus",
        category: "Workspace",
        run: toggleFocusMode,
      },
      {
        id: "formatting",
        label: "Formatting toolbar",
        icon: "type",
        category: "Workspace",
        run: () => document.dispatchEvent(new CustomEvent("studio:toggle-formatting")),
      },
      {
        id: "commands",
        label: "Command search",
        icon: "terminal",
        category: "Workspace",
        run: () => setShowCommandPalette(true),
      },
      ...rightPluginViews.map((view) => ({
        id: `view:${view.viewType}`,
        label: view.displayText,
        icon: view.icon,
        category: "Plugins",
        run: () => {
          setRightSidebarTab(view.viewType);
          setShowRightSidebar(true);
        },
      })),
      ...pluginCommands.map((command) => ({
        id: `command:${command.id}`,
        label: command.name,
        icon: command.icon || "terminal",
        category: "Commands",
        disabled: !canRunPluginTool(command, ooAppRef.current?.workspace.activeEditor),
        run: () => runPluginTool(command, ooAppRef.current?.workspace.activeEditor),
      })),
    ],
    [rightPluginViews, pluginCommands, focusMode, toggleFocusMode, openQuickCapture],
  );

  // Sync active file path to plugin API
  (window as any).__oo_active_file = activeTab?.path || null;
  useEffect(() => {
    const app = ooAppRef.current;
    if (!app) return;
    const path = activeTab?.path;
    const isFile = Boolean(
      path
      && path !== '__new_tab__'
      && path !== GRAPH_TAB_PATH
      && path !== SPACES_TAB_PATH
      && folderFromTab(path) === null
      && !path.startsWith('__plugin__.'),
    );
    const file = isFile ? app.vault.getFileByPath(path!) : null;
    const view = app.workspace.activeLeaf?.view;

    if (view?.getViewType?.() === 'markdown') {
      setWritableViewProperty(view, 'file', file);
      (view as any).data = file ? currentContentRef.current : '';
    }
    if (app.workspace.activeEditor) {
      setWritableViewProperty(app.workspace.activeEditor, 'file', file);
      setWritableViewProperty(app.workspace.activeEditor, 'view', view);
    }
    (app.workspace as any).lastActiveFile = file;
    app.workspace.trigger('file-open', file);
  }, [activeTab?.path]);

  const isFTUXZeroState = Boolean(vaultPath) && ftuxState.notesCount === 0;

  const hasAuxPane = showGraph || showCanvas;
  const centerNote = paneTree.type === "leaf" && !hasAuxPane &&
    (activeTab?.path === "__new_tab__" || settings.readableLineLength !== false);
  useLayoutEffect(() => {
    if (!centerNote || !editorColumnRef.current) return;
    return observeWritingColumn(editorColumnRef.current, [leftSidebarShellRef.current, rightSidebarShellRef.current]);
  }, [centerNote, vaultPath, isFTUXZeroState, settings.zoomLevel, libraryPinned, toolsPinned, showSidebar, showRightSidebar]);
  const shouldShowEditorPane =
    (!showGraph || !graphFullScreen) &&
    (!showCanvas || !canvasFullScreen) &&
    (activeTab || !hasAuxPane);
  const shouldShowPaneResizer =
    shouldShowEditorPane && !graphFullScreen && !canvasFullScreen && hasAuxPane;

  const showVaultEntryTransitionScene =
    vaultEntryTransitionPhase !== "idle" &&
    (!vaultPath || isFTUXZeroState);

  const renderFTUXZeroState = () => (
    <div className={`ftux-zero-state ${hasFirstThoughtKeystroke ? "is-activated" : ""}`}>
      <form
        className={`ftux-first-thought-form ${hasFirstThoughtKeystroke ? "has-content" : ""}`}
        onSubmit={(event) => {
          event.preventDefault();
          void handleCreateFirstThought();
        }}
      >
        <div className="ftux-orientation-line">Start with a thought</div>

        <div
          className={`ftux-first-thought-shell ${isFirstThoughtFocused ? "is-focused" : ""} ${hasFirstThoughtKeystroke ? "is-typed" : ""}`}
        >
          <div
            className={`ftux-dynamic-prompt ${showFirstThoughtPromptEntry ? "is-visible" : ""} ${firstThoughtPromptCrossfading ? "is-crossfading" : ""} ${hasFirstThoughtKeystroke ? "is-hidden is-instant-hidden" : ""}`}
            style={{
              "--ftux-prompt-fade-ms": `${firstThoughtPromptFadeMs}ms`,
              "--ftux-prompt-overlap-delay-ms": `${firstThoughtPromptOverlapDelayMs}ms`,
            } as React.CSSProperties}
          >
            <span className="ftux-dynamic-prompt-text is-current">
              {FIRST_THOUGHT_PROMPTS[firstThoughtPromptIndex]}
            </span>
            {firstThoughtPromptNextIndex !== null && (
              <span className="ftux-dynamic-prompt-text is-next">
                {FIRST_THOUGHT_PROMPTS[firstThoughtPromptNextIndex]}
              </span>
            )}
          </div>

          <textarea
            ref={firstThoughtInputRef}
            className="ftux-first-thought-input"
            value={firstThoughtDraft}
            rows={3}
            onChange={(event) => {
              const next = event.target.value;
              setFirstThoughtDraft(next);
              if (showFirstThoughtExpansionHint) {
                setShowFirstThoughtExpansionHint(false);
              }
              if (!hasFirstThoughtKeystroke && next.length > 0) {
                if (firstThoughtPromptIntervalRef.current) {
                  clearTimeout(firstThoughtPromptIntervalRef.current);
                  firstThoughtPromptIntervalRef.current = null;
                }
                if (firstThoughtPromptFadeTimerRef.current) {
                  clearTimeout(firstThoughtPromptFadeTimerRef.current);
                  firstThoughtPromptFadeTimerRef.current = null;
                }
                if (firstThoughtEntryPromptTimerRef.current) {
                  clearTimeout(firstThoughtEntryPromptTimerRef.current);
                  firstThoughtEntryPromptTimerRef.current = null;
                }
                if (firstThoughtEntryGhostTimerRef.current) {
                  clearTimeout(firstThoughtEntryGhostTimerRef.current);
                  firstThoughtEntryGhostTimerRef.current = null;
                }
                if (firstThoughtEntryHintTimerRef.current) {
                  clearTimeout(firstThoughtEntryHintTimerRef.current);
                  firstThoughtEntryHintTimerRef.current = null;
                }
                setFirstThoughtPromptCrossfading(false);
                setFirstThoughtPromptNextIndex(null);
                setHasFirstThoughtKeystroke(true);
              }
            }}
            onFocus={() => {
              if (!firstThoughtAutoFocusSkipRef.current) {
                firstThoughtAutoFocusSkipRef.current = true;
                return;
              }
              setIsFirstThoughtFocused(true);
            }}
            onBlur={() => setIsFirstThoughtFocused(false)}
            onKeyDown={(event) => {
              if (!isFirstThoughtFocused) {
                setIsFirstThoughtFocused(true);
              }
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                if (firstThoughtDraft.trim().length > 0) {
                  void handleCreateFirstThought();
                }
              }
            }}
            placeholder={FIRST_THOUGHT_PROMPTS[firstThoughtPromptIndex]}
            aria-label="Write your first thought"
            autoFocus
          />
        </div>

        {showFirstThoughtExpansionHint && firstThoughtExpansionPlan && (
          <div className="ftux-inline-expand-hint ftux-inline-expand-hint-fade-in">
            <div className="ftux-inline-expand-title">Continue this:</div>
            <ul className="ftux-inline-expand-list" style={{ listStyleType: "none", paddingLeft: 0, marginTop: "8px", marginBottom: "12px", display: "flex", flexDirection: "column", gap: "6px" }}>
              {firstThoughtExpansionPlan.suggestions.map((suggestion, index) => (
                <li
                  key={`${firstThoughtExpansionPlan.intent}-${index}`}
                  style={{
                    cursor: "pointer",
                    padding: "4px 8px",
                    borderRadius: "4px",
                    border: index === selectedSuggestionIndex ? "1px solid var(--border-strong)" : "1px solid transparent",
                    background: index === selectedSuggestionIndex ? "var(--bg-active)" : "transparent",
                    transition: "all 0.2s ease"
                  }}
                  onClick={() => setSelectedSuggestionIndex(index)}
                  onMouseEnter={(e) => {
                    if (index !== selectedSuggestionIndex) {
                      e.currentTarget.style.background = "var(--bg-hover)";
                    }
                  }}
                  onMouseLeave={(e) => {
                    if (index !== selectedSuggestionIndex) {
                      e.currentTarget.style.background = "transparent";
                    }
                  }}
                >
                  <span style={{ marginRight: "8px", opacity: 0.5 }}>•</span>
                  {suggestion.label}
                </li>
              ))}
            </ul>
            <div className="ftux-inline-expand-actions">
              <button
                type="button"
                className="ftux-inline-expand-btn ftux-inline-expand-btn-primary"
                onClick={handleExpandFirstThought}
              >
                Continue
              </button>
              <button
                type="button"
                className="ftux-inline-expand-btn"
                onClick={handleIgnoreFirstThoughtExpansion}
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        <div className={`ftux-ghost-examples ${showFirstThoughtGhostEntry ? "is-visible" : ""} ${hasFirstThoughtKeystroke ? "is-hidden" : ""}`}>
          {FIRST_THOUGHT_GHOST_EXAMPLES.map((example) => (
            <div key={example} className="ftux-ghost-example">
              {example}
            </div>
          ))}
        </div>

        <div className={`ftux-intelligence-hint ${showFirstThoughtHintEntry ? "is-visible" : ""} ${hasFirstThoughtKeystroke ? "is-hidden" : ""}`}>
          Your thoughts will start connecting
        </div>
      </form>
    </div>
  );



  // Auto-switch away from detached plugin views in the right sidebar
  useEffect(() => {
    if ((rightSidebarTab === "unlinked" && settings.backlinksShowUnlinked === false) ||
        (!isNoteTool(rightSidebarTab) && !rightPluginViews.some(v => v.viewType === rightSidebarTab))) {
      setRightSidebarTab("outline");
    }
  }, [rightPluginViews, rightSidebarTab, settings.backlinksShowUnlinked]);

  // Auto-open and focus when a new right plugin view is registered
  const prevRightViewsRef = useRef<string[]>([]);
  useEffect(() => {
    const currentTypes = rightPluginViews.map(v => v.viewType);
    const prevTypes = prevRightViewsRef.current;
    
    // Find if there's any new viewType that was not in prevTypes
    const added = currentTypes.find(t => !prevTypes.includes(t));
    if (added) {
      setRightSidebarTab(added);
      setShowRightSidebar(true);
    }
    prevRightViewsRef.current = currentTypes;
  }, [rightPluginViews]);

  // Revisiting an existing tab or split bypasses openFile.
  useEffect(() => {
    const path = activeTab?.path;
    if (!tree || !ownsSelection(selection) || !isHostEditableMarkdownPath(path)) return;
    setRecentFiles(prev => prev[0] === path ? prev : [path, ...prev.filter(item => item !== path)].slice(0, 20));
  }, [activeTab?.path, tree, ownsSelection, selection]);

  const getResumeHeading = useCallback((path: string) => {
    const cursor = getViewState(path)?.cursor;
    if (vaultPath && cursor) return resumeHeading(tabContentCacheRef.current.get(vaultPath + "\0" + path), cursor);
  }, [getViewState, vaultPath]);

  const renderNewTab = useCallback((leaf: PaneLeaf) => (
    <NewTabView
      key={selection.generation}
      vaultName={getPathLeafName(vaultPath ?? "")}
      notes={allNoteNames}
      getResumeHeading={getResumeHeading}
      workspaces={vaultPath ? {
        vault: vaultPath,
        files: fileTree,
        capture(name) {
          if (!ownsSelection(selection) || !tree) throw new Error("Wait for the vault to finish opening.");
          return captureWorkspace(name, paneTree, leaf.id, {
            showSidebar, libraryPinned, showRightSidebar, toolsPinned, rightSidebarTab,
          }, recentFiles[0]);
        },
        restore(workspace, notes) {
          if (!ownsSelection(selection) || !tree) throw new Error("Wait for the vault to finish opening.");
          if (activeGroupId || hasUnsavedChanges) throw new Error("Leave the current tab group first.");
          const next = restoreWorkspace(workspace, notes, tabs, id => !!drafts.get(id));
          skipTabSyncRef.current = true;
          setPaneTree(next.tree);
          setTabs(next.tabs);
          setFocusedLeafId(next.focused.id);
          setActiveTabId(next.focused.activeTabId);
          setCurrentContent("");
          setBacklinks([]);
          setLibraryPinned(next.panels.libraryPinned);
          setToolsPinned(next.panels.toolsPinned);
          setRightSidebarTab(next.panels.rightSidebarTab);
          setShowSidebar(next.panels.showSidebar);
          setShowRightSidebar(next.panels.showRightSidebar);
        },
      } : undefined}
      recentFiles={recentFiles}
      starredNotes={starredNotes}
      isFocused={focusedLeafId === leaf.id}
      onFocusPane={() => handleFocusLeaf(leaf.id)}
      quickSwitcherEnabled={settings.coreQuickSwitcher !== false}
      onNewNote={name => handleCreateNamedNote(name, true)}
      onOpen={async path => {
        if (!ownsSelection(selection)) return;
        if (!await api.fileExists(path)) throw new Error("This note is no longer available.");
        if (ownsSelection(selection)) await openFile(path);
      }}
    />
  ), [selection, vaultPath, tree, allNoteNames, recentFiles, starredNotes, focusedLeafId, getResumeHeading,
    paneTree, showSidebar, libraryPinned, showRightSidebar, toolsPinned, rightSidebarTab,
    activeGroupId, hasUnsavedChanges, tabs, drafts,
    handleFocusLeaf, settings.coreQuickSwitcher, handleCreateNamedNote, ownsSelection, openFile]);

  // Helper to render regular active tabs (canvas, database, plugin, editor)
  const openFolderOverview = useCallback((folder: string, source?: Tab) => {
    if (!ownsSelection(selection)) return;
    const path = folderTabPath(folder);
    if (folderFromTab(path) === null) return;
    const current = collectAllTabs(paneTree);
    const existing = current.find(tab => tab.path === path);
    const replace = source ?? current.find(tab => tab.id === activeTabId && tab.path === "__new_tab__");
    const target = existing ?? {
      id: replace?.id ?? generateId(), name: folderTabName(folder), path,
      groupId: replace ? replace.groupId : activeGroupId, isModified: false,
    };
    const leaf = findLeafWithTab(paneTree, target.id);
    if (leaf) setFocusedLeafId(leaf.id);
    if (existing && leaf) {
      setPaneTree(prev => setActiveTabInLeaf(prev, leaf.id, target.id));
    } else if (replace && leaf) {
      setTabs(prev => prev.map(tab => tab.id === target.id ? target : tab));
      setPaneTree(prev => replaceFolderTab(prev, target));
    } else {
      setTabs(prev => [...prev, target]);
    }
    setActiveTabId(target.id);
    setShowGraph(false);
    setShowCanvas(false);
    setCurrentContent("");
    setBacklinks([]);
    if (!libraryPinned) setShowSidebar(false);
  }, [selection, ownsSelection, paneTree, activeTabId, activeGroupId, libraryPinned]);

  const renderActiveTabContent = useCallback((leafActiveTab: Tab, leaf: PaneLeaf): React.ReactNode => {
    const isThisFocused = leaf.id === focusedLeafId;
    const folder = folderFromTab(leafActiveTab.path);
    if (folder !== null && vaultPath) {
      return <React.Suspense fallback={null}>
        <FolderOverview key={JSON.stringify([selection.generation, leafActiveTab.id, folder])}
          entries={fileTree} path={folder} vault={vaultPath}
          navigate={(path, separate) => openFolderOverview(path, separate ? undefined : leafActiveTab)}
          open={path => { void openFile(path, undefined, true); }}
          create={handleNewNote} createFolder={handleCreateFolder} />
      </React.Suspense>;
    }
    const tabIsCanvas = isCanvasFile(leafActiveTab.path);
    const tabIsPlugin = leafActiveTab.path.startsWith('__plugin__.');

    if (tabIsCanvas) {
      return (
        <React.Suspense fallback={<div className="flex h-full w-full items-center justify-center text-sm text-[var(--text-muted)]">Loading Canvas...</div>}>
          <CanvasView
            onClose={() => closeTab(leafActiveTab.id)}
            isFullScreen={false}
            onToggleFullScreen={() => setCanvasFullScreen((f) => !f)}
            theme={theme}
            vaultPath={vaultPath!}
            fileTree={fileTree}
            canvasFilePath={leafActiveTab.path}
            spaceId={collaborationEngine.activeSpaceId || undefined}
            onOpenFile={(path) => openFile(path)}
            onNewCanvas={() => { void handleToggleCanvas(); }}
            onDuplicateCanvas={() => { void handleDuplicateCanvas(); }}
            onSaveCanvasAs={() => { void handleSaveCanvasAs(); }}
            recentCanvasFiles={recentCanvasFiles}
            onOpenRecentCanvas={(path) => { void openFile(path, "preview"); }}
          />
        </React.Suspense>
      );
    }

    if (leafActiveTab.path.startsWith("__database__.")) {
      const folderPath = leafActiveTab.path.split("__database__.")[1];
      
      const findNodeByPath = (nodes: FileEntry[], targetPath: string): FileEntry | undefined => {
        for (const node of nodes) {
          if (node.path === targetPath) return node;
          if (node.children) {
            const found = findNodeByPath(node.children, targetPath);
            if (found) return found;
          }
        }
        return undefined;
      };

      const folderNode = findNodeByPath(fileTree, folderPath);
      if (!folderNode) {
        return <div className="p-8 text-text-muted">Folder not found: {folderPath}</div>;
      }

      return (
        <React.Suspense fallback={<div className="flex h-full w-full items-center justify-center text-sm text-[var(--text-muted)]">Loading Database...</div>}>
          <DatabaseView
            folderNode={folderNode}
            onOpenFile={openFile}
          />
        </React.Suspense>
      );
    }

    if (tabIsPlugin) {
      return (
        <div className="main-plugin-view-container" style={{ width: '100%', height: '100%', minHeight: 0, overflow: 'hidden', pointerEvents: 'auto' }}>
          <PluginViewPanel
            views={pluginViews.filter(v => `__plugin__.${v.viewType}` === leafActiveTab.path)}
            onClose={(viewType) => {
              const app = ooAppRef.current;
              if (app) app.workspace.detachLeavesOfType(viewType);
            }}
            isMainView={true}
          />
        </div>
      );
    }

    // Regular markdown note
    const currentPath = leafActiveTab?.path || "";
    // The pane keeps its original tab object across a rename. Look up the
    // current display path by this leaf's ID without changing editor ownership.
    const locationPath = tabs.find(tab => tab.id === leafActiveTab.id)?.path ?? currentPath;
    const activeTab = tabs.find((t) => t.id === activeTabId);
    const activeTabIdPath = activeTab?.path || "";

    const leafSuggestions =
      inlineSuggestionsByPath[currentPath] ||
      (currentPath === activeTabIdPath ? inlineSuggestions : []);

    const leafNextStepSuggestions =
      nextStepSuggestionsByPath[currentPath] ||
      (currentPath === activeTabIdPath ? nextStepSuggestions : []);

    return (
      <LeafPaneEditor
        newTab={leafActiveTab.path === "__new_tab__" ? renderNewTab(leaf) : null}
        locationPath={locationPath}
        vaultName={vaultPath?.split(/[/\\]/).filter(Boolean).pop()}
        vaultGeneration={selection.generation}
        vaultRoot={vaultPath ?? ""}
        onPrint={setExportRequest}
        onPdfQuote={text => {
          const open = tabsRef.current.filter(tab => isHostEditableMarkdownPath(tab.path));
          setQuote({ text, path: open.length === 1 ? open[0].path : undefined });
          setShowQuickCapture(true);
        }}
        key={vaultPath ?? ""}
        leaf={leaf}
        activeTab={leafActiveTab}
        cachedContent={vaultPath ? tabContentCacheRef.current.get(`${vaultPath}\0${leafActiveTab.path}`) : undefined}
        theme={theme}
        settings={settings}
        allNoteNames={allNoteNames}
        editorSuggestions={leafSuggestions}
        editorNextStepSuggestions={leafNextStepSuggestions}
        inlineAnnotation={inlineAnnotationByPath[leafActiveTab.path] || getCachedAnnotation(leafActiveTab.path)}
        showInlineInsight={!!showInlineInsightByTab[leafActiveTab.id]}
        isFocused={isThisFocused}
        onFocusLeaf={handleFocusLeaf}
        onTabSelect={(leafId, tabId) => handlePaneTabSelect(leafId, tabId)}
        onTabClose={closeTab}
        onLinkClick={handleLinkClick}
        onImagePaste={handleImagePaste}
        getNoteContent={getNoteContent}
        onAdjustFontSize={adjustEditorFontSize}
        onAcceptSuggestion={handleInlineAccept}
        onRejectSuggestion={handleInlineReject}
        onOpenNote={(path) => openFile(path)}
        onToggleInsight={(show) => setShowInlineInsightByTab((prev) => ({ ...prev, [leafActiveTab.id]: show }))}
        onContentChangeGlobal={handleContentChangeGlobal}
        activeUsers={activeUsers}
        getViewState={getViewState}
        onViewStateChange={handleScrollAndCursorChange}
        onGenerateInsight={() => handleGenerateInsight(leafActiveTab.path, leafActiveTab.id)}
        isGeneratingInsight={generatingInsightPaths.has(leafActiveTab.path)}
        onToggleBacklinks={handleNoteMenuToggleBacklinks}
        onSplitRight={(leafId, tab) => handleSplitNotePane(leafId, tab, "right")}
        onSplitDown={(leafId, tab) => handleSplitNotePane(leafId, tab, "bottom")}
        onRenameFileMenu={(path) => void handleNoteMenuRename(path)}
        onMoveFileMenu={(path) => void handleNoteMenuMove(path)}
        onBookmarkFile={setBookmarkModalPath}
        onCopyRelativePath={handleCopyNoteRelativePath}
        onCopyAbsolutePath={handleCopyNoteAbsolutePath}
        onOpenInDefaultApp={(path) => void handleOpenNoteInDefaultApp(path)}
        onShowInSystemExplorer={handleShowNoteInSystemExplorer}
        onRevealInNavigation={handleRevealNoteInNavigation}
        onDeleteFile={(path) => handleDeleteFile(path, false)}
        onPromptInput={promptForInput}
        onShowToast={showToast}
        canCopyAbsolutePath={!!vaultPath}
      />
    );
  }, [
    focusedLeafId, theme, vaultPath, fileTree, viewMode, selection, handleContentChangeGlobal,
    inlineSuggestions, nextStepSuggestions, inlineSuggestionsByPath, nextStepSuggestionsByPath,
    activeTabId, tabs, inlineAnnotationByPath, showInlineInsightByTab,
    openFolderOverview, openFile, handleNewNote, handleCreateFolder,
    renderNewTab, mainPluginViews, recentCanvasFiles, allNoteNames, handlePaneTabSelect, handleFocusLeaf, activeUsers,
    getViewState, handleScrollAndCursorChange, handleGenerateInsight,
    generatingInsightPaths, handleNoteMenuToggleBacklinks, handleSplitNotePane,
    handleNoteMenuRename, handleNoteMenuMove, handleCopyNoteRelativePath,
    handleCopyNoteAbsolutePath, handleOpenNoteInDefaultApp,
    handleShowNoteInSystemExplorer, handleRevealNoteInNavigation,
    handleDeleteFile, promptForInput, showToast
  ]);

  const renderGraphShell = useCallback(
    ({
      onNodeClick,
      onClose,
      isFullScreen,
      localNodePath,
    }: {
      onNodeClick: (noteName: string, heading?: string, notePath?: string) => void;
      onClose: () => void;
      isFullScreen: boolean;
      localNodePath?: string;
    }) => (
      <div className="graph-mode-shell">
        <div className="graph-mode-switch" role="group" aria-label="Graph mode">
          <button
            type="button"
            aria-pressed={graphMode !== "ai"}
            className={`graph-mode-btn ${graphMode !== "ai" ? "active" : ""}`}
            onClick={() => {
              setGraphMode("manual");
              requestAnimationFrame(() => {
                window.dispatchEvent(new Event("resize"));
              });
            }}
          >
            Manual
          </button>
          <button
            type="button"
            aria-pressed={graphMode === "ai"}
            className={`graph-mode-btn ${graphMode === "ai" ? "active" : ""}`}
            onClick={() => {
              setGraphMode("ai");
              requestAnimationFrame(() => {
                window.dispatchEvent(new Event("resize"));
              });
            }}
          >
            AI View
          </button>
        </div>

        <div style={{ display: graphMode === "ai" ? "block" : "none", height: "100%", width: "100%" }}>
          <React.Suspense fallback={<div className="flex h-full w-full items-center justify-center text-sm text-[var(--text-muted)]">Loading Graph...</div>}>
            <AIKnowledgeGraph
              onNodeClick={onNodeClick}
              onClose={onClose}
              isFullScreen={isFullScreen}
              onToggleFullScreen={() => setGraphFullScreen((f) => !f)}
              theme={theme}
              vaultPath={vaultPath}
              fileTree={fileTree}
              localNodePath={localNodePath}
              onCreateGroupFromPaths={handleCreateGroupFromPaths}
              onOpenPathsAsGroup={handleOpenPathsAsGroup}
            />
          </React.Suspense>
        </div>
        <div style={{ display: graphMode !== "ai" ? "block" : "none", height: "100%", width: "100%" }}>
          <React.Suspense fallback={<div className="flex h-full w-full items-center justify-center text-sm text-[var(--text-muted)]">Loading Graph...</div>}>
            <GraphView
              onNodeClick={onNodeClick}
              onClose={onClose}
              isFullScreen={isFullScreen}
              onToggleFullScreen={() => setGraphFullScreen((f) => !f)}
              theme={theme}
              vaultPath={vaultPath}
              localNodePath={localNodePath}
            />
          </React.Suspense>
        </div>
      </div>
    ),
    [
      graphMode,
      handleCreateGroupFromPaths,
      handleOpenPathsAsGroup,
      fileTree,
      setGraphFullScreen,
      setGraphMode,
      theme,
      vaultPath,
    ],
  );

  // Render content for a single leaf pane in the split system
  const renderPaneContent = useCallback((leaf: PaneLeaf): React.ReactNode => {
    const leafActiveTab = leaf.tabs.find((t) => t.id === leaf.activeTabId);
    if (!leafActiveTab) return renderNewTab(leaf);

    const spacesTab = leaf.tabs.find((t) => t.path === SPACES_TAB_PATH);
    const graphTab = leaf.tabs.find((t) => t.path === GRAPH_TAB_PATH);

    const activePath = leafActiveTab.path;
    const activeIsSpaces = activePath === SPACES_TAB_PATH;
    const activeIsGraph = activePath === GRAPH_TAB_PATH;

    return (
      <div className="studio-leaf-outline-host" data-focused-leaf={leaf.id === focusedLeafId || undefined} style={{ width: "100%", height: "100%", position: "relative" }}>
        {leaf.id === focusedLeafId && activePath && !activePath.startsWith("__") && !activeIsSpaces && !activeIsGraph && !(showRightSidebar && rightSidebarTab === "outline") && <OutlinePane compact content={currentContentPathRef.current === activePath ? currentContentRef.current : ""} documentPath={activePath} visible onHeadingClick={line => document.dispatchEvent(new CustomEvent("editor:goto-line", { detail: line }))} />}
        {/* Render active tab content (only if not special persistent tabs) */}
        {!activeIsSpaces && !activeIsGraph && (
          <div style={{ width: "100%", height: "100%" }}>
            {renderActiveTabContent(leafActiveTab, leaf)}
          </div>
        )}

        {/* Keep-Alive: Keep SpacesPage mounted in the DOM if it's open */}
        {spacesTab && (
          <div
            style={{
              display: activeIsSpaces ? "block" : "none",
              width: "100%",
              height: "100%",
            }}
          >
            <React.Suspense fallback={<div className="flex h-full w-full items-center justify-center text-sm text-[var(--text-muted)]">Loading Spaces...</div>}>
              <SpacesPage
                onClose={() => closeTab(spacesTab.id)}
                fileTree={fileTree}
                onOpenNote={(path) => { openFile(path); }}
                vaultPath={vaultPath || undefined}
              />
            </React.Suspense>
          </div>
        )}

        {/* Keep-Alive: Keep Graph View mounted in the DOM if it's open */}
        {graphTab && (
          <div
            style={{
              display: activeIsGraph ? "block" : "none",
              width: "100%",
              height: "100%",
            }}
          >
            {renderGraphShell({
              onNodeClick: async (
                linkName: string,
                heading?: string,
                notePath?: string,
              ) => {
                setViewMode("preview");
                if (notePath) {
                  await openFile(notePath, "preview");
                  return;
                }
                await handleLinkClick(linkName, heading);
              },
              onClose: () => closeTab(graphTab.id),
              isFullScreen: false,
              localNodePath: undefined,
            })}
          </div>
        )}
      </div>
    );
  }, [
    tabs, fileTree, closeTab, openFile, renderNewTab,
    renderActiveTabContent, handleLinkClick, renderGraphShell, focusedLeafId, showRightSidebar, rightSidebarTab
  ]);

  return (
    <DraftContext.Provider value={drafts}>
    <DragCtx.Provider value={{ dragCtx, setDragCtx }}>
      <div 
        className={`app studio-app${settings.backgroundImage ? " has-wallpaper" : ""}${libraryPinned && showSidebar && toolsPinned && showRightSidebar ? " has-two-pinned-panels" : ""}`}
        style={{
          "--sidebar-width": sidebarWidth === null ? "var(--library-default-width, 260px)" : `${sidebarWidth}px`,
          "--right-sidebar-width": `${rightSidebarWidth}px`,
          ...(settings.backgroundImage ? {
            "--inner-panel-bg": "transparent",
            "--bg-primary": "rgba(0, 0, 0, 0.40)",
            "--bg-secondary": "rgba(0, 0, 0, 0.40)",
            "--bg-tertiary": "rgba(0, 0, 0, 0.40)",
            "--bg-elevated": "rgba(0, 0, 0, 0.55)",
            "--bg-tree": "rgba(0, 0, 0, 0.40)",
            "--bg-launcher": "rgba(0, 0, 0, 0.40)",
            "--bg-toolbar": "rgba(0, 0, 0, 0.40)",
            "--bg-input": "rgba(0, 0, 0, 0.40)",
            "--bg-glass": "rgba(0, 0, 0, 0.55)",
            "--titlebar-background": "rgba(0, 0, 0, 0.40)",
            "--titlebar-background-focused": "rgba(0, 0, 0, 0.40)",
            "--status-bar-background": "rgba(0, 0, 0, 0.40)",
            "--tab-container-background": "rgba(0, 0, 0, 0.40)",
            "--tab-background-active": "rgba(0, 0, 0, 0.55)",
            "--background-primary": "rgba(0, 0, 0, 0.40)",
            "--background-primary-alt": "rgba(0, 0, 0, 0.40)",
            "--background-secondary": "rgba(0, 0, 0, 0.40)",
            "--background-secondary-alt": "rgba(0, 0, 0, 0.40)",
          } : {})
        } as any}
      >
        {settings.backgroundImage && (
          <div
            className="app-wallpaper-layer"
            style={{
              backgroundImage: `url(${settings.backgroundImage})`,
              filter: settings.backgroundBlur ? `blur(${settings.backgroundBlur}px)` : undefined,
              opacity: (settings.backgroundOpacity ?? 40) / 100,
            }}
          />
        )}
        {focusMode && canFocus && (
          <FocusSession preferences={settings.focusTimer}
            panels={`${showSidebar}:${showSearch}:${showBookmarks}:${showRightSidebar}:${rightSidebarTab}`}
            onExit={toggleFocusMode}
            onSettings={() => { setSettingsSection("focus"); setShowSettings(true); }}
          />
        )}
            <TitleBar
              noteViewMode={activeTab?.path ? getViewState(activeTab.path)?.viewMode ?? settings.defaultView : "editor"}
              theme={theme}
              onToggleSidebar={() => setShowSidebar((s) => !s)}
              showSidebar={showSidebar}
              onToggleRightSidebar={() => setShowRightSidebar((s) => !s)}
              showRightSidebar={showRightSidebar}
              leftWidth={0}
              onSearch={() => {
                setShowSidebar(true);
                setSearchInitialMode("search");
                setShowBookmarks(false);
                setShowSearch(true);
              }}
              onToggleExplorer={() => {
                setShowSidebar(true);
                setShowSearch(false);
                setShowBookmarks(false);
                ooAppRef.current?.workspace?.revealDefaultView?.('left');
              }}
              onToggleBookmarks={() => {
                setShowSidebar(true);
                setShowSearch(false);
                setShowBookmarks(true);
              }}
              bookmarksActive={showBookmarks}
              tabs={tabs}
              activeTabId={activeTabId}
              onTabSelect={handleTabSelect}
              onTabClose={closeTab}
              onCloseTabs={closeTabs}
              onReopenTab={reopenPath ? reopenClosedTab : undefined}
              onNewTab={handleOpenNewTab}
              onTabReorder={handleTabReorder}
              activeUsers={activeUsers}

              groups={groups}
              activeGroupId={activeGroupId}
              hasUnsavedChanges={hasUnsavedChanges}
              onRestoreGroup={handleRestoreGroup}
              onSaveGroup={handleUpdateActiveGroup}
              onRenameGroup={handleRenameGroup}
              onChangeGroupColor={handleChangeGroupColor}
              onToggleGroupAutoSave={handleToggleGroupAutoSave}
              onDuplicateGroup={handleDuplicateGroup}
              onDeleteGroup={handleDeleteGroup}
              onCreateGroupFromTab={handleCreateGroupFromTab}
              onAddTabToGroup={handleAddTabToGroup}
              onRemoveTabFromGroup={(tabId) => handleAddTabToGroup(tabId, null)}
              onMoveTabToGroup={handleAddTabToGroup}
              collapsedGroupIds={collapsedGroupIds}
              onToggleGroupCollapse={handleToggleGroupCollapse}
              activeRightTab={rightSidebarTab}
              setActiveRightTab={handleSelectRightTab}
              leftPluginViews={leftPluginViews}
              activeLeftViewType={activeLeftPluginView?.viewType || null}
              onSelectLeftPluginView={(viewType) => {
                const view = leftPluginViews.find(v => v.viewType === viewType);
                if (view?.leaf) {
                  void ooAppRef.current?.workspace?.revealLeaf?.(view.leaf);
                  setShowSidebar(true);
                  setShowSearch(false);
                  setShowBookmarks(false);
                }
              }}
              rightPluginViews={rightPluginViews}
              rightSidebarWidth={rightSidebarWidth}
              isFullScreen={isNativeFullScreen}
            />
        <div className="relative z-[1] flex flex-row flex-1 min-h-0 overflow-hidden">
        {vaultPath && !isFTUXZeroState && (
          <Ribbon
            workspaceRef={editorColumnRef}
            onToggleExplorer={() => {
              setShowSidebar((s) => {
                const next = !s;
                if (next) {
                  setShowSearch(false);
                  setShowBookmarks(false);
                }
                return next;
              });
            }}
            onHome={() => {
              setShowSearch(false);
              setShowBookmarks(false);
              setShowSidebar(true);
              ooAppRef.current?.workspace?.revealDefaultView?.('left');
            }}
            onSearch={() => {
              setShowSidebar(true);
              setSearchInitialMode("search");
              setShowBookmarks(false);
              setShowSearch(true);
            }}
            onBookmarks={() => {
              setShowSidebar(true);
              setShowSearch(false);
              setShowBookmarks(true);
            }}
            onGraph={() => {
              openGraphAsTab("manual");
            }}
            onAIGraph={() => {
              openGraphAsTab("ai");
            }}
            onSettings={() => {
              setSettingsSection("home");
              setShowSettings(true);
            }}
            onDailyNote={() => {
              if (settings.coreDailyNotes !== false) void handleCreateDailyNote();
            }}
            onThoughtModel={() => {
              if (showRightSidebar && rightSidebarTab === "ai") {
                setShowRightSidebar(false);
              } else {
                document.dispatchEvent(new CustomEvent("studio:capture-selection"));
                setRightSidebarTab("ai");
                setShowRightSidebar(true);
              }
            }}
            onSpaces={() => {
              openSpacesAsTab();
            }}
            onCanvas={() => {
              if (settings.coreCanvas !== false) void handleToggleCanvas();
            }}
            activeToolIds={ribbonActiveToolIds}
            extraTools={ribbonExtraTools}
            pluginRibbonActions={pluginRibbonActions}
            showSettingsButton
            hasWallpaper={Boolean(settings.backgroundImage)}
            activeLeftPluginView={activeLeftPluginView}
            leftPluginViews={leftPluginViews}
            onSelectLeftPluginView={handleSelectLeftPluginView}
          />
        )}
        {vaultPath && !isFTUXZeroState && (
          <div
            ref={element => { leftSidebarShellRef.current = element; libraryFloat.attach(element); }}
            className={`left-sidebar-shell studio-panel ${libraryPinned ? "is-pinned" : "is-floating"} ${showSidebar ? "is-open" : ""}`}
            data-core-panel={showSearch || showBookmarks || !activeLeftPluginViews.length || undefined}
            aria-label="Library"
            aria-hidden={!showSidebar}
            inert={!showSidebar}
            onKeyDown={event => { if (event.key === "Escape") { setShowSidebar(false); document.querySelector<HTMLElement>('[aria-label="Library"].studio-dock-button')?.focus(); } }}
            onPointerDown={() => { if (!libraryPinned) libraryFloat.bringToFront(); }}
            style={libraryPinned ? { width: showSidebar ? "var(--sidebar-width)" : 0 } : { left: libraryFloat.geometry.x, top: libraryFloat.geometry.y, width: libraryFloat.geometry.width, height: libraryFloat.geometry.height, zIndex: libraryFloat.zIndex }}
          >
            <div
              className="studio-panel-header"
              tabIndex={libraryPinned ? -1 : 0}
              aria-label="Move Library panel; Alt+arrows move, Alt+Shift+arrows resize"
              onKeyDown={libraryFloat.onHeaderKeyDown}
              onPointerDown={event => { if (!libraryPinned) libraryFloat.start(event); }}
            >
              <GripVertical size={16} strokeWidth={1.5} className="studio-panel-grip" aria-hidden="true" />
              <span>
                <span ref={libraryHeadingRef} />
                {showSearch ? "Search" : showBookmarks ? "Bookmarks" : activeLeftPluginViews.length ? "Library" : null}
              </span>
              <button type="button" aria-label={libraryPinned ? "Unpin Library" : "Pin Library"} title={libraryPinned ? "Unpin Library" : "Pin Library"} onClick={() => setLibraryPinned(value => !value)}>{libraryPinned ? <PinOff size={16} /> : <Pin size={16} />}</button>
              <button type="button" aria-label="Close Library" title="Close Library" onClick={() => setShowSidebar(false)}><X size={17} /></button>
            </div>
            {!libraryPinned && <PanelResizeHandles onStart={libraryFloat.start} />}
            <div className="studio-panel-content">
              {showBookmarks && showSidebar ? (
                <BookmarksPanel
                  key={selection.generation}
                  bookmarks={bookmarks}
                  starred={starredNotes}
                  activeFilePath={activeTab?.path || null}
                  readNote={readBookmark}
                  onAdd={setBookmarkModalPath}
                  onEdit={setBookmarkTarget}
                  onOpen={openBookmark}
                  onRemove={removeBookmark}
                  onUnstar={handleToggleSidebarStar}
                  onMove={(id, targetId, after) => setBookmarkStore(previous => previous.vaultPath === vaultPath
                    ? { ...previous, items: moveBookmark(previous.items, id, targetId, after) } : previous)}
                  onRenameGroup={async group => {
                    const name = (await promptForInput("Rename bookmark group", "Group name", group))?.trim();
                    if (!name || group === name || !ownsSelection(selection)) return;
                    setBookmarkStore(previous => ({ ...previous, items: previous.items.map(item =>
                      item.group === group ? { ...item, group: name } : item) }));
                  }}
                />
              ) : showSearch && showSidebar ? (
                <React.Suspense fallback={<div className="p-4 text-xs text-[var(--text-muted)]">Loading search...</div>}>
                  <SearchModal
                    key={selection.generation}
                    vaultName={getPathLeafName(vaultPath)}
                    quickSwitcherEnabled={settings.coreQuickSwitcher !== false}
                    onClose={() => {
                      setShowSearch(false);
                    }}
                    isCurrentVault={() => ownsSelection(selection)}
                    onSelect={(path, passage) => {
                      if (!ownsSelection(selection) || !allNoteNames.some(note => note.path === path)) return;
                      setShowSearch(false);
                      void openFile(path, undefined, true, passage).catch(() => {
                        if (ownsSelection(selection)) showToast("Could not open this note.", "error");
                      });
                    }}
                    recentFiles={recentFiles}
                    starredNotes={starredNotes}
                    fileTree={fileTree}
                    initialQuery={searchInitialQuery}
                    initialMode={searchInitialMode}
                    focusRequest={quickSwitcherRequest}
                    onQueryChange={setSearchInitialQuery}
                    onModeChange={setSearchInitialMode}
                    onSaveSearch={(query, searchMode) => setBookmarkTarget({ kind: "search", path: "", query, searchMode })}
                  />
                </React.Suspense>
              ) : null}
              <div className="h-full" style={{ display: showSearch || showBookmarks ? "none" : undefined }}>
                <Sidebar
                  key={selection.generation}
                  headingRef={libraryHeadingRef}
                  onHeadingPointerDown={libraryPinned ? undefined : libraryFloat.start}
                  invalidatePreviewRef={invalidateLibraryPreview}
                  visible={true}
                  isOpen={showSidebar && !showSearch && !showBookmarks}
                  fileTree={fileTree}
                  showAllFileTypes={settings.showAllFileTypes}
                  activeFilePath={tree ? activeTab?.path || null : null}
                  onRevealCurrentNote={revealNoteInLibrary}
                  onUploadFiles={openFilesFromComputer}
                  onExternalDragUnavailable={handleExternalDragUnavailableToast}
                  starredNotes={starredNotes}
                  onFileSelect={openFile}
                  onFolderOverview={openFolderOverview}
                  onOpenAsset={handleOpenNoteInDefaultApp}
                  onNewNote={handleNewNote}
                  onNewFolder={handleCreateFolder}
                  onDeleteFile={handleDeleteFile}
                  onRenameFile={handleRenameFile}
                  onMoveFile={handleMoveFile}
                  onPickDestination={handleNoteMenuMove}
                  onRefresh={refreshFileTree}
                  onCollapse={handleCloseSidebar}
                  onToggleStar={handleToggleSidebarStar}
                  vaultPath={vaultPath}
                  onOpenVault={handleOpenVault}
                  onManageVaults={handleSidebarManageVaults}
                  previouslyOpenedVaults={previouslyOpenedVaults}
                  onSwitchVault={handleSwitchVault}
                  onSettings={handleOpenGeneralSettings}
                  pluginViews={activeLeftPluginViews}
                  onClosePluginView={handleDetachPluginView}
                  groups={groups}
                  activeGroupId={activeGroupId}
                  onCreateGroup={handleOpenCreateGroupModal}
                  onCreateGroupFromFile={handleCreateGroupFromFile}
                  onCreateGroupFromFolder={handleCreateGroupFromFolder}
                  onBookmarkFile={setBookmarkModalPath}
                  onRestoreGroup={handleRestoreGroup}
                  onRenameGroup={handleRenameGroup}
                  onChangeGroupColor={handleChangeGroupColor}
                  onDeleteGroup={handleDeleteGroup}
                  onDuplicateGroup={handleDuplicateGroup}
                  onToggleGroupAutoSave={handleToggleGroupAutoSave}
                  onAddFileToGroup={handleAddFileToGroup}
                  hasWallpaper={Boolean(settings.backgroundImage)}
                  revealFolderRequest={folderRevealRequest?.selection === selection ? folderRevealRequest : null}
                  onRevealFolderHandled={handleRevealFolderHandled}
                />
              </div>
            </div>
            {showSidebar && libraryPinned && (showSearch || showBookmarks || !activeLeftPluginViews.length ? (
              <LibraryResizer bothPinned={toolsPinned && showRightSidebar} onWidth={commitLibraryWidth} onDrag={startSidebarDrag} />
            ) : (
              <div
                className={resizerClass}
                onMouseDown={startSidebarDrag}
                style={{
                  position: "absolute",
                  top: 0,
                  right: 0,
                  height: "100%",
                  zIndex: 100,
                }}
              />
            ))}
          </div>
        )}

          <div
            className="app-body flex flex-col flex-1 min-w-0 overflow-hidden"
          >

            <div className="flex flex-row flex-1 min-h-0 overflow-hidden">
              <div ref={editorColumnRef} className={`editor-column relative flex flex-col flex-1 min-w-0 overflow-hidden ${settings.backgroundImage ? '' : 'bg-[var(--bg-primary)]'}`}>
                {paneTree.type === "leaf" && !hasAuxPane && (
                  <div className="studio-bottom-veil" aria-hidden="true" />
                )}
                {vaultPath && !isFTUXZeroState && activeTab?.path && activeTab.path !== "__new_tab__" && !activeTab.path.startsWith("__") && (
                  <FormattingToolbar pinnable />
                )}
                {globalFileMenuPosition && activeTab?.path && (
                  <div
                    className="fixed inset-0 z-[3600] bg-transparent"
                    onClick={() => setGlobalFileMenuPosition(null)}
                    onContextMenu={(event) => {
                      event.preventDefault();
                      setGlobalFileMenuPosition(null);
                    }}
                  >
                    <div
                      className="fixed z-[3601] w-[205px] overflow-visible rounded-lg border border-[var(--border-medium)] bg-[var(--bg-elevated)] py-[5px] text-[13px] text-[var(--text-secondary)] shadow-[var(--shadow-md)]"
                      style={{ left: globalFileMenuPosition.x, top: globalFileMenuPosition.y }}
                      onClick={(event) => event.stopPropagation()}
                    >
                      {renderGlobalFileMenuItem("Backlinks in document", LinkIcon, handleNoteMenuToggleBacklinks)}
                      {renderGlobalFileMenuItem("Reading view", BookOpen, undefined, { disabled: true })}
                      <div className="mx-0 my-1 h-px bg-[var(--border-subtle)]" />
                      {renderGlobalFileMenuItem("Rename...", Pencil, () => void handleNoteMenuRename(activeTab.path))}
                      {renderGlobalFileMenuItem("Move file to...", FolderInput, () => void handleNoteMenuMove(activeTab.path))}
                      {renderGlobalFileMenuItem("Bookmark...", Bookmark, () => setBookmarkModalPath(activeTab.path))}
                      {renderGlobalFileMenuItem("Export to PDF...", FileDown, () => void handleActiveTabExportPdf(), {
                        disabled: !isHostEditableMarkdownPath(activeTab.path),
                      })}
                      <div className="mx-0 my-1 h-px bg-[var(--border-subtle)]" />
                      {renderGlobalFileMenuItem("Find...", Search, () => document.dispatchEvent(new CustomEvent("editor:open-search")))}
                      {renderGlobalFileMenuItem("Replace...", Replace, () => document.dispatchEvent(new CustomEvent("editor:open-search", { detail: { replace: true } })))}
                      <div className="mx-0 my-1 h-px bg-[var(--border-subtle)]" />
                      <div className="group/submenu relative">
                        <button type="button" className="group/menu-item flex min-h-[28px] w-full cursor-default items-center gap-2 border-0 bg-transparent px-3 py-0.5 text-left text-[13px] font-[inherit] leading-5 text-[var(--text-secondary)] outline-none transition-colors duration-100 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]">
                          <span className="flex h-4 w-4 shrink-0 items-center justify-center text-[var(--text-muted)]">
                            <Clipboard size={15} strokeWidth={1.6} />
                          </span>
                          <span className="min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap">Copy path</span>
                          <ChevronRight size={14} strokeWidth={1.6} />
                        </button>
                        <div className="absolute left-[calc(100%-2px)] top-[-5px] z-[3602] hidden w-[178px] rounded-lg border border-[var(--border-medium)] bg-[var(--bg-elevated)] py-[5px] shadow-[var(--shadow-md)] group-hover/submenu:block">
                          {renderGlobalFileMenuItem("Relative path", Copy, () => handleCopyNoteRelativePath(activeTab.path))}
                          {renderGlobalFileMenuItem("Absolute path", Copy, () => handleCopyNoteAbsolutePath(activeTab.path), {
                            disabled: !vaultPath,
                          })}
                        </div>
                      </div>
                      <div className="mx-0 my-1 h-px bg-[var(--border-subtle)]" />
                      {renderGlobalFileMenuItem("Open in default app", ExternalLink, () => void handleOpenNoteInDefaultApp(activeTab.path))}
                      {renderGlobalFileMenuItem("Show in system explorer", FolderOpen, () => handleShowNoteInSystemExplorer(activeTab.path))}
                      {renderGlobalFileMenuItem("Reveal file in navigation", PanelBottomOpen, () => handleRevealNoteInNavigation(activeTab.path))}
                      <div className="mx-0 my-1 h-px bg-[var(--border-subtle)]" />
                      {renderGlobalFileMenuItem("Delete file", Trash2, () => handleDeleteFile(activeTab.path, false), { danger: true })}
                    </div>
                  </div>
                )}
                <div
                  className={`main-content flex min-w-0 flex-1 overflow-hidden ${settings.backgroundImage ? '' : 'bg-[var(--bg-primary)]'}`}
                  ref={mainContentRef}
          style={{
            display: "flex",
            flexDirection: "row",
            width: "100%",
            height: "100%",
          }}
        >
          {!vaultPath && !initialVaultChecked ? (
            <div role="status" className="grid h-full w-full place-items-center text-sm text-[var(--text-muted)]">Opening OpenOnyx...</div>
          ) : showVaultEntryTransitionScene ? (
            <div
              className={`vault-entry-transition-scene phase-${vaultEntryTransitionPhase}`}
            >
              <div className="vault-entry-layer vault-entry-layer-welcome">
                <WelcomeScreen
                  onOpenVault={handleWelcomeVaultAction}
                  currentVaultPath={vaultPath}
                  previouslyOpenedVaults={previouslyOpenedVaults}
                  onSwitchVault={handleSwitchVault}
                  onRemoveVaultFromList={handleRemoveVaultFromList}
                  transitionPhase={vaultEntryTransitionPhase}
                  theme={theme}
                  settings={settings} 
                />
              </div>

              {isFTUXZeroState && (
                <div className="vault-entry-layer vault-entry-layer-thought">
                  {renderFTUXZeroState()}
                </div>
              )}
            </div>
          ) : !vaultPath ? (
            <WelcomeScreen
              onOpenVault={handleWelcomeVaultAction}
              currentVaultPath={vaultPath}
              previouslyOpenedVaults={previouslyOpenedVaults}
              onSwitchVault={handleSwitchVault}
              onRemoveVaultFromList={handleRemoveVaultFromList}
              transitionPhase="idle"
              theme={theme}
              settings={settings}
            />
          ) : isFTUXZeroState ? (
            renderFTUXZeroState()
          ) : (
            <>
              {/* Split Pane System -- replaces the single editor pane */}
              {shouldShowEditorPane && (
                <div
                  style={{
                    flex: hasAuxPane ? `0 0 ${editorPaneWidth}%` : 1,
                    height: "100%",
                    overflow: "hidden",
                    display: "flex",
                    flexDirection: "column",
                    minWidth: 0,
                  }}
                >

                  <SplitPaneContainer
                    paneTree={paneTree}
                    onPaneTreeChange={handlePaneTreeChange}
                    onLayoutChange={setPaneTree}
                    renderContent={renderPaneContent}
                    onNewTab={handleNewNote}
                    onTabClose={closeTab}
                    onTabSelect={handlePaneTabSelect}
                    focusedLeafId={focusedLeafId}
                    onFocusLeaf={handleFocusLeaf}
                  />
                </div>
              )}

              {/* Resizer for Graph/Canvas */}
              {shouldShowPaneResizer && (
                <div className={resizerClass} onMouseDown={startPaneDrag} />
              )}

              {/* Graph View pane (legacy side pane mode) */}
              {showGraph && !activeTabIsGraph && (
                <div
                  style={{
                    flex:
                      graphFullScreen || !shouldShowEditorPane
                        ? 1
                        : `0 0 calc(${100 - editorPaneWidth}% - 4px)`,
                    height: "100%",
                    display: "flex",
                    flexDirection: "column",
                    overflow: "hidden",
                    minWidth: 0,
                  }}
                >
                  {renderGraphShell({
                    onNodeClick: async (
                      linkName: string,
                      heading?: string,
                      notePath?: string,
                    ) => {
                      setViewMode("preview");
                      if (graphFullScreen) {
                        setGraphFullScreen(false);
                      }
                      if (notePath) {
                        await openFile(notePath, "preview");
                        return;
                      }
                      await handleLinkClick(linkName, heading);
                    },
                    onClose: () => setShowGraph(false),
                    isFullScreen: graphFullScreen,
                    localNodePath: activeTab?.path,
                  })}
                </div>
              )}
              {/* Canvas View pane */}
              {showCanvas && (
                <div
                  style={{
                    flex:
                      canvasFullScreen || !shouldShowEditorPane
                        ? 1
                        : `0 0 calc(${100 - editorPaneWidth}% - 4px)`,
                    height: "100%",
                    display: "flex",
                    flexDirection: "column",
                    overflow: "hidden",
                    minWidth: 0,
                  }}
                >
                  <CanvasView
                    onClose={() => setShowCanvas(false)}
                    isFullScreen={canvasFullScreen}
                    onToggleFullScreen={() => setCanvasFullScreen((f) => !f)}
                    theme={theme}
                    vaultPath={vaultPath}
                    fileTree={fileTree}
                    canvasFilePath={canvasFilePath}
                    spaceId={collaborationEngine.activeSpaceId || undefined}
                    onOpenFile={(path) => openFile(path)}
                    onNewCanvas={() => {
                      void handleToggleCanvas();
                    }}
                    onDuplicateCanvas={() => {
                      void handleDuplicateCanvas();
                    }}
                    onSaveCanvasAs={() => {
                      void handleSaveCanvasAs();
                    }}
                    recentCanvasFiles={recentCanvasFiles}
                    onOpenRecentCanvas={(path) => {
                      void openFile(path, "preview");
                    }}
                  />
                </div>
              )}
            </>
          )}
        </div>
      </div>

        {/* Thought Model Panel - independent of graph */}
        {/* Right Sidebar Container */}
        {vaultPath && !isFTUXZeroState && (
          <div
            ref={element => { rightSidebarShellRef.current = element; toolsFloat.attach(element); }}
            className={`right-sidebar-shell studio-panel ${toolsPinned ? "is-pinned" : "is-floating"} ${rightSidebarTab === "outline" ? "is-outline" : ""} ${showRightSidebar ? "is-open" : ""}`}
            aria-label={rightSidebarTab === "ai" ? "Ask Onyx" : "Note tools"}
            onKeyDown={event => { if (event.key === "Escape") { setShowRightSidebar(false); document.querySelector<HTMLElement>('[aria-label="Ask Onyx"].studio-dock-button')?.focus(); } }}
            onPointerDown={() => { if (!toolsPinned) toolsFloat.bringToFront(); }}
            style={toolsPinned ? { width: showRightSidebar ? "var(--right-sidebar-width)" : 0 } : { left: toolsFloat.geometry.x, top: toolsFloat.geometry.y, width: toolsFloat.geometry.width, height: toolsFloat.geometry.height, zIndex: toolsFloat.zIndex }}
            aria-hidden={!showRightSidebar}
            inert={!showRightSidebar}
          >
            {showRightSidebar && toolsPinned && (
              <LibraryResizer right bothPinned={libraryPinned && showSidebar} onWidth={commitToolsWidth} onDrag={startSidebarDrag} />
            )}
            <div
              className="studio-panel-header"
              tabIndex={toolsPinned ? -1 : 0}
              aria-label="Move tools panel; Alt+arrows move, Alt+Shift+arrows resize"
              onKeyDown={toolsFloat.onHeaderKeyDown}
              onPointerDown={event => { if (!toolsPinned) toolsFloat.start(event); }}
            >
              <GripVertical size={16} strokeWidth={1.5} className="studio-panel-grip" aria-hidden="true" />
              {showRightSidebar && <NoteToolsMenu active={rightSidebarTab} select={handleSelectRightTab}
                showUnlinked={settings.backlinksShowUnlinked !== false} plugins={rightPluginViews} />}
              <button type="button" aria-label={toolsPinned ? "Unpin panel" : "Pin panel"} title={toolsPinned ? "Unpin panel" : "Pin panel"} onClick={() => setToolsPinned(value => !value)}>{toolsPinned ? <PinOff size={16} /> : <Pin size={16} />}</button>
              <button type="button" aria-label="Close panel" title="Close panel" onClick={() => setShowRightSidebar(false)}><X size={17} /></button>
            </div>
            {!toolsPinned && <PanelResizeHandles onStart={toolsFloat.start} />}
            <div className="studio-panel-content">
              {renderRightSidebar && (
                <RightSidebar
                  tasks={{ api, drafts, tabs: () => tabsRef.current, ownsVault: () => ownsSelection(selection),
                    saved: (path, content) => {
                      handleContentChangeGlobal(path, content, false);
                      if (collaborationEngine.activeSpaceId) {
                        void collaborationEngine.persistNoteEdit(path, content).then(() => {
                          if (ownsSelection(selection)) syncEngine.triggerPush();
                        }).catch(() => {
                          if (ownsSelection(selection)) showToast("Saved locally. Could not sync the task.", "error");
                        });
                      }
                    } }}
                  visible={showRightSidebar}
                  vaultGeneration={selection.generation}
                  nativeVaultGeneration={selection.nativeGeneration}
                  selectionContext={askContext}
                  onClearSelectionContext={() => setAskContext(null)}
                  activeTab={rightSidebarTab}
                  currentContent={showRightSidebar ? (currentContentPathRef.current === activeTab?.path ? currentContentRef.current : currentContent) : ""}
                  allNoteNames={allNoteNames}
                  handleLinkClick={handleLinkClick}
                  backlinks={backlinks}
                  openFile={openFile}
                  activeFilePath={activeTab?.path || null}
                  activeFileName={activeTab?.name || ""}
                  showUnlinkedMentions={settings.backlinksShowUnlinked !== false}
                  width={rightSidebarWidth}
                  vaultPath={vaultPath}
                  theme={theme}
                  fileTree={fileTree}
                  onClose={handleCloseRightSidebar}
                  rightPluginViews={rightPluginViews}
                  onClosePluginView={handleDetachPluginView}
                />
              )}
            </div>
          </div>
        )}
            </div>
          </div>
        </div>

      {!isFTUXZeroState && !activeTabIsSpaces && folderFromTab(activeTab?.path ?? "") === null && (
        <StatusBar
          activeTab={activeTab || null}
          content={activeTab?.path && currentContentPathRef.current === activeTab.path ? currentContentRef.current : currentContent}
          theme={theme}
          viewMode={viewMode}
          fileTree={fileTree}
          queueStatus={queueStatus}
          pluginStatusBarItems={pluginStatusBarItems}
          vimEnabled={settings.vimMode}
          showEditingMode={settings.showEditingModeStatusBar !== false}
          backlinkCount={backlinks.length}
          syncStatus={syncStatus}
          onRevealFolder={handleRevealFolderInNavigation}
        />
      )}
    </div>

      {exportRequest && vaultPath && <React.Suspense fallback={null}>
        <ExportPreview {...exportRequest} vaultPath={vaultPath} vaultFiles={fileTree}
          close={() => setExportRequest(undefined)} saved={() => showToast("PDF exported", "success")} />
      </React.Suspense>}
      {showDailyCalendar && vaultPath && settings.coreDailyNotes !== false && (
        <React.Suspense fallback={null}>
          <DailyCalendar key={selection.generation} settings={settings} notes={allNoteNames}
            onClose={() => setShowDailyCalendar(false)}
            onOpen={(day, create) => openDailyDate(day, create, () => ownsSelection(selection))} />
        </React.Suspense>
      )}

      {showQuickCapture && vaultPath && (
        <React.Suspense fallback={null}>
          <QuickCapture
            api={api} tree={fileTree} settings={settings} drafts={drafts}
            tabs={() => tabsRef.current} ownsVault={() => ownsSelection(selection)}
            initialText={quote?.text} destination={quote?.path}
            onClose={() => { setShowQuickCapture(false); setQuote(undefined); }}
            onSaved={({ path, content, templateMissing }) => {
              if (content !== undefined) {
                rememberTabContent(path, content);
                if (collaborationEngine.activeSpaceId) {
                  void collaborationEngine.persistNoteEdit(path, content).then(() => {
                    if (ownsSelection(selection)) syncEngine.triggerPush();
                  }).catch(() => {
                    if (ownsSelection(selection)) showToast("Captured locally. Could not sync the note.", "error");
                  });
                }
              }
              showToast(templateMissing ? "Captured without the missing daily note template." : "Captured in " + path, "success");
            }}
          />
        </React.Suspense>
      )}

      {showCommandPalette && (
        <React.Suspense fallback={null}>
          <CommandPalette
            commands={[
              ...commands,
              ...pluginCommands.map(pc => ({
                id: pc.id,
                label: pc.name,
                action: () => {
                  const activeEditor = ooAppRef.current?.workspace.activeEditor;
                  if (pc.editorCallback && activeEditor?.editor) {
                    pc.editorCallback(activeEditor.editor, activeEditor);
                  } else if (pc.editorCheckCallback && activeEditor?.editor) {
                    pc.editorCheckCallback(false, activeEditor.editor, activeEditor);
                  } else if (pc.callback) {
                    pc.callback();
                  } else if (pc.checkCallback) {
                    pc.checkCallback(false);
                  }
                },
                category: pc.pluginId,
              })),
            ]}
            onClose={() => setShowCommandPalette(false)}
          />
        </React.Suspense>
      )}


      {showSettings && (
        <React.Suspense fallback={null}>
          <SettingsPage
            settings={settings}
            onSettingsChange={setSettings}
            onClose={() => {
              setShowSettings(false);
              setSettingsSection("home");
            }}
            initialSection={settingsSection as any}
            commands={[
              ...commands,
              ...pluginCommands.map(pc => ({
                id: pc.id,
                label: pc.name,
                shortcut: pc.hotkeys?.map((hotkey: any) => hotkey.modifiers?.concat(hotkey.key).join("+")).join(", "),
                action: () => {},
                category: pc.pluginId,
              })),
            ]}
            plugins={pluginList}
            pluginSettingTabs={pluginSettingTabs}
            onEnablePlugin={async (id) => { await pluginManagerRef.current?.enablePlugin(id); }}
            onDisablePlugin={async (id) => { await pluginManagerRef.current?.disablePlugin(id); }}
            onRefreshPlugins={async () => {
              await pluginManagerRef.current?.discoverPlugins();
            }}
            onReloadPlugin={async (id) => { await pluginManagerRef.current?.reloadPlugin(id); }}
            onUninstallPlugin={async (id) => {
              const pluginManager = pluginManagerRef.current;
              if (!pluginManager) return false;
              return pluginManager.uninstallPlugin(id);
            }}
            onInstallPlugin={async (repo, id, version) => {
              const pm = pluginManagerRef.current;
              if (!pm) {
                throw new Error('Plugin manager not initialized. Try restarting the app.');
              }
              try {
                const result = await pm.installFromGithubRepo(repo, id, version);
                return result;
              } catch (err: any) {
                console.error('[App] Plugin installation error:', err);
                throw err;
              }
            }}
            vaultPath={vaultPath}
            onManageVaults={() => {
              void handleShowVaultManager();
            }}
            previouslyOpenedVaults={previouslyOpenedVaults}
            onSwitchVault={handleSwitchVault}
            onVaultReconstructed={async (newPath) => {
              await loadVaultData(newPath);
              setShowSettings(false); // Close settings
            }}

          />
        </React.Suspense>
      )}

      {permissionModalData && (
        <PluginPermissionModal
          manifest={permissionModalData.manifest}
          permissions={permissionModalData.permissions}
          onApprove={() => {
            permissionModalData.resolve(true);
            setPermissionModalData(null);
          }}
          onDeny={() => {
            permissionModalData.resolve(false);
            setPermissionModalData(null);
          }}
        />
      )}

      {showTemplateModal && settings.coreTemplates !== false && vaultPath && (
        <React.Suspense fallback={null}>
          <TemplateModal
            key={selection.generation + ":" + activeTabId}
            vaultPath={vaultPath}
            entries={fileTree}
            path={isHostEditableMarkdownPath(activeTab?.path) ? activeTab.path : undefined}
            readerSource={() => activeTab && activeTab.path === currentContentPathRef.current
              ? currentContentRef.current : ""}
            current={() => ownsSelection(selection) && activeTabIdRef.current === activeTabId}
            refresh={refreshFileTree}
            onClose={() => setShowTemplateModal(false)}
            onInsert={handleTemplateInsert}
            currentNoteName={activeTab?.name}
            templatesFolder={settings.templatesFolder}
            dateFormat={settings.templateDateFormat}
            timeFormat={settings.templateTimeFormat}
          />
        </React.Suspense>
      )}

      {moveRequest && vaultPath && moveRequest.owner === selection && (
        <React.Suspense fallback={null}>
          <MovePicker vault={vaultPath} source={moveRequest.path} entries={fileTree}
            exists={path => api.fileExists(path)} current={() => ownsSelection(moveRequest.owner)}
            create={async path => {
              await api.createDirectory(path);
              if (ownsSelection(moveRequest.owner)) await refreshFileTree();
            }}
            move={(from, to) => handleMoveFile(from, to, true)}
            close={() => setMoveRequest(null)} />
        </React.Suspense>
      )}

      {bookmarkDestination && (
        <React.Suspense fallback={null}>
          <BookmarkModal
            path={bookmarkDestination.path}
            target={bookmarkDestination}
            existing={existingBookmark || undefined}
            editing={"id" in bookmarkDestination}
            initialTitle={existingBookmark?.title ?? bookmarkDestination.query ?? getNoteName(bookmarkDestination.path)}
            readNote={isHostEditableMarkdownPath(bookmarkDestination.path)
              ? () => readBookmark(bookmarkDestination.path) : undefined}
            groups={bookmarkGroups}
            onClose={result => {
              setBookmarkTarget(null);
              if (result) saveBookmark(result);
            }}
          />
        </React.Suspense>
      )}

      {groupModalData && (
        <GroupModal
          title={groupModalData.title}
          initialName={groupModalData.initialName}
          initialColor={groupModalData.initialColor}
          onClose={handleGroupModalClose}
        />
      )}

      {modal && (
        <Modal
          type={modal.type}
          title={modal.title}
          message={modal.message}
          defaultValue={modal.defaultValue}
          onClose={(result) => {
            setModal(null);
            modal.onConfirm?.(result);
          }}
        />
      )}

      {collabStatus.state === 'bootstrapping' && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          background: 'rgba(10, 10, 12, 0.75)',
          backdropFilter: 'blur(16px)',
          WebkitBackdropFilter: 'blur(16px)',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 99999,
          color: '#ffffff',
          fontFamily: 'system-ui, -apple-system, sans-serif'
        }}>
          <div style={{
            background: 'rgba(25, 25, 30, 0.85)',
            border: '1px solid rgba(255, 255, 255, 0.08)',
            borderRadius: '16px',
            padding: '40px',
            width: '450px',
            maxWidth: '90%',
            boxShadow: 'none',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            textAlign: 'center'
          }}>
            <div style={{
              width: '48px',
              height: '48px',
              borderRadius: '50%',
              border: '3px solid color-mix(in srgb, var(--color-accent, var(--accent-primary, #3b82f6)) 20%, transparent)',
              borderTopColor: 'var(--color-accent, var(--accent-primary, #3b82f6))',
              animation: 'spin 1s linear infinite',
              marginBottom: '24px'
            }} />
            <h2 style={{ margin: '0 0 8px 0', fontSize: '20px', fontWeight: 600 }}>Reconstructing Vault</h2>
            <p style={{ margin: '0 0 24px 0', fontSize: '14px', color: 'rgba(255, 255, 255, 0.6)', minHeight: '20px' }}>
              {collabStatus.progress.message}
            </p>
            <div style={{
              width: '100%',
              height: '6px',
              background: 'rgba(255, 255, 255, 0.08)',
              borderRadius: '3px',
              overflow: 'hidden',
              marginBottom: '12px'
            }}>
              <div style={{
                height: '100%',
                background: 'var(--color-accent, var(--accent-primary, #3b82f6))',
                width: `${collabStatus.progress.total > 0 ? Math.round((collabStatus.progress.current / collabStatus.progress.total) * 100) : 0}%`,
                transition: 'width 0.2s ease-out',
                borderRadius: '3px'
              }} />
            </div>
            <div style={{ fontSize: '13px', color: 'rgba(255, 255, 255, 0.4)', fontWeight: 500 }}>
              {collabStatus.progress.current} of {collabStatus.progress.total} files
            </div>
          </div>
          <style>{`
            @keyframes spin {
              0% { transform: rotate(0deg); }
              100% { transform: rotate(360deg); }
            }
          `}</style>
        </div>
      )}
      {showVaultManager && (
        <React.Suspense fallback={null}>
          <VaultManager
            currentVaultPath={vaultPath}
            previouslyOpenedVaults={previouslyOpenedVaults}
            theme={theme}
            settings={settings}
            onCreateVault={handleCreateVault}
            onOpenVault={handleOpenVault}
            onSwitchVault={handleSwitchVault}
            onCloseVault={handleCloseVault}
            onRevealVault={(path) => {
              void api.showItemInFolder(path);
            }}
            onCopyVaultId={handleCopyVaultId}
            onRenameVault={handleRenameVault}
            onMoveVault={handleMoveVault}
            onRemoveVaultFromList={handleRemoveVaultFromList}
            onClose={() => setShowVaultManager(false)}
          />
        </React.Suspense>
      )}
      {toast && <Toast notification={toast} onDismiss={dismissToast} />}
    </DragCtx.Provider>
    </DraftContext.Provider>
  );
}
