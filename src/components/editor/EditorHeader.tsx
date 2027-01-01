import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import "../layout/noteMenu.css";
import {
  BookOpen,
  Bookmark,
  Check,
  CirclePlus,
  Clipboard,
  Code2,
  Copy,
  ExternalLink,
  FileDown,
  FolderInput,
  FolderOpen,
  GitMerge,
  History,
  Lightbulb,
  Link,
  MoreVertical,
  PanelBottomOpen,
  PanelRightOpen,
  PenLine,
  Pencil,
  Replace,
  Search,
  SplitSquareHorizontal,
  SplitSquareVertical,
  Trash2,
  FileText,
  type LucideIcon,
} from "lucide-react";
import { ViewMode } from "../../types";

interface EditorHeaderProps {
  filePath: string;
  viewMode: ViewMode;
  onViewModeChange: (mode: ViewMode) => void;
  onToggleInsight?: () => void;
  activeEditors?: any[];
  onToggleBacklinks?: () => void;
  onSplitRight?: () => void;
  onSplitDown?: () => void;
  onOpenInNewWindow?: () => void;
  onRename?: () => void;
  onMoveFile?: () => void;
  onBookmark?: () => void;
  onMergeFile?: () => void;
  onAddProperty?: () => void;
  onExportPdf?: () => void;
  onFind?: () => void;
  onReplace?: () => void;
  onCopyRelativePath?: () => void;
  onCopyAbsolutePath?: () => void;
  onOpenVersionHistory?: () => void;
  onOpenLinkedView?: () => void;
  onOpenInDefaultApp?: () => void;
  onShowInSystemExplorer?: () => void;
  onRevealInNavigation?: () => void;
  onDeleteFile?: () => void;
  canCopyAbsolutePath?: boolean;
  showFormattingToolbar?: boolean;
  modifiedAt?: number | null;
  createdAt?: number | null;
  isFocused?: boolean;
}

const editorChromeClass =
  "onyx-note-chrome flex shrink-0 flex-col border-b border-[var(--divider-color)] bg-[var(--bg-primary)]";
const editorHeaderClass =
  "flex h-10 min-h-10 select-none items-center justify-between bg-[var(--bg-primary)] px-4";
const editorHeaderSideClass = "flex flex-[0_0_auto] items-center gap-1.5";
const editorHeaderRightClass = `${editorHeaderSideClass} justify-end`;
const editorHeaderCenterClass =
  "flex min-w-0 flex-1 justify-center overflow-hidden px-4";
const breadcrumbsClass =
  "flex min-w-0 items-center overflow-hidden text-ellipsis whitespace-nowrap text-[12.5px] text-[var(--text-muted)]";
const breadcrumbPartClass =
  "max-w-[150px] cursor-pointer overflow-hidden text-ellipsis whitespace-nowrap transition-colors duration-150 hover:text-[var(--text-secondary)]";
const activeBreadcrumbPartClass =
  "max-w-[250px] font-medium text-[var(--text-secondary)]";
const breadcrumbSeparatorClass = "mx-1 shrink-0 opacity-50";
const editorHeaderBtnClass =
  "flex h-8 min-w-8 cursor-pointer items-center justify-center rounded-[6px] border-0 bg-transparent px-2 text-[var(--text-muted)] transition-all duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]";
const insightBtnClass =
  "h-8 gap-1.5 py-0 pl-2 pr-2 text-[13px] text-[var(--text-secondary)]";
const menuWidth = 244;
const menuSeparatorClass = "mx-2 my-1 h-px bg-[var(--border-subtle)]";

const noteTitleBandClass =
  "flex items-start gap-3 px-8 pt-6 pb-2 bg-[var(--bg-primary)]";
const noteIconBadgeClass =
  "flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--bg-secondary)] text-[var(--text-secondary)] shadow-[inset_0_0_0_1px_var(--border-subtle)]";
const noteTitleTextClass =
  "m-0 text-[1.65rem] font-semibold leading-tight tracking-[-0.01em] text-[var(--text-primary)]";
const noteMetaClass =
  "mt-1 text-[12.5px] text-[var(--text-muted)]";

function formatMetaDate(ts?: number | null): string | null {
  if (!ts) return null;
  try {
    return new Date(ts).toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  } catch {
    return null;
  }
}

export function EditorHeader({
  filePath,
  viewMode,
  onViewModeChange,
  onToggleInsight,
  onToggleBacklinks,
  onSplitRight,
  onSplitDown,
  onOpenInNewWindow,
  onRename,
  onMoveFile,
  onBookmark,
  onMergeFile,
  onAddProperty,
  onExportPdf,
  onFind,
  onReplace,
  onCopyRelativePath,
  onCopyAbsolutePath,
  onOpenVersionHistory,
  onOpenLinkedView,
  onOpenInDefaultApp,
  onShowInSystemExplorer,
  onRevealInNavigation,
  onDeleteFile,
  canCopyAbsolutePath,
  showFormattingToolbar = true,
  modifiedAt,
  createdAt,
  isFocused,
}: EditorHeaderProps) {
  const [menuPosition, setMenuPosition] = useState<{ x: number; y: number } | null>(null);

  const chromeRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);

  function dismiss() {
    setMenuPosition(null);
    if (opener.current?.isConnected) opener.current.focus({ preventScroll: true });
  }

  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!menuPosition || !menu) return;
    const place = () => {
      const rect = opener.current?.getBoundingClientRect();
      const x = rect?.width ? rect.right : menuPosition.x;
      const y = rect?.height ? rect.bottom : menuPosition.y;
      const width = Math.min(menuWidth, window.innerWidth - 16);
      menu.style.left = Math.max(8, Math.min(window.innerWidth - 8, x) - width) + "px";
      menu.style.top = Math.max(8, Math.min(y + 4, window.innerHeight - menu.offsetHeight - 8)) + "px";
    };
    place();
    menu.querySelector<HTMLElement>("button:enabled")?.focus({ preventScroll: true });
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [menuPosition]);

  function handleMenuKeys(event: React.KeyboardEvent<HTMLDivElement>) {
    event.stopPropagation();
    if (event.key === "Escape" || event.key === "Tab") {
      event.preventDefault();
      dismiss();
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:enabled"));
    const index = items.findIndex(item => item === document.activeElement);
    const step = event.key === "ArrowUp" ? -1 : 1;
    const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 :
      (index + step + items.length) % items.length;
    items[next]?.focus();
  }

  useEffect(() => {
    const handleFormat = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (!isFocused || detail?.command !== "more") return;
      opener.current = document.querySelector<HTMLElement>('[aria-label="Document menu"]');
      const rect = opener.current?.getBoundingClientRect();
      setMenuPosition(detail.anchor ?? { x: rect?.right ?? window.innerWidth - 20, y: rect?.bottom ?? 51 });
    };
    document.addEventListener("editor:format", handleFormat);
    return () => document.removeEventListener("editor:format", handleFormat);
  }, [isFocused]);

  const pathParts = filePath.split("/").filter(Boolean);
  const fileName =
    filePath === "__new_tab__"
      ? "New tab"
      : pathParts.pop()?.replace(/\.md$/, "") || "";
  const isReadingView = viewMode === "preview";
  const isSpecial = filePath === "__new_tab__" || filePath.startsWith("__");


  const runAction = (action?: () => void) => {
    if (!action) return;
    dismiss();
    action();
  };

  const renderItem = (
    label: string,
    Icon: LucideIcon,
    action?: () => void,
    options: { danger?: boolean; disabled?: boolean; checked?: boolean } = {},
  ) => (
    <button
      type="button"
      role={options.checked === undefined ? "menuitem" : "menuitemcheckbox"}
      aria-checked={options.checked}
      tabIndex={-1}
      className={options.danger ? "destructive" : undefined}
      onClick={() => runAction(action)}
      disabled={options.disabled || !action}
    >
      <Icon size={16} strokeWidth={1.65} aria-hidden />
      <span>{label}</span>
      {options.checked && <Check size={15} strokeWidth={1.8} aria-hidden />}
    </button>
  );

  const createdLabel = formatMetaDate(createdAt);
  const modifiedLabel = formatMetaDate(modifiedAt);

  return (
    <div ref={chromeRef} className={`${editorChromeClass} studio-editor-chrome`}>
      <div className={editorHeaderClass}>
        <div className={editorHeaderCenterClass}>
          {!isSpecial && (
            <span className="max-w-full overflow-hidden text-ellipsis whitespace-nowrap px-2 text-[13px] font-medium text-[var(--text-secondary)]">
              {fileName}
            </span>
          )}
        </div>

        <div className={editorHeaderRightClass}>
          <button type="button" className={editorHeaderBtnClass} title="Note actions" aria-label="Note actions" aria-haspopup="menu"
            aria-expanded={!!menuPosition}
            onClick={event => {
              opener.current = event.currentTarget;
              const rect = event.currentTarget.getBoundingClientRect();
              setMenuPosition({ x: rect.right, y: rect.bottom });
            }}
          ><MoreVertical size={16} /></button>
          <button
            className={editorHeaderBtnClass}
            onClick={() =>
              onViewModeChange(viewMode === "editor" ? "preview" : "editor")
            }
            aria-label={viewMode === "editor" ? "Reading view" : "Editing view"}
            title={viewMode === "editor" ? "Reading view" : "Editing view"}
          >
            {viewMode === "editor" ? (
              <BookOpen size={16} strokeWidth={1.5} />
            ) : (
              <PenLine size={16} strokeWidth={1.5} />
            )}
          </button>
        </div>
      </div>



      {menuPosition && createPortal(
        <div
          className="note-menu-backdrop"
          onClick={dismiss}
          onContextMenu={(event) => {
            event.preventDefault();
            dismiss();
          }}
        >
          <div
            ref={menuRef}
            className="note-menu studio-document-menu"
            style={{ width: "min(" + menuWidth + "px, 100vw - 16px)" }}
            role="menu"
            aria-label="Document actions"
            onKeyDown={handleMenuKeys}
            onClick={(event) => event.stopPropagation()}
          >
            {renderItem("Backlinks in document", Link, onToggleBacklinks)}
            {renderItem("Note insights", Lightbulb, onToggleInsight)}
            {renderItem(
              "Reading view",
              BookOpen,
              () => onViewModeChange(isReadingView ? "editor" : "preview"),
              { checked: isReadingView },
            )}
            <div className={menuSeparatorClass} />
            {renderItem("Split right", SplitSquareHorizontal, onSplitRight)}
            {renderItem("Split down", SplitSquareVertical, onSplitDown)}
            <div className={menuSeparatorClass} />
            {renderItem("Rename...", Pencil, onRename)}
            {renderItem("Move file to...", FolderInput, onMoveFile)}
            {renderItem("Bookmark...", Bookmark, onBookmark)}
            {onOpenVersionHistory && renderItem("Note history", History, onOpenVersionHistory)}
            {renderItem("Export to PDF...", FileDown, onExportPdf)}
            <div className={menuSeparatorClass} />
            {renderItem("Find...", Search, onFind)}
            {renderItem("Replace...", Replace, onReplace)}
            <div className={menuSeparatorClass} />
            {renderItem("Copy relative path", Copy, onCopyRelativePath)}
            {renderItem("Copy absolute path", Clipboard, onCopyAbsolutePath, { disabled: !canCopyAbsolutePath })}
            <div className={menuSeparatorClass} />
            {renderItem("Open in default app", ExternalLink, onOpenInDefaultApp)}
            {renderItem("Show in system explorer", FolderOpen, onShowInSystemExplorer)}
            {renderItem("Reveal file in navigation", PanelBottomOpen, onRevealInNavigation)}
            <div className={menuSeparatorClass} />
            {renderItem("Delete file", Trash2, onDeleteFile, { danger: true })}
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}
