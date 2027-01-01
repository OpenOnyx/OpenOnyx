/**
 * Editor - Main Markdown Editing Component
 *
 * Features:
 * - CodeMirror 6 for the editor with markdown syntax highlighting
 * - Live markdown preview using the `marked` library
 * - Split view showing both editor and preview
 * - Tab management for multiple open notes
 * - Wiki-link [[link]] support in both editor and preview
 * - Link autocomplete when typing [[
 */

import { positionAdjacentPopover, positionSelectionPopover } from "../../utils/selectionPopover";
import { extractMarkdownHeadings } from "../../utils/markdownHeadings";
import { replaceSource, sourceDocument, sourceString } from "../../utils/sourceFormat";
import { NoteSnapshot, type BoundedTextCache } from "../../utils/boundedTextCache";
import { attachNoteWheel } from "../../utils/noteWheel";
import { plainRunStart, plainTailStart } from "../../utils/paragraphEdit";
import { createEditorScrollTracker, restoreEditorScroll } from "../../utils/editorScroll";
import { caretMotion } from "../../editor/caretMotion";
import { recordFocusEdit } from "../focus/focusActivity";
import { writingParagraph } from "../focus/writingParagraph";
import { NoteReferences, noteReferencesField } from "./NoteReferences";
import { takeAdjacentHeading } from "../../utils/adjacentHeading";
import { SEARCH_PASSAGE_EVENT, searchPassage, takeSearchPassage } from "../../utils/searchPassage";
import { LinkPreview } from "../panels/LinkPreview";
import { formatSlashCompletion } from "../../editor/formatSlashCompletion";
import { FormattingToolbar } from "../layout/FormattingToolbar";
import React, { useEffect, useRef, useCallback, useState, useMemo, useDeferredValue } from "react";
import { createPortal } from "react-dom";
import { X, Lightbulb, BookOpen, Pen, RefreshCw, Sparkles, MessageSquare } from "lucide-react";
import {
  commentExtension,
  setCommentsEffect,
  setPendingCommentEffect,
  setActiveCommentEffect,
  commentStateField,
} from "./commentExtension";
import { EditorCommentsLayer } from "./EditorCommentsLayer";
import {
  getCommentsSync,
  loadComments,
  addComment,
  deleteComment,
  updateComment,
  resolveComment,
  addReply,
  subscribeToComments,
} from "../../utils/commentsStore";
import type { NoteComment, PendingComment } from "../../types/comments";
import { normalizeCommentAnchors, resolveCommentSourceRange } from "../../utils/comment-anchors";
import { estimatePreviewSourceOffset, resolveInlineAISelection } from "../../utils/inline-ai-selection";
import { computeInlineAIDiff, getInlineAIReviewSegments } from "../../utils/inline-ai-diff";
import { cleanInlineAIResponse } from "../../utils/inline-ai-response";
import { editTable, type TableCommand } from "../../editor/tableCommands";
import { installTableTools, removeTableTools } from "./tableTools";
import { TableWorkspace } from "./TableWorkspace";
import { InlineNoteProperties } from "./InlineNoteProperties";
import { propertyHeader, propertyLayout } from "./notePropertySource";
import { propertyExtension, propertyWidget } from "./propertyWidget";
import { replaceTableCell, splitTableRow, tableLineChange } from "../../utils/markdown-table-boundaries";
import { Compartment, EditorState, Transaction, StateEffect, StateField, EditorSelection, type Range as CMRange, type Text } from "@codemirror/state";
import {
  EditorView,
  drawSelection,
  keymap,
  lineNumbers,
  ViewUpdate,
  Decoration,
  DecorationSet,
  ViewPlugin,
  WidgetType,
  Command,
} from "@codemirror/view";
import {
  defaultKeymap,
  history,
  historyKeymap,
  undo,
  isolateHistory,
  indentWithTab,
} from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import { closeBrackets } from "@codemirror/autocomplete";
import { search, highlightSelectionMatches } from "@codemirror/search";
import { codeHover, CodeToolsWidget, isCodeFolded } from "./codeTools";
import { codeLanguage } from "./codeLanguages";
import { codeDisplays } from "./codeFence";
import { CodeWorkspace } from "./CodeWorkspace";
import { codeFolding, foldedRanges, syntaxHighlighting, HighlightStyle, syntaxTree } from "@codemirror/language";
import { tags as t } from "@lezer/highlight";
import { Tab, ViewMode } from "../../types";
import { MediaInspector } from "./MediaInspector";
import { attachmentCard, mediaActions, captionElement, requestMedia } from "./mediaControls";
import { assetKind, assetPath, presentation, reviseImage, type ImageAlignment } from "./mediaSource";
import { ImageViewer, type ImageGallery } from "./ImageViewer";
import { NoteLocation, noteLocation } from "./NoteLocation";
import { ReadingAppearance } from "./ReadingAppearance";
import { ReadingGuide } from "./ReadingGuide";
import { MarkdownPreview } from "./MarkdownPreview";
import { PreviewErrorBoundary } from "./PreviewErrorBoundary";
import { Marked, marked } from "marked";
import { sanitizePreviewHtml } from "../../utils/previewSanitize";
import { defaultCalloutTitle, presentCallout } from "./calloutPresentation";
import { loadMarkdownMath } from "../../utils/loadMarkdownMath";
import { observeEditorGutterAlignment } from "../../utils/editorGutterAlignment";
import { noteDockMargins } from "../../utils/noteDockMargins";
import { SearchReplace } from "./SearchReplace";
import { getDisplayDomain } from "../../utils/urlHelper";
import {
  Editor as ObsidianEditor,
  MarkdownView,
  Menu,
  TFile,
  editorEditorField,
  editorInfoField,
  editorLivePreviewField,
  setEditorEditorEffect,
  setEditorInfoEffect,
  setEditorLivePreviewEffect,
} from "../../lib/obsidian-api";
import { getAPI } from "../../utils/api";
import { atxLevel, headingLabel, formatSelectionBlock, headingAlignment } from "../../editor/selectionBlocks";
import {
  linkAutocomplete,
  linkAutocompleteTheme,
  setAvailableNotes,
} from "../../utils/linkAutocomplete";
import { headingFold, foldTheme } from "../../utils/headingFold";
import { formatShortImageSrc, imageCoverPosition, resolveVaultImageSrc } from "../../utils/resolveImageSrc";
import { getWarmedImageSize, recordWarmedImageSize, warmNoteImages } from "../../utils/mediaWarmup";
import { vimCompartment, toggleVimMode } from "../../editor/vimExtension";
import { type LinkType } from "../ai/SuggestionBanner";
import type { EnrichedSuggestion } from "../../utils/suggestion-enrichment";
import type { CollabOperation, CursorPresence } from "../../utils/collabOperations";
import { extractOperations } from "../../utils/collabOperations";
import { remoteCursorsExtension, setCursorsEffect } from "../../utils/remoteCursorsPlugin";
import { authManager } from "../../lib/auth";
import { loadAIConfig, loadSettingsAsync, getBaseUrl, getProviderHeaders, parseProviderError, fetchProvider } from "../../utils/ai-settings";
import type { AppSettings } from "../settings/SettingsPage";

const validPluginEditorExtensionCache = new WeakMap<object, boolean>();
const invalidPluginEditorExtensions = new Set<any>();

type PluginEditorExtensionEntry = {
  pluginId?: string;
  extension: any;
};

const codeMirrorPluginExceptionSink = EditorView.exceptionSink.of((exception) => {
  console.warn("[CodeMirror Plugin Error]", exception);
});

const pluginExtensionValidationDoc = [
  "# Heading",
  "",
  "- [ ] Task item",
  "",
  "| Name | Value |",
  "| --- | --- |",
  "| A | B |",
  "",
  "```",
  "code",
  "```",
  "",
  "[[Link]] #tag",
].join("\n");

function isPluginEditorExtensionUsable(extension: any, pluginId?: string): boolean {
  if (!extension) return false;
  if (typeof extension === "object" || typeof extension === "function") {
    const cached = validPluginEditorExtensionCache.get(extension);
    if (cached !== undefined) return cached;
  } else if (invalidPluginEditorExtensions.has(extension)) {
    return false;
  }

  try {
    let validationException: unknown = null;
    const state = EditorState.create({
      doc: pluginExtensionValidationDoc,
      extensions: [
        EditorView.exceptionSink.of((exception) => {
          validationException = exception;
        }),
        editorInfoField,
        editorEditorField,
        editorLivePreviewField,
        markdown(),
        EditorView.lineWrapping,
        extension,
      ],
    });
    if (typeof document !== "undefined") {
      const parent = document.createElement("div");
      const view = new EditorView({ state, parent });
      view.destroy();
      parent.remove();
    }
    if (validationException) throw validationException;
    if (typeof extension === "object" || typeof extension === "function") {
      validPluginEditorExtensionCache.set(extension, true);
    }
    return true;
  } catch (error) {
    if (typeof extension === "object" || typeof extension === "function") {
      validPluginEditorExtensionCache.set(extension, false);
    } else {
      invalidPluginEditorExtensions.add(extension);
    }
    const owner = pluginId ? ` from ${pluginId}` : "";
    console.warn(`[PluginSystem] Skipping incompatible CodeMirror extension${owner}`, error);
    return false;
  }
}

function getPluginEditorExtensionEntries(): PluginEditorExtensionEntry[] {
  const entries = (window as any).__oo_editor_extension_entries;
  if (Array.isArray(entries)) {
    return entries.filter((entry) => entry && "extension" in entry);
  }

  const extensions = (window as any).__oo_editor_extensions;
  if (!Array.isArray(extensions)) return [];
  return extensions.map((extension) => ({ extension }));
}

function getSafePluginEditorExtensions(): any[] {
  return getPluginEditorExtensionEntries()
    .filter(({ extension, pluginId }) => isPluginEditorExtensionUsable(extension, pluginId))
    .map(({ extension }) => extension);
}

function setWritableViewProperty(view: any, key: string, value: unknown): void {
  for (let target = view; target; target = Object.getPrototypeOf(target)) {
    const descriptor = Object.getOwnPropertyDescriptor(target, key);
    if (!descriptor) continue;
    if (!descriptor.writable && !descriptor.set) return;
    break;
  }
  view[key] = value;
}

const resizerClass =
  "resizer relative z-10 w-1 shrink-0 cursor-ew-resize bg-transparent transition-colors duration-100 after:absolute after:inset-y-0 after:left-px after:w-0.5 after:bg-[var(--divider-color)] after:opacity-100 hover:after:left-0.5 hover:after:w-[3px] hover:after:bg-[var(--interactive-accent)] active:after:left-0.5 active:after:w-[3px] active:after:bg-[var(--interactive-accent)]";
const inlineAiToolbarClass =
  "inline-ai-toolbar flex min-w-[480px] flex-col overflow-hidden rounded-[var(--radius-md)] border border-[var(--border-medium)] bg-[var(--bg-secondary)] p-0 shadow-none transition-all duration-150";
const inlineAiButtonsRowClass = "flex w-full items-center";
const inlineAiButtonsRowPromptClass =
  "border-b border-[var(--border-subtle)]";
const inlineAiButtonClass =
  "inline-ai-btn flex flex-1 cursor-pointer items-center justify-center rounded-none border-0 bg-transparent px-3.5 py-2.5 text-center text-[12.5px] font-semibold text-[var(--text-secondary)] transition-all duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] [&:not(:last-child)]:border-r [&:not(:last-child)]:border-[var(--border-subtle)]";
const inlineAiButtonActiveClass =
  "bg-[var(--bg-active)] text-[var(--text-primary)]";
const inlineAiPromptRowClass =
  "flex w-full items-center gap-2 bg-[var(--bg-primary)] px-2.5 py-2";
const inlineAiPromptInputClass =
  "inline-ai-prompt-input flex-1 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-2.5 py-[7px] text-[12.5px] text-[var(--text-primary)] outline-none transition-all duration-150 placeholder:text-[var(--text-muted)] focus:border-[var(--accent-primary)] focus:bg-[var(--bg-primary)]";
const inlineAiPromptSubmitClass =
  "inline-ai-prompt-submit cursor-pointer rounded-[var(--radius-sm)] border-0 bg-[var(--accent-primary)] px-3.5 py-[7px] text-xs font-semibold text-[var(--text-on-accent)] transition-all duration-150 hover:bg-[var(--accent-secondary)] disabled:cursor-not-allowed disabled:bg-[var(--bg-active)] disabled:text-[var(--text-muted)]";
const inlineAiLoadingClass =
  "inline-ai-toolbar flex min-w-[200px] items-center justify-center rounded-[var(--radius-md)] border border-[var(--border-medium)] bg-[var(--bg-secondary)] px-5 py-2.5 text-[12.5px] text-[var(--text-secondary)]";
const inlineAiExplanationClass =
  "flex w-[340px] flex-col overflow-hidden rounded-md border border-[var(--border-strong)] bg-[var(--color-base-25)] shadow-none backdrop-blur-xl";
const inlineAiExplanationHeaderClass =
  "flex items-center justify-between border-b border-[var(--border-strong)] bg-[var(--bg-hover)] px-3 py-2 text-[11px] font-semibold text-[var(--text-primary)]";
const inlineAiExplanationCloseClass =
  "flex cursor-pointer rounded border-0 bg-transparent p-0.5 text-[var(--text-muted)] transition-all duration-150 hover:bg-[var(--bg-active)] hover:text-[var(--text-primary)]";
const inlineAiExplanationBodyClass =
  "max-h-[200px] overflow-y-auto p-3 text-[11px] leading-normal text-[var(--text-secondary)]";
const inlineAiDecisionFooterClass =
  "absolute bottom-4 right-4 z-[5100] flex items-center gap-2 rounded-[var(--radius-md)] border border-[var(--border-medium)] bg-[var(--bg-secondary)] px-2.5 py-2 shadow-none";
const inlineAiDecisionButtonClass =
  "cursor-pointer rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-transparent px-3 py-1.5 text-[12px] font-semibold text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]";
const inlineAiDecisionAcceptClass =
  "border-transparent bg-[var(--accent-primary)] text-[var(--text-on-accent)] hover:bg-[var(--accent-secondary)] hover:text-[var(--text-on-accent)]";
const editorAnnotationClass =
  "mx-[clamp(24px,5vw,72px)] my-4 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-5 py-4 shadow-none";
const editorAnnotationHeaderClass =
  "mb-2 flex items-center justify-between";
const editorAnnotationTitleClass =
  "flex items-center text-[13px] font-semibold uppercase tracking-[0.05em] text-[var(--text-primary)]";
const editorAnnotationActionsClass = "flex items-center gap-2";
const editorAnnotationIconBtnClass =
  "flex cursor-pointer items-center justify-center rounded border-0 bg-transparent p-1 text-[var(--text-muted)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]";
const editorAnnotationTextClass =
  "text-sm leading-normal text-[var(--text-secondary)]";
const editorAnnotationLoadingClass =
  "flex items-center gap-2 text-[13px] text-[var(--text-muted)]";
const editorAnnotationEmptyClass =
  "flex flex-col items-start gap-2";
const editorAnnotationEmptyTextClass =
  "text-[13px] text-[var(--text-muted)]";
const editorAnnotationGenerateClass =
  "flex cursor-pointer items-center gap-1.5 rounded border-0 bg-[var(--accent-color,#3b82f6)] px-3 py-1.5 text-xs font-medium text-white";
const editorContainerClass =
  "editor-container relative flex min-h-0 flex-1 flex-row overflow-hidden";

interface CachedEditorState {
  state: EditorState;
  settings?: AppSettings;
  readOnly: boolean;
}

interface CachedEditorView {
  view: EditorView;
  editor: ObsidianEditor;
  settings?: AppSettings;
  readOnly: boolean;
  dispose: () => void;
}

interface MarkdownEditorBinding {
  _editor: ObsidianEditor | null;
  editor: ObsidianEditor | null;
}

function releaseMarkdownEditor(view: MarkdownEditorBinding | null, editor: ObsidianEditor) {
  // The public editor and sourceMode getters can fall back to the workspace's active editor.
  if (view?._editor === editor) view.editor = null;
}

interface EditorProps {
  vaultName?: string;
  locationPath?: string;
  vaultGeneration?: number;
  tabs: Tab[];
  availableNotes?: { name: string; path: string }[];
  activeTabId: string;
  documentPath?: string;
  sourceCache?: Pick<BoundedTextCache, "matchesSource">;
  content: string;
  viewMode: ViewMode;
  specialContent?: React.ReactNode;
  onAdjustFontSize: (
    delta: number,
    scope: "both" | "editor" | "preview",
  ) => void;
  onTabSelect: (id: string) => void;
  onTabClose: (id: string) => void;
  onLocalDocumentChange?: (content: NoteSnapshot, isUserEdit: true, path: string) => void;
  onContentChange: (content: string, isUserEdit?: boolean, path?: string) => void;
  onViewModeChange: (mode: ViewMode) => void;
  onLinkClick: (linkName: string, heading?: string) => void;
  onGetNoteContent?: (noteName: string) => string | null;
  onImagePaste?: (file: File) => Promise<string | null>;
  // Inline suggestions (from embedding similarity)
  suggestions?: EnrichedSuggestion[];
  nextStepSuggestions?: EnrichedSuggestion[];
  onAcceptSuggestion?: (path: string, linkType: LinkType) => void;
  onRejectSuggestion?: (path: string) => void;
  onOpenNote?: (path: string) => void;
  onOpenOriginal?: (path: string) => void;
  onRevealMedia?: (path: string) => void;
  onMediaError?: (message: string, type: "error") => void;
  // Inline annotation
  annotation?: string | null;
  showInsight?: boolean;
  onToggleInsight?: (show: boolean) => void;
  theme?: string;
  settings?: AppSettings;
  // Collaboration: operation-based sync
  onCollabOperations?: (ops: CollabOperation[]) => void;
  onCursorChange?: (cursor: { from: number; to: number }) => void;
  remoteCursors?: CursorPresence[];
  /** The local client ID, used to tag extracted operations. */
  localClientId?: string;
  /** Called when the CodeMirror EditorView is created or destroyed. */
  onEditorViewReady?: (view: import("@codemirror/view").EditorView | null, path?: string) => void;
  getViewState?: (path: string) => { scroll?: number; cursor?: number } | undefined;
  onViewStateChange?: (path: string, state: { scroll?: number; cursor?: number }) => void;
  readOnly?: boolean;
  disableInlineAI?: boolean;
  onGenerateInsight?: () => void;
  isGeneratingInsight?: boolean;
  isFocused?: boolean;
  /**
   * When provided, the editor uses Yjs CRDT collaboration instead of the legacy
   * operation-based system. This Extension array should contain the output of
   * yCollab() and yUndoManagerKeymap from y-codemirror.next.
   * When set, history() and remoteCursorsExtension() are omitted, and
   * extractOperations / onCollabOperations are not called.
   */
  yCollabExtension?: import("@codemirror/state").Extension;
}

function getEditorSettingsExtensions(settings?: AppSettings) {
  return [
    settings?.focusTimer?.layout === "writing" ? writingParagraph : [],
    settings?.showLineNumbers ? lineNumbers() : [],
    settings?.wordWrap !== false ? EditorView.lineWrapping : [],
    EditorState.tabSize.of(settings?.tabSize ?? 2),
    EditorView.contentAttributes.of({
      dir: settings?.rightToLeft ? "rtl" : "ltr",
    }),
    EditorView.theme({
      ".cm-scroller": {
        overflowX: settings?.wordWrap === false ? "auto" : "hidden",
      },
      ".cm-line": {
        boxShadow: "none",
        borderInlineStart:
          settings?.indentationGuides === true
            ? "1px solid var(--indentation-guide-color, var(--border-subtle))"
            : "none",
      },
    }),
  ];
}

const toggleFormat = (marker: string): Command => {
  return (view: EditorView) => {
    const { state, dispatch } = view;
    if (state.readOnly) return false;

    const changes = state.changeByRange((range) => {
      const { from, to } = range;
      if (from === to) {
        return {
          changes: { from, to, insert: `${marker}${marker}` },
          range: EditorSelection.range(from + marker.length, from + marker.length),
        };
      }

      const selectedText = state.doc.sliceString(from, to);
      const prefix = state.doc.sliceString(Math.max(0, from - marker.length), from);
      const suffix = state.doc.sliceString(to, Math.min(state.doc.length, to + marker.length));

      if (prefix === marker && suffix === marker) {
        return {
          changes: [
            { from: from - marker.length, to: from, insert: "" },
            { from: to, to: to + marker.length, insert: "" },
          ],
          range: EditorSelection.range(from - marker.length, to - marker.length),
        };
      } else if (selectedText.startsWith(marker) && selectedText.endsWith(marker)) {
        return {
          changes: { from, to, insert: selectedText.slice(marker.length, -marker.length) },
          range: EditorSelection.range(from, to - marker.length * 2),
        };
      } else {
        return {
          changes: { from, to, insert: `${marker}${selectedText}${marker}` },
          range: EditorSelection.range(from + marker.length, to + marker.length),
        };
      }
    });

    dispatch(state.update(changes, { scrollIntoView: true, userEvent: "input.format" }));
    return true;
  };
};

const toggleBold = toggleFormat("**");
const toggleItalic = toggleFormat("*");
const toggleCode = toggleFormat("`");
const toggleStrikethrough = toggleFormat("~~");

const handleBackspace = (view: EditorView): boolean => {
  const { state, dispatch } = view;
  if (state.readOnly) return false;

  let changes: { from: number; to: number; insert: string }[] = [];
  let selectionUpdated = false;

  const newRanges = state.selection.ranges.map((range) => {
    if (!range.empty) {
      return range;
    }
    const pos = range.head;
    const line = state.doc.lineAt(pos);

    if (!line.text.includes("![")) return range;
    const regex = new RegExp(MARKDOWN_IMAGE_GLOBAL_REGEX.source, "g");
    let match: RegExpExecArray | null;
    while ((match = regex.exec(line.text)) !== null) {
      const from = line.from + match.index;
      const to = from + match[0].length;

      if (pos === to) {
        changes.push({ from, to, insert: "" });
        selectionUpdated = true;
        return EditorSelection.cursor(from);
      }
    }
    return range;
  });

  if (selectionUpdated) {
    dispatch(state.update({
      changes,
      selection: EditorSelection.create(newRanges),
      userEvent: "delete.backward"
    }));
    return true;
  }

  return false;
};

const handleDelete = (view: EditorView): boolean => {
  const { state, dispatch } = view;
  if (state.readOnly) return false;

  let changes: { from: number; to: number; insert: string }[] = [];
  let selectionUpdated = false;

  const newRanges = state.selection.ranges.map((range) => {
    if (!range.empty) {
      return range;
    }
    const pos = range.head;
    const line = state.doc.lineAt(pos);

    if (!line.text.includes("![")) return range;
    const regex = new RegExp(MARKDOWN_IMAGE_GLOBAL_REGEX.source, "g");
    let match: RegExpExecArray | null;
    while ((match = regex.exec(line.text)) !== null) {
      const from = line.from + match.index;
      const to = from + match[0].length;

      if (pos === from) {
        changes.push({ from, to, insert: "" });
        selectionUpdated = true;
        return EditorSelection.cursor(from);
      }
    }
    return range;
  });

  if (selectionUpdated) {
    dispatch(state.update({
      changes,
      selection: EditorSelection.create(newRanges),
      userEvent: "delete.forward"
    }));
    return true;
  }

  return false;
};

// The visible end of an underlined heading can be just before its hidden </u>.
// Keep the tags paired when splitting the text, and leave source mode and code alone.
function enterUnderlinedHeading(view: EditorView): boolean {
  const { state } = view;
  if (state.readOnly || state.selection.ranges.length !== 1 || !state.selection.main.empty) return false;
  const { head } = state.selection.main;
  const line = state.doc.lineAt(head);
  if (!/^ {0,3}(?:<u>)?#{1,6}\s/.test(line.text)) return false;
  for (let node = syntaxTree(state).resolve(head, -1); node.parent; node = node.parent) {
    if (node.name === "FencedCode" || node.name === "CodeBlock" || node.name === "InlineCode") return false;
  }
  const suffix = line.text.match(headingAlignment);
  if (suffix && head >= line.to - suffix[0].length && head < line.to && atxLevel(state, head)) {
    view.dispatch({ changes: { from: line.to, insert: "\n" }, selection: { anchor: line.to + 1 }, scrollIntoView: true, userEvent: "input.type" });
    return true;
  }
  for (const match of line.text.matchAll(/<u>([^<]+)<\/u>/g)) {
    const start = line.from + match.index! + 3;
    const end = start + match[1].length;
    if (head < start || head > end) continue;
    let hidden = false;
    for (const ranges of state.facet(EditorView.atomicRanges)) {
      ranges(view).between(end, end + 4, (from, to) => {
        if (from === end && to === end + 4) hidden = true;
      });
    }
    if (!hidden) return false;
    const after = state.sliceDoc(end + 4, line.to);
    const afterClose = after.match(headingAlignment)?.index === 0 ? line.to : end + 4;
    const from = head === end ? afterClose : head === start ? start - 3 : head;
    const insert = head > start && head < end ? "</u>\n<u>" : "\n";
    const anchor = from + insert.length + (head === start ? 3 : 0);
    view.dispatch({ changes: { from, insert }, selection: { anchor }, scrollIntoView: true, userEvent: "input.type" });
    return true;
  }
  return false;
}

function getEditorKeymapExtensions(settings?: AppSettings) {
  return keymap.of([
    { key: "Mod-b", run: toggleBold },
    { key: "Mod-i", run: toggleItalic },
    { key: "Mod-e", run: toggleCode },
    { key: "Mod-`", run: toggleCode },
    { key: "Mod-Shift-x", run: toggleStrikethrough },
    { key: "Enter", run: enterUnderlinedHeading },
    { key: "Backspace", run: handleBackspace },
    { key: "Delete", run: handleDelete },
    ...defaultKeymap,
    ...historyKeymap,
    ...(settings?.indentUsingTabs === false ? [] : [indentWithTab]),
  ]);
}

function getEditorBehaviorExtensions(settings?: AppSettings, concealYaml = false) {
  return [
    settings?.autoPairBrackets === false && settings?.autoPairMarkdown === false
      ? []
      : closeBrackets(),
    settings?.foldHeading === false ? [] : [headingFold(), foldTheme],
    settings?.defaultEditingMode === "source" ? [] : markdownLivePreviewPlugin(),
    concealYaml ? propertyExtension : [],
  ];
}

// Plain typing within a paragraph cannot change Markdown syntax. Map existing
// decorations through the edit, including all later links and atomic widgets.
const plainEdits = new WeakMap<ViewUpdate, boolean>();
function isPlainParagraphEdit(update: ViewUpdate): boolean {
  const cached = plainEdits.get(update);
  if (cached !== undefined) return cached;
  const { startState, state } = update;
  // viewportChanged also fires when an edit shifts the end offset by one.
  // Only a newly exposed range needs fresh decorations.
  if (update.viewportMoved || !update.docChanged || startState.selection.ranges.length !== 1 ||
      state.selection.ranges.length !== 1 || !startState.selection.main.empty || !state.selection.main.empty) return false;
  const before = startState.doc.lineAt(startState.selection.main.head);
  const after = state.doc.lineAt(state.selection.main.head);
  const plain = /^(?!\d+\. )[\p{L}\p{N}][\p{L}\p{N} .,;:!?'’]*$/u;
  let safe = before.from === after.from && before.number === after.number;
  if (safe) {
    const plainLine = plain.test(before.text) && plain.test(after.text);
    // Formatting later in a paragraph is unaffected by edits in the plain
    // prefix. Stop before the last space preceding syntax, so URL schemes,
    // tags, list markers and delimiters still take the full parsing path.
    const prefixEnd = (text: string) => {
      if (text.includes("|")) return -1;
      const prefix = /^\p{L}[\p{L}\p{N} .,;!?'’]*/u.exec(text)?.[0];
      return prefix?.lastIndexOf(" ") ?? -1;
    };
    const beforeEnd = plainLine ? before.to : before.from + prefixEnd(before.text);
    const afterEnd = plainLine ? after.to : after.from + prefixEnd(after.text);
    update.changes.iterChangedRanges((fromA, toA, fromB, toB) => {
      if (fromA <= before.from || fromB <= after.from || toA > before.to || toB > after.to) {
        safe = false;
      } else if (toA > beforeEnd || toB > afterEnd) {
        const tail = plainTailStart(before.text);
        if (tail < 0 || fromA < before.from + tail || fromB < after.from + tail ||
            plainTailStart(after.text) !== tail) {
          const run = plainRunStart(before.text, fromA - before.from, toA - before.from);
          if (run < 0 || plainRunStart(after.text, fromB - after.from, toB - after.from) !== run) safe = false;
        }
      }
    });
  }
  plainEdits.set(update, safe);
  return safe;
}

// Keep a few screens of decorations. Otherwise scrolling through a long note
// makes subsequent cache invalidation proportional to every line ever seen.
const MAX_CACHED_LINES = 512;
class DecorationLineCache<K, V> extends Map<K, V> {
  set(key: K, value: V): this {
    if (this.size >= MAX_CACHED_LINES) this.delete(this.keys().next().value!);
    return super.set(key, value);
  }
}

function invalidateLineCacheFromChanges(
  cache: Map<any, any>,
  update: ViewUpdate,
  parseLine?: (key: any) => number,
) {
  let minFrom = Infinity;
  update.changes.iterChangedRanges((fromA) => {
    if (fromA < minFrom) minFrom = fromA;
  });
  if (!Number.isFinite(minFrom)) return;
  const maxPos = update.startState.doc.length;
  const dirtyFromLine = Math.max(
    1,
    update.startState.doc.lineAt(Math.min(minFrom, maxPos)).number - 1,
  );
  for (const key of cache.keys()) {
    const lineNum = parseLine ? parseLine(key) : Number(key);
    if (lineNum >= dirtyFromLine) {
      cache.delete(key);
    }
  }
}

/**
 * CodeMirror plugin to highlight [[wiki-links]] in the editor.
 * Creates decorations for text matching the [[...]] pattern.
 */
function wikiLinkPlugin(onLinkClick: (name: string, heading?: string) => void) {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      private lineCache = new DecorationLineCache<number, any[]>();

      constructor(view: EditorView) {
        this.decorations = this.buildDecorations(view);
      }

      update(update: ViewUpdate) {
        if (update.docChanged) {
          if (isPlainParagraphEdit(update)) {
            this.lineCache.clear();
            this.decorations = this.decorations.map(update.changes);
            return;
          }
          invalidateLineCacheFromChanges(this.lineCache, update);
        }
        if (update.docChanged || update.viewportChanged) {
          this.decorations = this.buildDecorations(update.view);
        }
      }

      buildDecorations(view: EditorView): DecorationSet {
        const decorations: any[] = [];
        const doc = view.state.doc;

        for (const { from, to } of view.visibleRanges) {
          const startLine = doc.lineAt(from).number;
          const endLine = doc.lineAt(to).number;

          for (let i = startLine; i <= endLine; i++) {
            let cached = this.lineCache.get(i);
            if (!cached) {
              cached = [];
              const line = doc.line(i);
              if (line.text.includes("[[")) {
                const regex = /\[\[([^\]]+)\]\]/g;
                let match;

                while ((match = regex.exec(line.text)) !== null) {
                  const fromPos = line.from + match.index;
                  const toPos = fromPos + match[0].length;

                  if (fromPos < toPos) {
                    cached.push(
                      Decoration.mark({
                        class: "cm-wikilink",
                        attributes: {
                          "data-link": match[1],
                        },
                      }).range(fromPos, toPos),
                    );
                  }
                }
              }
              this.lineCache.set(i, cached);
            }
            for (let k = 0; k < cached.length; k++) decorations.push(cached[k]);
          }
        }

        return Decoration.set(decorations, true);
      }
    },
    {
      decorations: (v) => v.decorations,
      eventHandlers: {
        click: (e: MouseEvent, view: EditorView) => {
          const target = e.target as HTMLElement;
          if (
            target.classList.contains("cm-wikilink") ||
            target.closest(".cm-wikilink")
          ) {
            const linkEl = target.classList.contains("cm-wikilink")
              ? target
              : (target.closest(".cm-wikilink") as HTMLElement);
            const linkName = linkEl?.getAttribute("data-link");
            if (linkName && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              const [name, heading] = linkName.split("|")[0].split("#");
              if (name) onLinkClick(name, heading);
            }
          }
        },
      },
    },
  );
}

/**
 * CodeMirror plugin to highlight #tags in the editor.
 */
function tagPlugin() {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      private lineCache = new DecorationLineCache<number, any[]>();

      constructor(view: EditorView) {
        this.decorations = this.buildDecorations(view);
      }

      update(update: ViewUpdate) {
        if (update.docChanged) {
          if (isPlainParagraphEdit(update)) {
            this.lineCache.clear();
            this.decorations = this.decorations.map(update.changes);
            return;
          }
          invalidateLineCacheFromChanges(this.lineCache, update);
        }
        if (update.docChanged || update.viewportChanged) {
          this.decorations = this.buildDecorations(update.view);
        }
      }

      buildDecorations(view: EditorView): DecorationSet {
        const decorations: any[] = [];
        const doc = view.state.doc;

        for (const { from, to } of view.visibleRanges) {
          const startLine = doc.lineAt(from).number;
          const endLine = doc.lineAt(to).number;

          for (let i = startLine; i <= endLine; i++) {
            let cached = this.lineCache.get(i);
            if (!cached) {
              cached = [];
              const line = doc.line(i);
              if (line.text.includes("#")) {
                const regex = /(?:^|\s)(#[a-zA-Z][a-zA-Z0-9_-]*)/g;
                let match;

                while ((match = regex.exec(line.text)) !== null) {
                  const tag = match[1];
                  // Skip hex color codes (e.g. #ef4444) from tag decorators
                  const hexColorRegex = /^#[a-fA-F0-9]{3,4}$|^#[a-fA-F0-9]{6}$|^#[a-fA-F0-9]{8}$/;
                  if (hexColorRegex.test(tag)) {
                    continue;
                  }

                  const tagStart =
                    line.from + match.index + (match[0].startsWith(" ") ? 1 : 0);
                  const tagEnd = tagStart + match[1].length;

                  if (tagStart < tagEnd) {
                    cached.push(
                      Decoration.mark({ class: "cm-tag-mark" }).range(tagStart, tagEnd),
                    );
                  }
                }
              }
              this.lineCache.set(i, cached);
            }
            for (let k = 0; k < cached.length; k++) decorations.push(cached[k]);
          }
        }

        return Decoration.set(decorations, true);
      }
    },
    {
      decorations: (v) => v.decorations,
    },
  );
}

type ImageCropMode = "contain" | "cover";

interface MarkdownImageMatch {
  from: number;
  to: number;
  alt: string;
  src: string;
  alignment: ImageAlignment;
  caption: string;
  width?: number;
  crop: ImageCropMode;
  offsetX: number;
  offsetY: number;
}

const MARKDOWN_IMAGE_GLOBAL_REGEX =
  /!\[([^\]]*)\]\((<[^>\n]+>|[^)\n"]+?)(?:\s+"([^"\n]*)")?\)|!\[\[([^\n\]|]+)(?:\|([^\n\]]+))?\]\]/g;
const MARKDOWN_IMAGE_SINGLE_REGEX =
  /^!\[([^\]]*)\]\((<[^>\n]+>|[^)\n"]+?)(?:\s+"([^"\n]*)")?\)$/;
const WIKI_IMAGE_SINGLE_REGEX =
  /^!\[\[([^\n\]|]+)(?:\|([^\n\]]+))?\]\]$/;

function parseImageMeta(title?: string): {
  width?: number;
  crop: ImageCropMode;
  offsetX: number;
  offsetY: number;
} {
  const raw = title || "";
  const widthMatch = raw.match(/(?:^|[\s,])w(?:idth)?=(\d{2,4})/i);
  const cropMatch = raw.match(/(?:^|[\s,])crop=(cover|contain)/i);
  const offsetXMatch = raw.match(/(?:^|[\s,])ox=(-?\d{1,4})/i);
  const offsetYMatch = raw.match(/(?:^|[\s,])oy=(-?\d{1,4})/i);

  const parsedWidth = widthMatch ? Number(widthMatch[1]) : undefined;
  const width = Number.isFinite(parsedWidth)
    ? Math.max(120, Math.min(1400, parsedWidth!))
    : undefined;
  const crop: ImageCropMode = (cropMatch?.[1] as ImageCropMode) || "contain";
  const offsetX = offsetXMatch
    ? Math.max(-1200, Math.min(1200, Number(offsetXMatch[1])))
    : 0;
  const offsetY = offsetYMatch
    ? Math.max(-1200, Math.min(1200, Number(offsetYMatch[1])))
    : 0;
  return { width, crop, offsetX, offsetY };
}

function parseMarkdownImage(
  markdown: string,
  from: number,
  to: number,
  globalMatch?: RegExpExecArray,
): MarkdownImageMatch | null {
  // Standard markdown image: ![alt](src "title")
  const stdMatch = globalMatch?.[2]
    ? [markdown, globalMatch[1], globalMatch[2], globalMatch[3]]
    : markdown.match(MARKDOWN_IMAGE_SINGLE_REGEX);
  if (stdMatch) {
    let [, alt, src, title] = stdMatch;
    if (src.startsWith("<") && src.endsWith(">")) {
      src = src.slice(1, -1).trim();
    }
    let { width, crop, offsetX, offsetY } = parseImageMeta(title);
    let cleanAlt = alt || "";
    if (!width && cleanAlt) {
      const altPipeMatch = cleanAlt.match(/\|(\d{2,4})(?:x\d+)?$/);
      if (altPipeMatch) {
        width = Math.max(120, Math.min(1400, Number(altPipeMatch[1])));
        cleanAlt = cleanAlt.slice(0, altPipeMatch.index).trim();
      } else if (/^\d{2,4}$/.test(cleanAlt.trim())) {
        width = Math.max(120, Math.min(1400, Number(cleanAlt.trim())));
      }
    }
    return { from, to, alt: cleanAlt, src, width, crop, offsetX, offsetY, ...presentation(title) };
  }

  // Wiki embed image: ![[filename.png]] or ![[filename.png|400]] or ![[filename.png|400x300]]
  const wikiMatch = globalMatch?.[4]
    ? [markdown, globalMatch[4], globalMatch[5]]
    : markdown.match(/^!\[\[([^\n\]|]+)(?:\|([^\n\]]+))?\]\]$/);
  if (wikiMatch) {
    const [, rawSrc, rawOpt] = wikiMatch;
    let src = rawSrc.trim();
    let alt = "";
    let width: number | undefined = undefined;

    if (rawOpt) {
      const parts = rawOpt.split("|");
      for (const part of parts) {
        const trimmed = part.trim();
        const numMatch = trimmed.match(/^(\d{2,4})(?:x\d+)?$/);
        if (numMatch) {
          width = Number(numMatch[1]);
        } else if (!/^(align|caption|crop|ox|oy)=/.test(trimmed)) {
          alt = trimmed;
        }
      }
    }

    return {
      from,
      to,
      alt,
      src,
      ...parseImageMeta(rawOpt?.replace(/\|/g, " ")),
      width: width ? Math.max(120, Math.min(1400, width)) : undefined,
      ...presentation(rawOpt),
    };
  }

  return null;
}

function applyWidgetImageStyles(
  img: HTMLImageElement,
  image: MarkdownImageMatch,
): void {
  const width = image.width;
  if (width) {
    img.style.maxWidth = `min(100%, ${Math.round(width)}px)`;
    img.style.width = "100%";
  } else {
    img.style.maxWidth = "100%";
    img.style.width = "auto";
  }
  img.style.height = "auto";
  img.style.boxSizing = "border-box";
  if (image.crop === "cover") {
    img.style.objectFit = "cover";
    img.style.aspectRatio = "4 / 3";
    img.style.objectPosition = imageCoverPosition(image.offsetX, image.offsetY);
  } else {
    img.style.objectFit = "contain";
    img.style.aspectRatio = "auto";
    img.style.objectPosition = "center center";
  }
}

class MarkdownImageWidget extends WidgetType {
  constructor(
    private readonly image: MarkdownImageMatch,
    private readonly view?: EditorView,
  ) {
    super();
  }

  get estimatedHeight(): number {
    return 240;
  }

  get imageAlt(): string { return this.image.alt || "Image"; }

  get imageSrc(): string {
    return this.image.src;
  }

  eq(other: MarkdownImageWidget): boolean {
    return (
      this.image.alt === other.image.alt &&
      this.image.alignment === other.image.alignment &&
      this.image.caption === other.image.caption &&
      this.image.src === other.image.src &&
      this.image.width === other.image.width &&
      this.image.crop === other.image.crop &&
      this.image.offsetX === other.image.offsetX &&
      this.image.offsetY === other.image.offsetY
    );
  }

  destroy(dom: HTMLElement): void {
    const ro = (dom as any).__resizeObserver as ResizeObserver | undefined;
    if (ro) {
      ro.disconnect();
      delete (dom as any).__resizeObserver;
    }
  }

  toDOM(view: EditorView): HTMLElement {
    const root = document.createElement("div");
    const editable = !view.state.readOnly && view.state.facet(EditorView.editable);
    root.className = "cm-image-widget";
    root.dataset.align = this.image.alignment;
    root.setAttribute("contenteditable", "false");
    if (this.image.width) {
      root.dataset.width = String(this.image.width);
    }
    root.dataset.crop = this.image.crop;
    root.dataset.ox = String(this.image.offsetX);
    root.dataset.oy = String(this.image.offsetY);
    root.dataset.alt = this.image.alt;

    const stage = document.createElement("div");
    stage.className = "cm-image-widget-stage";
    if (this.image.width) {
      stage.style.maxWidth = `min(100%, ${Math.round(this.image.width)}px)`;
      stage.style.width = "100%";
    } else {
      stage.style.maxWidth = "100%";
      stage.style.width = "fit-content";
    }
    root.appendChild(stage);

    const img = document.createElement("img");
    img.className = "cm-image-widget-image";
    img.tabIndex = 0;
    img.setAttribute("role", "button");
    img.setAttribute("aria-label", "View " + (this.image.alt || "image"));
    img.loading = "eager";
    const resolvedSrc = resolveVaultImageSrc(this.image.src);
    const warmedSize = getWarmedImageSize(resolvedSrc);
    img.decoding = warmedSize ? "sync" : "async";
    if (warmedSize) {
      img.width = warmedSize.width;
      img.height = warmedSize.height;
    }
    img.src = resolvedSrc;
    img.alt = this.image.alt || "Image";
    if (img.complete && img.naturalWidth && img.naturalHeight) {
      img.decoding = "sync";
      recordWarmedImageSize(resolvedSrc, img.naturalWidth, img.naturalHeight);
    }

    const widthLabel = document.createElement("span");
    widthLabel.className = "cm-image-widget-width";
    const knownWidth = this.image.width
      ? Math.round(this.image.width)
      : warmedSize?.width || (img.complete && img.naturalWidth ? img.naturalWidth : 0);
    widthLabel.textContent = knownWidth ? `${knownWidth}px` : "auto";

    let observesSize = false;
    let lastMeasuredWidth = warmedSize ? Math.round(this.image.width ?? warmedSize.width) : 0;
    let lastMeasuredHeight = warmedSize ? warmedSize.height : 0;
    img.addEventListener("load", () => {
      if (img.naturalWidth && img.naturalHeight) {
        recordWarmedImageSize(resolvedSrc, img.naturalWidth, img.naturalHeight);
      }
      if (!this.image.width && widthLabel && img.naturalWidth) {
        widthLabel.textContent = `${img.naturalWidth}px`;
      }
      if (!observesSize && !warmedSize) {
        const view = this.view || EditorView.findFromDOM(root.closest(".cm-editor") || root);
        try { view?.requestMeasure(); } catch { }
      }
    }, { once: true });
    applyWidgetImageStyles(img, this.image);
    stage.appendChild(img);

    const leftResizeStrip = document.createElement("span");
    leftResizeStrip.className = "cm-image-widget-resize-edge cm-image-widget-resize-edge-left";
    leftResizeStrip.setAttribute("aria-hidden", "true");
    if (editable) stage.appendChild(leftResizeStrip);

    const rightResizeStrip = document.createElement("span");
    rightResizeStrip.className = "cm-image-widget-resize-edge cm-image-widget-resize-edge-right";
    rightResizeStrip.setAttribute("aria-hidden", "true");
    if (editable) stage.appendChild(rightResizeStrip);

    const resizeHandle = document.createElement("button");
    resizeHandle.className = "cm-image-widget-resize";
    resizeHandle.type = "button";
    resizeHandle.dataset.resizeEdge = this.image.alignment === "right" ? "left" : "right";
    resizeHandle.title = "Drag to resize image";
    resizeHandle.setAttribute("aria-label", "Resize image. Use left and right arrow keys to adjust width.");
    if (editable) stage.appendChild(resizeHandle);
    const actions = mediaActions(this.image.src, editable ? opener => {
      const before = view.state.doc;
      const pos = view.posAtDOM(root);
      const match = new RegExp(MARKDOWN_IMAGE_GLOBAL_REGEX.source).exec(before.sliceString(pos, before.lineAt(pos).to));
      if (!match || match.index !== 0) return;
      const source = match[0];
      const parsed = parseMarkdownImage(source, pos, pos + source.length);
      if (!parsed || parsed.src !== this.image.src) return;
      requestMedia({
        operation: "edit", source: parsed.src, opener, alignment: parsed.alignment, caption: parsed.caption,
        commit: patch => {
          if (!root.isConnected || view.state.doc !== before || view.state.readOnly ||
              !view.state.facet(EditorView.editable)) return false;
          const insert = reviseImage(source, patch);
          if (!insert) return false;
          view.dispatch({ changes: { from: pos, to: pos + source.length, insert },
            annotations: isolateHistory.of("full"), userEvent: "input.image" });
          view.focus();
          return true;
        },
      });
    } : undefined);
    if (actions.childElementCount) stage.append(actions);
    if (this.image.caption) {
      const caption = captionElement(this.image.caption);
      if (this.image.width) caption.style.maxWidth = "min(100%, " + this.image.width + "px)";
      root.append(caption);
    }

    try {
      const ro = new ResizeObserver((entries) => {
        const rect = entries[0]?.contentRect;
        if (!rect) return;
        const w = Math.round(rect.width);
        const h = Math.round(rect.height);
        if (w <= 0 || h <= 0) return;
        if (w === lastMeasuredWidth && h === lastMeasuredHeight) {
          return;
        }
        lastMeasuredWidth = w;
        lastMeasuredHeight = h;
        const view = this.view || EditorView.findFromDOM(root.closest(".cm-editor") || root);
        try { view?.requestMeasure(); } catch { }
      });
      ro.observe(img);
      (root as any).__resizeObserver = ro;
      observesSize = true;
    } catch { }

    const metaRow = document.createElement("div");
    metaRow.className = "cm-image-widget-meta";
    if (this.image.width) {
      metaRow.style.maxWidth = `min(100%, ${Math.round(this.image.width)}px)`;
      metaRow.style.width = "100%";
    } else {
      metaRow.style.maxWidth = "100%";
      metaRow.style.width = "auto";
    }

    const srcLabel = document.createElement("span");
    srcLabel.className = "cm-image-widget-src";
    srcLabel.textContent = formatShortImageSrc(this.image.src);
    srcLabel.title = this.image.src;
    metaRow.appendChild(srcLabel);

    metaRow.appendChild(widthLabel);

    if (this.image.crop === "cover") {
      const fit = document.createElement("button");
      fit.type = "button";
      fit.dataset.action = "fit-image";
      fit.textContent = "Fit";
      fit.title = "Show full image";
      fit.setAttribute("aria-label", "Fit image");
      metaRow.appendChild(fit);
    }

    const deleteButton = document.createElement("button");
    deleteButton.className = "cm-image-widget-delete";
    deleteButton.type = "button";
    deleteButton.dataset.action = "delete-image";
    deleteButton.title = "Remove image from note";
    deleteButton.setAttribute("aria-label", "Remove image from note");
    deleteButton.textContent = "Delete";
    metaRow.appendChild(deleteButton);

    // Leave Tab and native Fit activation to the buttons, not the editor keymap.
    root.addEventListener("keydown", (event) => {
      const button = event.target;
      if (button === img && event.key === "Tab") event.stopPropagation();
      if (!(button instanceof HTMLButtonElement)) return;
      if (event.key === "Tab" || (button.dataset.action && (event.key === "Enter" || event.key === " "))) {
        event.stopPropagation();
      }
    });
    if (editable) stage.appendChild(metaRow);

    return root;
  }

  ignoreEvent(): boolean {
    return false;
  }
}

class AttachmentWidget extends WidgetType {
  constructor(readonly path: string, readonly title: string) { super(); }
  eq(other: AttachmentWidget) { return this.path === other.path && this.title === other.title; }
  toDOM() { return attachmentCard(this.path, this.title); }
}

function imageDecorationsForLines(state: EditorState, firstLine: number, lastLine: number): CMRange<Decoration>[] {
  const doc = state.doc;
  const decorations: CMRange<Decoration>[] = [];
  for (let number = firstLine; number <= lastLine; number++) {
    const line = doc.line(number);
    if (!line.text.includes("![")) continue;
    const regex = new RegExp(MARKDOWN_IMAGE_GLOBAL_REGEX.source, "g");
    let match: RegExpExecArray | null;
    while ((match = regex.exec(line.text)) !== null) {
      const from = line.from + match.index;
      const to = from + match[0].length;
      // Literal examples in fenced or inline code are never actionable assets.
      let node = syntaxTree(state).resolve(from, 1);
      while (node.parent && !["FencedCode", "CodeBlock", "InlineCode"].includes(node.name)) node = node.parent;
      if (node.parent) continue;
      const parsed = parseMarkdownImage(match[0], from, to, match);
      if (!parsed) continue;
      const path = assetPath(parsed.src);
      const widget = path && assetKind(path) !== "image" ? new AttachmentWidget(path, parsed.alt) :
        new MarkdownImageWidget(parsed);
      decorations.push(Decoration.replace({ widget }).range(from, to));
    }
  }
  return decorations;
}

// State decorations collapse long inline data URIs before CodeMirror computes
// viewport gaps. View-plugin decorations can miss images longer than a viewport.
const imageDecorationField = StateField.define<DecorationSet>({
  create(state) {
    return Decoration.set(imageDecorationsForLines(state, 1, state.doc.lines), true);
  },
  update(decorations, transaction) {
    if (!transaction.docChanged) return decorations;
    const doc = transaction.state.doc;
    const changedLines: Array<{ first: number; last: number }> = [];
    transaction.changes.iterChangedRanges((_fromA, _toA, fromB, toB) => {
      changedLines.push({ first: doc.lineAt(fromB).number, last: doc.lineAt(toB).number });
    });
    changedLines.sort((a, b) => a.first - b.first);
    const mergedLines: Array<{ first: number; last: number }> = [];
    for (const range of changedLines) {
      const previous = mergedLines[mergedLines.length - 1];
      if (previous && range.first <= previous.last + 1) previous.last = Math.max(previous.last, range.last);
      else mergedLines.push({ ...range });
    }
    const affected = mergedLines.map(({ first, last }) => ({ from: doc.line(first).from, to: doc.line(last).to }));
    const added = mergedLines.flatMap(({ first, last }) => imageDecorationsForLines(transaction.state, first, last));
    added.sort((a, b) => a.from - b.from);
    return decorations.map(transaction.changes).update({
      filterFrom: affected[0].from,
      filterTo: affected[affected.length - 1].to,
      filter: (from, to) => !affected.some(range => from <= range.to && to >= range.from),
      add: added,
    });
  },
  provide: field => EditorView.decorations.from(field),
});

function warmEditorImages(view: EditorView): () => void {
  const sources: Array<string | HTMLImageElement> = Array.from(
    view.dom.querySelectorAll<HTMLImageElement>(".cm-image-widget-image"),
  );
  let offscreenSources = 0;
  view.state.field(imageDecorationField).between(view.viewport.to, view.state.doc.length, (_from, _to, decoration) => {
    if (offscreenSources >= 2) return false;
    const widget = decoration.spec.widget;
    if (widget instanceof MarkdownImageWidget) {
      sources.push(resolveVaultImageSrc(widget.imageSrc));
      offscreenSources++;
    }
  });
  return warmNoteImages(sources);
}

export function imageWidgetPlugin(onOpenLightbox: (src: string, alt: string, gallery?: ImageGallery) => void) {
  // Use existing state decorations so off-screen images participate without
  // reparsing the note or fetching other images when the viewer opens.
  const openImage = (view: EditorView, opener: HTMLImageElement, from: number) => {
    const items: ImageGallery["items"] = [];
    let index = -1;
    const cursor = view.state.field(imageDecorationField).iter();
    while (cursor.value) {
      const widget = cursor.value.spec.widget;
      if (widget instanceof MarkdownImageWidget) {
        if (cursor.from === from) index = items.length;
        items.push({ src: resolveVaultImageSrc(widget.imageSrc), alt: widget.imageAlt });
      }
      cursor.next();
    }
    if (items[index]) onOpenLightbox(items[index].src, items[index].alt, { items, index, opener });
  };

  let activeDragCleanup: (() => void) | null = null;

  const getWidgetRange = (view: EditorView, widgetEl: HTMLElement): { from: number; to: number } | null => {
    const pos = view.posAtDOM(widgetEl);
    if (pos < 0) return null;

    const line = view.state.doc.lineAt(pos);
    const regex = new RegExp(MARKDOWN_IMAGE_GLOBAL_REGEX.source, "g");
    let match: RegExpExecArray | null;
    while ((match = regex.exec(line.text)) !== null) {
      const from = line.from + match.index;
      const to = from + match[0].length;
      if (pos >= from && pos < to) {
        return { from, to };
      }
    }
    return null;
  };

  const getMaxRenderableWidth = (view: EditorView) => {
    const scroller = view.dom.querySelector(".cm-scroller") as HTMLElement | null;
    const content = view.dom.querySelector(".cm-content") as HTMLElement | null;
    const target = content || scroller || view.dom;
    const computed = window.getComputedStyle(target);
    const padLeft = parseFloat(computed.paddingLeft) || 0;
    const padRight = parseFloat(computed.paddingRight) || 0;
    const raw = (target.clientWidth || target.getBoundingClientRect().width) - padLeft - padRight - 8;
    const safe = Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 1400;
    return Math.max(120, Math.min(1400, safe));
  };

  const clampWidth = (candidate: number, maxWidth: number) =>
    Math.max(120, Math.min(maxWidth, Math.round(candidate)));

  const cleanupDrag = () => {
    if (activeDragCleanup) {
      activeDragCleanup();
      activeDragCleanup = null;
    }
    document.body.style.cursor = "default";
  };

  return [imageDecorationField, ViewPlugin.fromClass(
    class {
      destroy() {
        cleanupDrag();
      }
    },
    {
      eventHandlers: {
        mousedown: (e: MouseEvent, view: EditorView) => {
          const target = e.target as HTMLElement;
          const widget = target.closest(
            ".cm-image-widget",
          ) as HTMLElement | null;
          if (!widget) return;

          e.preventDefault();
          e.stopPropagation();
          view.dom.blur();

          const range = getWidgetRange(view, widget);
          if (!range) return;
          const { from, to } = range;

          const current = view.state.doc.sliceString(from, to);
          const parsed = parseMarkdownImage(current, from, to);
          if (!parsed) return;

          const button = target.closest(
            "[data-action]",
          ) as HTMLButtonElement | null;
          if (button) return;

          const imageEl = widget.querySelector(
            ".cm-image-widget-image",
          ) as HTMLImageElement | null;
          if (!imageEl) return;
          if (view.state.readOnly || !view.state.facet(EditorView.editable)) {
            if (target === imageEl) openImage(view, imageEl, from);
            return;
          }

          cleanupDrag();

          const stage = target.closest(
            ".cm-image-widget-stage",
          ) as HTMLElement | null;
          if (!stage) return;

          const rect = imageEl.getBoundingClientRect();
          const edgeThreshold = 14;
          const resizeHandle = !!target.closest(".cm-image-widget-resize");
          const nearLeft = Math.abs(e.clientX - rect.left) <= edgeThreshold;
          const nearRight = Math.abs(rect.right - e.clientX) <= edgeThreshold;
          const isResizeFromEdge = resizeHandle || nearLeft || nearRight;
          const isImageSurface = !!target.closest(".cm-image-widget-stage");

          const startX = e.clientX;
          const startY = e.clientY;
          // Stored widths and crop offsets use CSS pixels, pointer events use viewport pixels.
          const scale = view.scaleX || 1;
          const startWidth = Math.round(rect.width / scale) || parsed.width || 420;
          const startOx = parsed.offsetX;
          const startOy = parsed.offsetY;
          const maxWidth = getMaxRenderableWidth(view);
          const resizeDirection = (resizeHandle ? parsed.alignment === "right" : nearLeft) ? -1 : 1;
          const multiplier = parsed.alignment === "center" ? 2 : 1;
          let moved = false;

          const onMove = (event: MouseEvent) => {
            const dx = (event.clientX - startX) / scale;
            const dy = (event.clientY - startY) / scale;
            const threshold = isResizeFromEdge || parsed.crop === "cover" ? 2 : 8;
            if (!moved && Math.max(Math.abs(dx), Math.abs(dy)) * scale > threshold) {
              moved = true;
            }
            if (!moved) return;

            if (isResizeFromEdge) {
              const nextWidth = clampWidth(
                startWidth + resizeDirection * dx * multiplier,
                maxWidth,
              );
              imageEl.style.width = "100%";
              imageEl.style.maxWidth = `min(100%, ${nextWidth}px)`;
              const widthBadge = widget.querySelector(
                ".cm-image-widget-width",
              ) as HTMLElement | null;
              if (widthBadge) widthBadge.textContent = `${nextWidth}px`;
              const metaRow = widget.querySelector(
                ".cm-image-widget-meta",
              ) as HTMLElement | null;
              if (metaRow) {
                metaRow.style.width = "100%";
                metaRow.style.maxWidth = `min(100%, ${nextWidth}px)`;
              }
              const stageEl = widget.querySelector(
                ".cm-image-widget-stage",
              ) as HTMLElement | null;
              if (stageEl) {
                stageEl.style.width = "100%";
                stageEl.style.maxWidth = `min(100%, ${nextWidth}px)`;
              }
              return;
            }

            const nextOx = Math.max(
              -1200,
              Math.min(1200, Math.round(startOx + dx)),
            );
            const nextOy = Math.max(
              -1200,
              Math.min(1200, Math.round(startOy + dy)),
            );
            imageEl.style.objectFit = "cover";
            imageEl.style.aspectRatio = "4 / 3";
            imageEl.style.objectPosition = imageCoverPosition(nextOx, nextOy);
          };

          const onUp = (event: MouseEvent) => {
            window.removeEventListener("mousemove", onMove);
            window.removeEventListener("mouseup", onUp);
            document.body.style.cursor = "default";
            activeDragCleanup = null;

            if (!moved) {
              if (isImageSurface && !resizeHandle) {
                const current = getWidgetRange(view, widget);
                if (current) openImage(view, imageEl, current.from);
              }
              return;
            }

            if (!widget.isConnected || view.state.readOnly || !view.state.facet(EditorView.editable)) return;
            const currentRange = getWidgetRange(view, widget);
            if (!currentRange || view.state.doc.sliceString(currentRange.from, currentRange.to) !== current) return;

            const dx = (event.clientX - startX) / scale;
            const dy = (event.clientY - startY) / scale;
            const nextWidth = isResizeFromEdge
              ? clampWidth(startWidth + resizeDirection * dx * multiplier, maxWidth)
              : parsed.width ?? startWidth;
            const nextCrop = isResizeFromEdge ? parsed.crop : "cover";
            const nextOx = isResizeFromEdge
              ? parsed.offsetX
              : Math.max(-1200, Math.min(1200, Math.round(startOx + dx)));
            const nextOy = isResizeFromEdge
              ? parsed.offsetY
              : Math.max(-1200, Math.min(1200, Math.round(startOy + dy)));

            const replacement = reviseImage(current, isResizeFromEdge
              ? { width: nextWidth }
              : { width: nextWidth, crop: nextCrop, ox: nextOx, oy: nextOy });
            if (!replacement || replacement === current) return;
            view.dispatch({
              changes: { from: currentRange.from, to: currentRange.to, insert: replacement },
              selection: { anchor: currentRange.from + replacement.length },
            });
          };

          activeDragCleanup = () => {
            window.removeEventListener("mousemove", onMove);
            window.removeEventListener("mouseup", onUp);
          };
          document.body.style.cursor = isResizeFromEdge ? "ew-resize" : "grab";
          window.addEventListener("mousemove", onMove);
          window.addEventListener("mouseup", onUp);
        },

        keydown: (e: KeyboardEvent, view: EditorView) => {
          if (e.target instanceof HTMLImageElement && e.target.matches(".cm-image-widget-image")) {
            if (e.key !== "Enter" && e.key !== " ") return;
            e.preventDefault();
            e.stopPropagation();
            const widget = e.target.closest<HTMLElement>(".cm-image-widget");
            const range = widget && getWidgetRange(view, widget);
            if (range && !e.repeat) openImage(view, e.target, range.from);
            return true;
          }
          if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
          const target = e.target as HTMLElement;
          const handle = target.closest(".cm-image-widget-resize");
          const widget = handle?.closest(".cm-image-widget") as HTMLElement | null;
          if (!widget) return;
          const range = getWidgetRange(view, widget);
          if (!range) return;
          const parsed = parseMarkdownImage(view.state.doc.sliceString(range.from, range.to), range.from, range.to);
          if (!parsed) return;
          const imageEl = widget.querySelector<HTMLImageElement>(".cm-image-widget-image");
          const currentWidth = parsed.width ?? Math.round(imageEl?.offsetWidth || 420);
          const step = e.shiftKey ? 50 : 10;
          const nextWidth = clampWidth(currentWidth + (e.key === "ArrowRight" ? step : -step), getMaxRenderableWidth(view));
          if (view.state.readOnly || !view.state.facet(EditorView.editable)) return;
          const replacement = reviseImage(view.state.doc.sliceString(range.from, range.to), { width: nextWidth });
          if (!replacement) return;
          e.preventDefault();
          e.stopPropagation();
          view.dispatch({ changes: { from: range.from, to: range.to, insert: replacement } });
          const node = view.domAtPos(range.from).node;
          const row = (node instanceof Element ? node : node.parentElement)?.closest(".cm-line");
          row?.querySelector<HTMLButtonElement>(".cm-image-widget-resize")?.focus({ preventScroll: true });
        },

        click: (e: MouseEvent, view: EditorView) => {
          const target = e.target as HTMLElement;
          const widget = target.closest<HTMLElement>(".cm-image-widget");
          if (!widget) return;
          e.preventDefault();
          e.stopPropagation();
          if (view.state.readOnly || !view.state.facet(EditorView.editable)) return;
          const action = target.closest<HTMLElement>("[data-action]")?.dataset.action;
          if (action !== "fit-image" && action !== "delete-image") return;
          const range = getWidgetRange(view, widget);
          if (!range) return;
          const current = view.state.doc.sliceString(range.from, range.to);
          const replacement = action === "delete-image" ? "" : reviseImage(current, { crop: "contain" });
          if (replacement === null) return;
          if (replacement === current) return;
          view.dispatch({
            changes: { ...range, insert: replacement },
            annotations: isolateHistory.of("full"),
          });
          view.focus();
        },
      },
    },
  )];
}

const markdownHighlightStyle = HighlightStyle.define([
  {
    tag: [
      t.heading1,
      t.heading2,
      t.heading3,
      t.heading4,
      t.heading5,
      t.heading6,
      t.heading,
    ],
    color: "var(--editor-heading)",
    fontWeight: "700",
  },
  {
    tag: [t.processingInstruction, t.contentSeparator],
    color: "var(--editor-heading-marker)",
    fontWeight: "600",
  },
  { tag: [t.comment, t.quote, t.meta], color: "var(--editor-muted-token)" },
  {
    tag: [t.keyword, t.operator, t.punctuation],
    color: "var(--editor-heading-marker)",
  },
  {
    tag: [t.atom, t.bool, t.number, t.string, t.regexp],
    color: "var(--editor-code)",
  },
  {
    tag: [t.link, t.url],
    color: "var(--editor-link)",
    textDecoration: "underline",
  },
  { tag: [t.strong], color: "var(--editor-emphasis)", fontWeight: "700" },
  { tag: [t.emphasis], color: "var(--editor-emphasis)", fontStyle: "italic" },
  {
    tag: [t.strikethrough],
    color: "var(--editor-muted-token)",
    textDecoration: "line-through",
  },
  {
    tag: [t.monospace],
    color: "var(--editor-code)",
    fontFamily: "var(--font-mono)",
  },
  { tag: [t.name, t.propertyName, t.labelName], color: "var(--text-primary)" },
  {
    tag: [t.invalid],
    color: "var(--danger)",
    textDecoration: "wavy underline",
  },
]);

class EmptyInlineWidget extends WidgetType {
  eq(): boolean { return true; }

  toDOM(): HTMLElement {
    const span = document.createElement("span");
    span.className = "cm-live-hidden-mark";
    return span;
  }
}

class HorizontalRuleWidget extends WidgetType {
  eq(): boolean { return true; }

  toDOM(): HTMLElement {
    const rule = document.createElement("hr");
    rule.className = "cm-live-horizontal-rule";
    return rule;
  }
}

class InlineTextWidget extends WidgetType {
  constructor(
    private readonly text: string,
    private readonly className: string,
    private readonly title?: string,
  ) {
    super();
  }

  eq(other: InlineTextWidget): boolean {
    return this.text === other.text && this.className === other.className && this.title === other.title;
  }

  toDOM(): HTMLElement {
    const span = document.createElement("span");
    span.className = this.className;
    span.textContent = this.text;
    if (this.title) span.title = this.title;
    return span;
  }
}

class CheckboxWidget extends WidgetType {
  constructor(private readonly checked: boolean) {
    super();
  }

  eq(other: CheckboxWidget): boolean {
    return this.checked === other.checked;
  }

  toDOM(view: EditorView): HTMLElement {
    const input = document.createElement("input");
    input.type = "checkbox";
    input.className = "cm-live-task-checkbox";
    this.updateDOM(input, view);
    input.addEventListener("click", (event) => {
      event.stopPropagation();
      if (view.state.readOnly) {
        event.preventDefault();
        return;
      }
      const pos = view.posAtDOM(input);
      const line = view.state.doc.lineAt(pos);
      const marker = /\[[ xX]\]/.exec(line.text);
      if (!marker) return;
      const from = line.from + marker.index + 1;
      // Refocusing the editor here can reveal a distant caret (often line one).
      view.dispatch({ changes: { from, to: from + 1, insert: input.checked ? "x" : " " }, userEvent: "input" });
    });
    return input;
  }

  updateDOM(input: HTMLInputElement, view: EditorView): boolean {
    input.checked = this.checked;
    input.disabled = view.state.readOnly;
    input.setAttribute("aria-label", this.checked ? "Mark task incomplete" : "Mark task complete");
    return true;
  }
}

class MarkdownCalloutWidget extends WidgetType {
  constructor(
    private readonly calloutType: string,
    private readonly title: string,
    private readonly body: string,
    private readonly startLine: number,
    private readonly endLine: number,
    private readonly isFoldable: boolean = false,
    private readonly isCollapsed: boolean = false,
  ) {
    super();
  }

  eq(other: MarkdownCalloutWidget): boolean {
    return (
      this.calloutType === other.calloutType &&
      this.title === other.title &&
      this.body === other.body &&
      this.startLine === other.startLine &&
      this.endLine === other.endLine &&
      this.isFoldable === other.isFoldable &&
      this.isCollapsed === other.isCollapsed
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const isCaution = this.calloutType === "caution" || this.calloutType === "warning";
    const div = document.createElement("div");
    div.className = `docs-note ${isCaution ? "is-caution" : ""} callout callout-${this.calloutType}`;
    div.setAttribute("data-callout", this.calloutType);
    if (this.isFoldable) {
      div.setAttribute("data-foldable", "true");
      div.setAttribute("data-collapsed", this.isCollapsed ? "true" : "false");
    }

    const strong = document.createElement("strong");
    strong.className = "callout-title";

    const titleSpan = document.createElement("span");
    titleSpan.className = "callout-title-text";
    titleSpan.textContent = this.title;
    strong.appendChild(titleSpan);

    div.appendChild(strong);

    if (this.body.trim()) {
      const contentDiv = document.createElement("div");
      contentDiv.className = "callout-content";
      try {
        contentDiv.innerHTML = sanitizePreviewHtml(marked.parse(this.body, { async: false, breaks: true }) as string);
      } catch {
        contentDiv.textContent = this.body;
      }
      div.appendChild(contentDiv);
      if (this.body.includes("$")) {
        void loadMarkdownMath().then(markedKatex => {
          if (!view.dom.contains(div)) return;
          const parser = new Marked({ breaks: true });
          parser.use(markedKatex({ throwOnError: false, strict: false }));
          contentDiv.innerHTML = sanitizePreviewHtml(parser.parse(this.body, { async: false }) as string);
          view.requestMeasure();
        }).catch(error => console.warn("Could not render callout math:", error));
      }
    }

    presentCallout(div, () => view.requestMeasure());
    div.addEventListener("mousedown", (e) => {
      if ((e.target as HTMLElement).closest("a")) return;
      if ((e.target as HTMLElement).closest(".callout-fold")) return;
      e.preventDefault();

      const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
      const lineStart = view.state.doc.line(this.startLine);
      const lineEnd = view.state.doc.line(this.endLine);

      let targetPos = pos;
      if (targetPos === null || targetPos < lineStart.from || targetPos > lineEnd.to) {
        const isTitle = (e.target as HTMLElement).closest(".callout-title");
        const targetLineNum = isTitle ? this.startLine : Math.min(this.startLine + 1, this.endLine);
        const targetLine = view.state.doc.line(targetLineNum);
        targetPos = targetLine.from + targetLine.text.length;
      }

      view.dispatch({
        selection: { anchor: targetPos },
      });
      view.focus();
    });

    div.addEventListener("click", (e) => {
      const link = (e.target as HTMLElement).closest("a");
      if (link) {
        const href = link.getAttribute("href");
        if (href) {
          e.preventDefault();
          window.open(href, "_blank");
        }
      }
    });

    return div;
  }

  ignoreEvent(e: Event): boolean {
    if (e.target instanceof Element && e.target.closest("a, .callout-fold")) return true;
    return false;
  }
}

const editingCells = new WeakSet<HTMLElement>();

class MarkdownTableWidget extends WidgetType {
  constructor(
    private readonly rows: string[],
    private readonly startLine: number,
    private readonly comments?: NoteComment[],
    private readonly activeCommentId?: string | null,
  ) {
    super();
  }

  // An inline replacement otherwise gives CodeMirror the height of the entire table.
  coordsAt(dom: HTMLElement, pos: number) {
    const rect = dom.getBoundingClientRect();
    const row = dom.querySelector("tr")?.getBoundingClientRect() ?? rect;
    const height = Math.min(row.height, parseFloat(getComputedStyle(dom).fontSize) * 1.25 || 18);
    const top = row.top + (row.height - height) / 2;
    const x = pos > 0 ? rect.right : rect.left;
    return { left: x, right: x, top, bottom: top + height };
  }

  eq(other: MarkdownTableWidget): boolean {
    if (this.rows.join("\n") !== other.rows.join("\n") || this.startLine !== other.startLine) {
      return false;
    }
    if (this.activeCommentId !== other.activeCommentId) {
      return false;
    }
    const myComments = this.comments || [];
    const otherComments = other.comments || [];
    if (myComments.length !== otherComments.length) {
      return false;
    }
    for (let i = 0; i < myComments.length; i++) {
      const c1 = myComments[i];
      const c2 = otherComments[i];
      if (
        c1.id !== c2.id ||
        c1.resolved !== c2.resolved ||
        c1.from !== c2.from ||
        c1.to !== c2.to ||
        c1.selectedText !== c2.selectedText
      ) {
        return false;
      }
    }
    return true;
  }

  ignoreEvent(): boolean {
    return true;
  }

  toDOM(view: EditorView): HTMLElement {
    const wrapper = document.createElement("div");
    wrapper.className = "cm-live-table-wrapper";
    this.renderTable(wrapper, view);
    return wrapper;
  }

  private renderTable(wrapper: HTMLElement, view: EditorView) {
    removeTableTools(wrapper);
    wrapper.replaceChildren();

    wrapper.onmousedown = e => e.stopPropagation();

    wrapper.onclick = (e) => {
      const target = e.target as HTMLElement | null;
      const highlight = target?.closest(".cm-comment-highlight") as HTMLElement | null;
      if (highlight) {
        const commentId = highlight.getAttribute("data-comment-id");
        if (commentId) {
          view.dispatch({
            effects: setActiveCommentEffect.of(commentId),
          });
          window.dispatchEvent(
            new CustomEvent("openonyx:select-comment", {
              detail: { commentId },
            })
          );
        }
      }
    };

    const table = document.createElement("table");
    table.className = "cm-live-table";
    wrapper.appendChild(table);

    const startLine = () => {
      if (!view.dom.contains(wrapper) || view.state.readOnly) return;
      const doc = view.state.doc;
      const start = doc.lineAt(view.posAtDOM(wrapper));
      if (start.number < doc.lines && isTableSeparator(doc.line(start.number + 1).text)) return start;
    };
    const apply = (command: TableCommand, row: number, col: number) => {
      const start = startLine();
      if (!start) return;
      const doc = view.state.doc;
      const count = table.rows.length + 1;
      if (start.number + count - 1 > doc.lines) return;
      const source = Array.from({ length: count }, (_, i) => doc.line(start.number + i));
      const next = editTable(source.map(line => line.text), row, col, command);
      if (!next) return;
      const changes = next.lines.length === count
        ? source.flatMap((line, i) => line.text === next.lines[i] ? [] : [tableLineChange(line, next.lines[i])])
        : [tableLineChange({ from: start.from, text: source.map(l => l.text).join("\n") }, next.lines.join("\n"))];
      const widths = Array.from(table.rows[0].cells, h => h.style.width);
      if (command === "column-delete") widths.splice(col, 1);
      if (next.lines[0] && splitTableRow(next.lines[0]).length > widths.length) widths.splice(next.col, 0, widths[col]);
      const scroll = wrapper.scrollLeft;
      if (changes.length) view.dispatch({ changes, annotations: isolateHistory.of("full"), userEvent: "input.table" });
      const live = view.dom.contains(wrapper) ? wrapper :
        Array.from(view.dom.querySelectorAll<HTMLElement>(".cm-live-table-wrapper")).find(w => view.posAtDOM(w) === start.from);
      if (!live) return;
      const updated = live.querySelector("table");
      if (!updated) return;
      if (widths.every(Boolean) && widths.length === updated.rows[0].cells.length) {
        widths.forEach((width, i) => updated.rows[0].cells[i].style.width = width);
        updated.style.width = widths.reduce((total, value) => total + parseFloat(value), 0) + "px";
        updated.style.minWidth = "100%";
      }
      live.scrollLeft = scroll;
      const cell = updated.rows[next.row]?.cells[next.col];
      if (cell) {
        focusTableCell(cell);
        if (changes.length) cell.dataset.tableUndo = "true";
      }
    };
    const saveTable = (edited: HTMLTableCellElement) => {
      const start = startLine();
      const row = edited.closest("tr");
      if (!start || !row || row.rowIndex < 0 || edited.cellIndex < 0) return;
      const source = row.rowIndex === 0 ? start : view.state.doc.line(start.number + row.rowIndex + 1);
      const updated = replaceTableCell(source.text, edited.cellIndex, cellMarkdown(edited));
      if (updated === source.text) return;
      // Only a native cell input owns the DOM selection. Structural edits and undo must redraw.
      editingCells.add(wrapper);
      try {
        view.dispatch({ changes: tableLineChange(source, updated), userEvent: "input.table" });
      } finally {
        editingCells.delete(wrapper);
      }
    };

    // The live decoration always starts with one header and its separator.
    const parsedRows = this.rows.map(parseTableCells);
    const alignments = parsedRows[1].map((cell) =>
      cell.startsWith(":") && cell.endsWith(":") ? "center" : cell.endsWith(":") ? "right" : cell.startsWith(":") ? "left" : "");
    const columnCount = Math.max(1, parsedRows[0].length);
    const normalizeCells = (cells: string[]) => {
      const normalized = cells.slice(0, columnCount);
      while (normalized.length < columnCount) normalized.push("");
      return normalized;
    };
    const headerRows = [normalizeCells(parsedRows[0])];
    const bodyRows = parsedRows.slice(2).map(normalizeCells);

    const getCommentsForRow = (docLineNumber: number, rowCells: string[]) => {
      if (!this.comments || this.comments.length === 0) return [];
      return this.comments.filter((c) => {
        if (c.resolved) return false;
        let cLine = 0;
        try {
          cLine = view.state.doc.lineAt(Math.max(0, Math.min(c.from, view.state.doc.length))).number;
        } catch {}
        if (cLine === docLineNumber) return true;
        if (c.selectedText && rowCells.some((cellText) => cellText.includes(c.selectedText))) {
          return true;
        }
        return false;
      });
    };

    if (headerRows.length > 0) {
      const thead = document.createElement("thead");
      table.appendChild(thead);
      headerRows.forEach((row, rIdx) => {
        const tr = document.createElement("tr");
        thead.appendChild(tr);
        const rowComments = getCommentsForRow(this.startLine + rIdx, row);
        for (const [column, cell] of row.entries()) {
          const th = document.createElement("th");
          th.style.textAlign = alignments[column] || "";
          renderTableCellMarkdown(th, cell, rowComments, this.activeCommentId);
          tr.appendChild(th);
          setupEditableCell(th, view, saveTable, wrapper, apply);
        }
      });
    }

    const tbody = document.createElement("tbody");
    table.appendChild(tbody);
    bodyRows.forEach((row, rIdx) => {
      const tr = document.createElement("tr");
      tbody.appendChild(tr);
      const docLineForBodyRow = this.startLine + 2 + rIdx;
      const rowComments = getCommentsForRow(docLineForBodyRow, row);
      for (const [column, cell] of row.entries()) {
        const td = document.createElement("td");
        td.style.textAlign = alignments[column] || "";
        renderTableCellMarkdown(td, cell, rowComments, this.activeCommentId);
        tr.appendChild(td);
        setupEditableCell(td, view, saveTable, wrapper, apply);
      }
    });

    if (!view.state.readOnly) installTableTools(wrapper, table, apply, () => {
      const start = startLine();
      if (start) table.dispatchEvent(new CustomEvent("studio:table-workspace", {
        bubbles: true, detail: { line: start.number, opener: wrapper.querySelector(".table-more") },
      }));
    });
  }

  updateDOM(dom: HTMLElement, view: EditorView): boolean {
    if (!editingCells.has(dom)) this.renderTable(dom, view);
    return true;
  }

  destroy(dom: HTMLElement) {
    removeTableTools(dom);
  }
}

function escapeTableHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function renderTableCellMarkdown(
  cell: HTMLElement,
  source: string,
  comments?: NoteComment[],
  activeCommentId?: string | null,
) {
  // Render only inline styles that have a lossless representation in
  // cellMarkdown. Links and arbitrary HTML remain inert text.
  const value = source.replace(/\\\|/g, "|");
  const render = (text: string): string => {
    if (/^<mark>(?:(?!<\/?mark>).)+<\/mark>$/.test(text)) {
      return '<mark data-cell-highlight="html">' + render(text.slice(6, -7)) + "</mark>";
    }
    if (/^==[^=]+==$/.test(text)) {
      return '<mark data-cell-highlight="markdown">' + render(text.slice(2, -2)) + "</mark>";
    }
    const plain = (value: string) => escapeTableHtml(value).replace(/==([^=]+)==/g,
      '<mark data-cell-highlight="markdown">$1</mark>');
    if (!/[*_~\x60]/.test(text)) return plain(text);
    return marked.Lexer.lexInline(text).map(token => {
      if (token.type === "codespan") {
        const size = token.raw.match(/^\x60+/)?.[0].length ?? 1;
        return '<code data-ticks="' + size + '">' +
          escapeTableHtml(token.raw.slice(size, -size)) + "</code>";
      }
      if (token.type !== "strong" && token.type !== "em" && token.type !== "del") return plain(token.raw);
      const count = token.type === "strong" || token.raw.startsWith("~~") ? 2 : 1;
      const mark = token.raw.slice(0, count);
      return "<" + token.type + ' data-marker="' + mark + '">' +
        render(token.raw.slice(count, -count)) + "</" + token.type + ">";
    }).join("");
  };
  let html = render(value);

  if (comments && comments.length > 0) {
    for (const c of comments) {
      if (c.resolved || !c.selectedText?.trim()) continue;
      const cleanPhrase = c.selectedText.trim();
      const escaped = cleanPhrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const regex = new RegExp(`(?![^<]*>)(${escaped})`, "i");
      const isActive = c.id === activeCommentId;
      const highlightClass = `cm-comment-highlight${isActive ? " cm-comment-active" : ""}`;
      html = html.replace(
        regex,
        `<mark class="${highlightClass}" data-comment-id="${c.id}">$1</mark>`,
      );
    }
  }

  cell.innerHTML = html;
}

function parseTableCells(row: string): string[] {
  return splitTableRow(row).map(cell => cell.trim());
}

function cellMarkdown(cell: HTMLTableCellElement): string {
  // Walk nested formatting from the inside out. Comment marks carry no
  // Markdown and must never consume an enclosing highlight's closing tag.
  function inline(node: Node): string {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? "";
    if (!(node instanceof HTMLElement)) return "";
    const body = Array.from(node.childNodes, inline).join("");
    if (node.dataset.cellHighlight === "html") return "<mark>" + body + "</mark>";
    if (node.dataset.cellHighlight === "markdown") return "==" + body + "==";
    const marker = node.tagName === "CODE" ? "\x60".repeat(Number(node.dataset.ticks) || 1)
      : node.tagName === "STRONG" || node.tagName === "B" ? node.dataset.marker || "**"
      : node.tagName === "EM" || node.tagName === "I" ? node.dataset.marker || "*"
      : node.tagName === "DEL" || node.tagName === "S" ? node.dataset.marker || "~~" : "";
    return marker + body + marker;
  }
  return inline(cell).trim().replace(/\|/g, "\\|").replace(/[\r\n]+/g, " ");
}

function focusTableCell(cell: HTMLTableCellElement, selectAll = false) {
  cell.focus();
  const range = document.createRange();
  range.selectNodeContents(cell);
  if (!selectAll) range.collapse(false);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

function setupEditableCell(
  cell: HTMLTableCellElement,
  view: EditorView,
  saveTable: (cell: HTMLTableCellElement) => void,
  wrapper: HTMLElement,
  apply: (action: TableCommand, row: number, col: number) => void,
) {
  if (view.state.readOnly) return;
  cell.setAttribute("contenteditable", "true");
  const stopProp = (e: Event) => e.stopPropagation();

  cell.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.isComposing || e.keyCode === 229 || e.altKey) return;
    if (e.ctrlKey || e.metaKey) {
      if (cell.dataset.tableUndo && !e.shiftKey && e.key.toLowerCase() === "z") {
        e.preventDefault();
        undo(view);
        view.focus();
        return;
      }
      if (e.key.toLowerCase() === "a" && !e.shiftKey) {
        e.preventDefault();
        focusTableCell(cell, true);
      }
      return;
    }
    if (!["Tab", "Enter", "ArrowUp", "ArrowDown", "Escape"].includes(e.key)) return;
    if (e.shiftKey && e.key.startsWith("Arrow")) return;
    const table = cell.closest("table");
    const row = cell.closest("tr");
    if (!table || !row) return;
    e.preventDefault();
    const backwards = e.key === "ArrowUp" || e.shiftKey;
    const step = backwards ? -1 : 1;
    const column = cell.cellIndex;
    const width = row.cells.length;
    const index = row.rowIndex * width + column + step;
    const target = e.key === "Tab"
      ? table.rows[Math.floor(index / width)]?.cells[index % width]
      : table.rows[row.rowIndex + step]?.cells[column];
    if (e.key !== "Escape" && target) {
      focusTableCell(target);
    } else if (e.key === "Enter" && !backwards) {
      apply("row-after", row.rowIndex, column);
    } else if (e.key === "Tab" && !backwards) {
      wrapper.querySelector<HTMLButtonElement>(".cm-live-table-control")?.focus();
    } else {
      // Exit to a visible line, without creating blank lines at document boundaries.
      const doc = view.state.doc;
      const start = doc.lineAt(view.posAtDOM(wrapper));
      const end = doc.line(Math.min(doc.lines, start.number + table.rows.length));
      const anchor = backwards ? Math.max(0, start.from - 1) : end.to < doc.length ? end.to + 1 : start.to;
      view.dispatch({ selection: { anchor }, scrollIntoView: true });
      view.focus();
    }
  });

  cell.addEventListener("keyup", stopProp);
  cell.addEventListener("keypress", stopProp);
  cell.addEventListener("mousedown", stopProp);
  cell.addEventListener("mouseup", stopProp);
  cell.addEventListener("click", stopProp);
  cell.addEventListener("paste", event => {
    event.stopPropagation();
    event.preventDefault();
    // Insert plain text into the native selection, keeping paste in the cell's undo history.
    const text = event.clipboardData?.getData("text/plain");
    if (text) document.execCommand("insertText", false, text.replace(/[\r\n\t]+/g, " "));
  });

  cell.addEventListener("blur", () => { delete cell.dataset.tableUndo; });
  cell.addEventListener("input", event => {
    delete cell.dataset.tableUndo;
    if (!(event as InputEvent).isComposing) saveTable(cell);
  });
  cell.addEventListener("compositionend", () => saveTable(cell));
}

function isTableRow(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed.includes("|")) return false;
  if (trimmed.startsWith("|") && trimmed.endsWith("|")) return true;
  return /^[^|]+\|[^|]+/.test(trimmed);
}

function isTableSeparator(text: string): boolean {
  if (!isTableRow(text)) return false;
  return parseTableCells(text).every((cell) => /^:?-+:?$/.test(cell.trim()));
}

function getTableRange(doc: EditorState["doc"], lineNumber: number): { start: number; end: number } | null {
  if (lineNumber < 1 || lineNumber > doc.lines || !isTableRow(doc.line(lineNumber).text)) return null;

  let start = lineNumber;
  while (start > 1 && isTableRow(doc.line(start - 1).text)) start--;

  let end = lineNumber;
  while (end < doc.lines && isTableRow(doc.line(end + 1).text)) end++;

  if (end - start < 1) return null;
  const hasSeparator = Array.from({ length: end - start + 1 }, (_, index) => start + index)
    .some((line) => isTableSeparator(doc.line(line).text));
  return hasSeparator ? { start, end } : null;
}

const hiddenSyntax = Decoration.replace({ widget: new EmptyInlineWidget(), inclusive: false });
const inactiveParagraph = Decoration.line({
  attributes: { class: "cm-live-paragraph-line cm-live-inactive-paragraph" },
});
const activeParagraph = Decoration.line({ attributes: { class: "cm-live-paragraph-line" } });

function hideMarkdownSyntax(decorations: CMRange<Decoration>[], from: number, to: number) {
  if (to > from) decorations.push(hiddenSyntax.range(from, to));
}

function replaceMarkdownSyntax(
  decorations: any[],
  from: number,
  to: number,
  widget: WidgetType,
) {
  if (to <= from) return;
  decorations.push(
    Decoration.replace({
      widget,
      inclusive: false,
    }).range(from, to),
  );
}

function addInlineRange(
  decorations: any[],
  lineFrom: number,
  match: RegExpExecArray,
  groups: { open: number; content: number; close: number },
  className: string,
) {
  const open = match[groups.open];
  const content = match[groups.content];
  const close = match[groups.close];
  if (!open || !content || !close) return;

  const openFrom = lineFrom + match.index;
  const contentFrom = openFrom + open.length;
  const contentTo = contentFrom + content.length;
  const closeTo = contentTo + close.length;

  if (contentFrom >= contentTo) return;

  hideMarkdownSyntax(decorations, openFrom, contentFrom);
  decorations.push(Decoration.mark({ class: className }).range(contentFrom, contentTo));
  hideMarkdownSyntax(decorations, contentTo, closeTo);
}

function maskImageAndLongUrls(
  lineText: string,
  lineFrom: number,
  selection: EditorSelection,
  shortUrlRanges: Array<{ from: number; to: number; label: string; raw: string }>,
): string {
  // Replace inline image targets and data URIs with spaces of equal length so
  // inline regexes never backtrack over base64 or long CDN URLs while keeping
  // character indices exact.
  if (
    lineText.length <= 240 &&
    !lineText.includes("![") &&
    !lineText.includes("data:image/") &&
    !lineText.includes("http://") &&
    !lineText.includes("https://")
  ) {
    return lineText;
  }
  const chars = lineText.split("");
  const cursorInside = (from: number, to: number) =>
    selection.ranges.some((r) => r.from <= to && r.to >= from);

  if (lineText.includes("![")) {
    const imgRegex = new RegExp(MARKDOWN_IMAGE_GLOBAL_REGEX.source, "g");
    let m: RegExpExecArray | null;
    while ((m = imgRegex.exec(lineText)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      for (let i = start; i < end; i++) chars[i] = " ";
    }
  }

  const longUrlRegex = /data:image\/[a-z0-9.+;=-]+,[^\s"')>]+|https?:\/\/[^\s"')>]{56,}/gi;
  let u: RegExpExecArray | null;
  while ((u = longUrlRegex.exec(lineText)) !== null) {
    const start = u.index;
    const end = start + u[0].length;
    if (chars[start] === " ") continue;
    const isMdLinkTarget =
      start >= 2 && /\[[^\]\n]+\]\($/.test(lineText.slice(Math.max(0, start - 256), start));
    if (isMdLinkTarget) continue;
    for (let i = start; i < end; i++) chars[i] = " ";
    const absFrom = lineFrom + start;
    const absTo = lineFrom + end;
    if (!cursorInside(absFrom, absTo)) {
      shortUrlRanges.push({
        from: absFrom,
        to: absTo,
        label: formatShortImageSrc(u[0]),
        raw: u[0],
      });
    }
  }

  return chars.join("");
}

function addInactiveInlinePreviewDecorations(
  decorations: any[],
  lineFrom: number,
  rawLineText: string,
  selection: EditorSelection,
) {
  const shortUrlRanges: Array<{ from: number; to: number; label: string; raw: string }> = [];
  const lineText = maskImageAndLongUrls(rawLineText, lineFrom, selection, shortUrlRanges);
  for (const shortUrl of shortUrlRanges) {
    decorations.push(
      Decoration.replace({
        widget: new InlineTextWidget(shortUrl.label, "cm-live-short-url", shortUrl.raw),
      }).range(shortUrl.from, shortUrl.to),
    );
  }
  if (lineText.trim().length === 0) return;

  const hasTick = lineText.includes("`");
  const hasStarOrUnderscore = lineText.includes("*") || lineText.includes("_");
  const hasTilde = lineText.includes("~");
  const hasEquals = lineText.includes("=");
  const hasBracket = lineText.includes("[");

  let match: RegExpExecArray | null;
  if (hasTick) {
    const inlineCodeRegex = /(`)([^`\n]+)(`)/g;
    while ((match = inlineCodeRegex.exec(lineText)) !== null) {
      addInlineRange(decorations, lineFrom, match, { open: 1, content: 2, close: 3 }, "cm-live-code");
    }
  }

  if (hasStarOrUnderscore) {
    const strongRegex = /(\*\*|__)(?=\S)(.+?\S)(\1)/g;
    while ((match = strongRegex.exec(lineText)) !== null) {
      addInlineRange(decorations, lineFrom, match, { open: 1, content: 2, close: 3 }, "cm-live-strong");
    }
  }

  if (hasTilde) {
    const strikeRegex = /(~~)(?=\S)(.+?\S)(~~)/g;
    while ((match = strikeRegex.exec(lineText)) !== null) {
      addInlineRange(decorations, lineFrom, match, { open: 1, content: 2, close: 3 }, "cm-live-strike");
    }
  }

  if (hasEquals) {
    const highlightRegex = /(^|\s)(==)([^\s=](?:[^\n=]*?[^\s=])?)(==)(?=\s|[.,;:!?\x27\x22]|$)/g;
    while ((match = highlightRegex.exec(lineText)) !== null) {
      const prefix = match[1] || "";
      const marker = match[2];
      const content = match[3];
      const openFrom = lineFrom + match.index + prefix.length;
      const contentFrom = openFrom + marker.length;
      const contentTo = contentFrom + content.length;
      const closeTo = contentTo + marker.length;
      if (contentFrom < contentTo) {
        hideMarkdownSyntax(decorations, openFrom, contentFrom);
        decorations.push(Decoration.mark({ class: "cm-live-highlight" }).range(contentFrom, contentTo));
        hideMarkdownSyntax(decorations, contentTo, closeTo);
      }
    }
  }

  if (hasStarOrUnderscore) {
    const emphasisRegex = /(^|[^\w*])(\*|_)(?=\S)([^*_]+?\S)(\2)(?!\w)/g;
    while ((match = emphasisRegex.exec(lineText)) !== null) {
      const prefix = match[1] || "";
      const marker = match[2];
      const content = match[3];
      const openFrom = lineFrom + match.index + prefix.length;
      const contentFrom = openFrom + marker.length;
      const contentTo = contentFrom + content.length;
      const closeTo = contentTo + marker.length;
      if (contentFrom < contentTo) {
        hideMarkdownSyntax(decorations, openFrom, contentFrom);
        decorations.push(Decoration.mark({ class: "cm-live-emphasis" }).range(contentFrom, contentTo));
        hideMarkdownSyntax(decorations, contentTo, closeTo);
      }
    }
  }

  if (hasBracket) {
    const markdownLinkRegex = /(!?)\[([^\]\n]+)\]\(([^)\n]+)\)/g;
    while ((match = markdownLinkRegex.exec(lineText)) !== null) {
      if (match[1] === "!") continue;
      const fullFrom = lineFrom + match.index;
      const labelFrom = fullFrom + 1;
      const labelTo = labelFrom + match[2].length;
      const fullTo = fullFrom + match[0].length;
      if (labelFrom < labelTo) {
        hideMarkdownSyntax(decorations, fullFrom, labelFrom);
        decorations.push(
          Decoration.mark({
            class: "cm-live-link",
            attributes: { "data-tooltip": match[3] },
          }).range(labelFrom, labelTo),
        );
        hideMarkdownSyntax(decorations, labelTo, fullTo);
      }
    }

    if (lineText.includes("[[")) {
      const wikiLinkRegex = /\[\[([^\]\n|]+)(?:\|([^\]\n]+))?\]\]/g;
      while ((match = wikiLinkRegex.exec(lineText)) !== null) {
        const fullFrom = lineFrom + match.index;
        const target = match[1];
        const alias = match[2];
        if (alias) {
          const aliasFrom = fullFrom + 2 + target.length + 1;
          const aliasTo = aliasFrom + alias.length;
          if (aliasFrom < aliasTo) {
            hideMarkdownSyntax(decorations, fullFrom, aliasFrom);
            decorations.push(
              Decoration.mark({
                class: "cm-live-wikilink",
                attributes: { "data-link": target },
              }).range(aliasFrom, aliasTo),
            );
            hideMarkdownSyntax(decorations, aliasTo, fullFrom + match[0].length);
          }
        } else {
          const contentFrom = fullFrom + 2;
          const contentTo = contentFrom + target.length;
          if (contentFrom < contentTo) {
            hideMarkdownSyntax(decorations, fullFrom, contentFrom);
            decorations.push(
              Decoration.mark({
                class: "cm-live-wikilink",
                attributes: { "data-link": target },
              }).range(contentFrom, contentTo),
            );
            hideMarkdownSyntax(decorations, contentTo, fullFrom + match[0].length);
          }
        }
      }
    }
  }
}

function addInactiveInlineHTMLDecorations(
  decorations: any[],
  lineFrom: number,
  lineText: string,
) {
  if (!lineText.includes("<")) return;
  const htmlRegex = /(<([a-zA-Z]+)([^>]*)>)([\s\S]*?)(<\/\2>)/g;
  let match;
  while ((match = htmlRegex.exec(lineText)) !== null) {
    const openTag = match[1];
    const tagName = match[2].toLowerCase();
    const attrs = match[3];
    const content = match[4];
    const closeTag = match[5];

    // Calculate absolute offsets
    const openFrom = lineFrom + match.index;
    const contentFrom = openFrom + openTag.length;
    const contentTo = contentFrom + content.length;
    const closeTo = contentTo + closeTag.length;

    // Build the style/attributes object to apply to the content range
    const attributes: Record<string, string> = {
      class: "cm-live-html-content"
    };
    
    // Parse style attribute if present
    const styleMatch = attrs.match(/style=(["\x27])(.*?)\1/i);
    if (styleMatch) {
      let styleStr = styleMatch[2].trim().replace(/;+$/, "");
      if (/background-color\s*:/i.test(styleStr) || /background\s*:/i.test(styleStr)) {
        styleStr += "; color: #000000 !important;";
      }
      attributes.style = styleStr;
    }
    
    // Parse class attribute if present
    const classMatch = attrs.match(/class=(["\x27])(.*?)\1/i);
    if (classMatch) {
      attributes.class = "cm-live-html-content " + classMatch[2];
    }

    // Default styles for common tag names
    if (tagName === "u") {
      attributes.style = (attributes.style || "") + ";text-decoration:underline";
    } else if (tagName === "i" || tagName === "em") {
      attributes.style = (attributes.style || "") + ";font-style:italic";
    } else if (tagName === "b" || tagName === "strong") {
      attributes.style = (attributes.style || "") + ";font-weight:bold";
    } else if (tagName === "s" || tagName === "del") {
      attributes.style = (attributes.style || "") + ";text-decoration:line-through";
    } else if (tagName === "mark") {
      attributes.style = (attributes.style || "") + ";background-color:#ffff00;color:#000000 !important";
    }

    // Hide opening and closing tags
    hideMarkdownSyntax(decorations, openFrom, contentFrom);
    hideMarkdownSyntax(decorations, contentTo, closeTo);

    // Apply decorations to content range
    if (contentFrom < contentTo && Object.keys(attributes).length > 0) {
      decorations.push(
        Decoration.mark({ attributes }).range(contentFrom, contentTo)
      );
    }
  }
}

function classifyPreviousBlock(
  doc: Text,
  lineNumber: number,
  activeLinesSet: ReadonlySet<number>,
): "p" | "h1" | null {
  if (
    lineNumber > 1 &&
    doc.line(lineNumber - 1).text.trim() === "" &&
    activeLinesSet.has(lineNumber - 1)
  ) {
    return null;
  }
  const minLine = Math.max(1, lineNumber - 6);
  for (let ln = lineNumber - 1; ln >= minLine; ln--) {
    const text = doc.line(ln).text;
    if (text.trim() === "") continue;
    if (/^[ \t]*(?:<[a-zA-Z]+[^>]*>)?#\s/.test(text)) return "h1";
    if (
      /^[ \t]*(?:<[a-zA-Z]+[^>]*>)?#{2,6}\s/.test(text) ||
      /^\s*```/.test(text) ||
      /^\s*(?:[-*+]\s|\d+[.)]\s|>|\|)/.test(text) ||
      /^(?:-{3,}|\*{3,}|_{3,})$/.test(text.trim()) ||
      text.includes("![")
    ) {
      return null;
    }
    return "p";
  }
  return null;
}

function computeListIndent(
  doc: Text,
  lineNumber: number,
  currentIndent: number,
) {
  if (currentIndent <= 0) return { depth: 0, orderedParents: 0 };
  const levels = new Set<number>();
  let orderedParents = 0;
  let parentIndent = currentIndent;
  const minLine = Math.max(1, lineNumber - 64);
  for (let ln = lineNumber - 1; ln >= minLine; ln--) {
    const text = doc.line(ln).text;
    const match = text.match(/^(\s*)(?:[-*+]|(\d+)[.)])\s/);
    if (!match) break;
    const width = match[1].replace(/\t/g, "    ").length;
    if (width < currentIndent) levels.add(width);
    // Count only the nearest ancestor at each level, not its siblings.
    if (width < parentIndent) {
      parentIndent = width;
      if (match[2]) orderedParents++;
    }
  }
  const depth = Math.min(6, Math.max(1, levels.size));
  return { depth, orderedParents: Math.min(depth, orderedParents) };
}

function addInactiveBlockPreviewDecorations(
  decorations: any[],
  doc: Text,
  lineNumber: number,
  lineFrom: number,
  lineText: string,
  previousLineText: string,
  nextLineText: string,
  prevBlockKind: "p" | "h1" | null,
) {
  const indentText = lineText.match(/^\s*/)?.[0] || "";
  const indent = indentText.replace(/\t/g, "    ").length;
  const listMatch = lineText.match(/^(\s*)(?:<[a-zA-Z]+[^>]*>)?((?:[-*+])|\d+[.)])\s+(\[[ xX]\]\s+)?/);
  if (listMatch) {
    // Hide the leading spaces to let the padding handle the indentation cleanly
    if (listMatch[1].length > 0) {
      hideMarkdownSyntax(decorations, lineFrom, lineFrom + listMatch[1].length);
    }

    const tagMatch = listMatch[0].match(/^(?:\s*)(?:<[a-zA-Z]+[^>]*>)/);
    const offset = tagMatch ? tagMatch[0].length : listMatch[1].length;
    const markerFrom = lineFrom + offset;
    const markerTo = markerFrom + listMatch[2].length;
    const { depth, orderedParents } = computeListIndent(doc, lineNumber, indent);
    const isOrdered = /^\d/.test(listMatch[2]);

    const checkbox = listMatch[3];
    if (checkbox) {
      const checkboxFrom = markerTo + 1;
      const checkboxTo = checkboxFrom + checkbox.length;
      hideMarkdownSyntax(decorations, markerFrom, checkboxFrom);
      replaceMarkdownSyntax(
        decorations,
        checkboxFrom,
        checkboxTo,
        new CheckboxWidget(/\[[xX]\]/.test(checkbox)),
      );
    } else {
      const bulletGlyph = depth === 0 ? "•" : depth === 1 ? "◦" : "▪";
      const markerText = isOrdered ? listMatch[2] : bulletGlyph;
      replaceMarkdownSyntax(
        decorations,
        markerFrom,
        lineFrom + listMatch[0].length,
        new InlineTextWidget(markerText, "cm-live-list-marker"),
      );
    }

    const isFirstList = !/^\s*(?:[-*+]\s|\d+[.)]\s)/.test(previousLineText);
    const listKindClass = checkbox
      ? "cm-live-task-line"
      : `cm-live-list-line ${isOrdered ? "cm-live-list-ordered" : "cm-live-list-unordered"}`;
    const afterClass = isFirstList && prevBlockKind === "p" ? " cm-live-after-p" : "";
    decorations.push(
      Decoration.line({
        attributes: {
          ...(!checkbox && (isOrdered || orderedParents > 0) && {
            style: `--list-depth: ${depth}; --ordered-parents: ${orderedParents}; --list-digits: ${Math.max(2, listMatch[2].length - 1)}ch;`,
          }),
          class: `${listKindClass}${orderedParents && !checkbox ? " cm-live-under-ordered" : ""} cm-live-indent-${depth}${isFirstList ? " cm-live-list-first" : ""}${/^\s*(?:[-*+]\s|\d+[.)]\s)/.test(nextLineText) ? "" : " cm-live-list-last"}${afterClass}`,
        },
      }).range(lineFrom),
    );
    return;
  }

  const quoteMatch = lineText.match(/^(\s*)(?:<[a-zA-Z]+[^>]*>)?(>+\s*)/);
  if (quoteMatch) {
    // Hide the leading spaces
    if (quoteMatch[1].length > 0) {
      hideMarkdownSyntax(decorations, lineFrom, lineFrom + quoteMatch[1].length);
    }

    const tagMatch = quoteMatch[0].match(/^(?:\s*)(?:<[a-zA-Z]+[^>]*>)/);
    const offset = tagMatch ? tagMatch[0].length : quoteMatch[1].length;
    hideMarkdownSyntax(decorations, lineFrom + offset, lineFrom + offset + quoteMatch[2].length);

    const isFirstQuote = !/^\s*>/.test(previousLineText);
    const afterClass = isFirstQuote && prevBlockKind === "p" ? " cm-live-after-p" : "";
    decorations.push(
      Decoration.line({
        attributes: {
          class: `cm-live-blockquote-line${isFirstQuote ? " cm-live-blockquote-first" : ""}${/^\s*>/.test(nextLineText) ? "" : " cm-live-blockquote-last"}${afterClass}`,
        },
      }).range(lineFrom),
    );
  }
}

/**
 * Live Preview plugin — hides common Markdown syntax on non-active lines
 * and applies rendered styling while keeping the active line source-visible.
 */
const refreshLivePreviewAfterDrag = StateEffect.define<null>();

function markdownLivePreviewPlugin() {
  const headingRegex = /^([ \t]*)(?:<[a-zA-Z]+[^>]*>)?(#{1,6})\s/;
  const codeFenceRegex = /^\s*(?:`{3,}|~{3,})/;

  const plugin = ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      atomicRanges: DecorationSet = Decoration.none;
      private dragging = false;
      private lineCache = new DecorationLineCache<string, { decos: any[]; atoms: any[] }>();
      private readonly startDrag = (event: PointerEvent) => {
        if (event.button === 0) this.dragging = true;
      };
      private readonly endDrag = () => {
        if (!this.dragging) return;
        this.dragging = false;
        this.view.dispatch({ effects: refreshLivePreviewAfterDrag.of(null) });
      };

      constructor(private readonly view: EditorView) {
        const built = this.buildDecorations(view);
        this.decorations = built.decorations;
        this.atomicRanges = built.atomicRanges;
        view.dom.addEventListener("pointerdown", this.startDrag);
        window.addEventListener("pointerup", this.endDrag);
        window.addEventListener("pointercancel", this.endDrag);
      }

      destroy() {
        this.lineCache.clear();
        this.view.dom.removeEventListener("pointerdown", this.startDrag);
        window.removeEventListener("pointerup", this.endDrag);
        window.removeEventListener("pointercancel", this.endDrag);
      }

      update(update: ViewUpdate) {
        const commentsChanged = update.transactions.some((tr) =>
          tr.effects.some(
            (e) =>
              e.is(setCommentsEffect) ||
              e.is(setPendingCommentEffect) ||
              e.is(setActiveCommentEffect),
          ),
        );
        if (commentsChanged) {
          this.lineCache.clear();
        } else if (update.docChanged) {
          if (isPlainParagraphEdit(update)) {
            this.lineCache.clear();
            this.decorations = this.decorations.map(update.changes);
            this.atomicRanges = this.atomicRanges.map(update.changes);
            return;
          }
          invalidateLineCacheFromChanges(this.lineCache, update, (key: string) =>
            Number(key.slice(0, key.indexOf(":"))),
          );
        }
        if (
          update.docChanged ||
          (update.selectionSet && !this.dragging) ||
          update.viewportChanged ||
          commentsChanged ||
          foldedRanges(update.state) !== foldedRanges(update.startState) ||
          update.state.field(codeDisplays, false) !== update.startState.field(codeDisplays, false) ||
          update.transactions.some((tr) =>
            tr.effects.some((e) => e.is(refreshLivePreviewAfterDrag)),
          )
        ) {
          const built = this.buildDecorations(update.view);
          this.decorations = built.decorations;
          this.atomicRanges = built.atomicRanges;
        }
      }

      buildDecorations(view: EditorView): { decorations: DecorationSet; atomicRanges: DecorationSet } {
        const decorations: any[] = [];
        const atomicList: any[] = [];
        const state = view.state;
        const doc = state.doc;
        const selection = state.selection;
        const commentState = view.state.field(commentStateField, false);
        const comments = commentState?.comments || [];
        const activeCommentId = commentState?.activeId || null;

        // Get the set of lines that have a cursor
        const activeLinesSet = new Set<number>();
        for (const range of selection.ranges) {
          const startLine = doc.lineAt(range.from).number;
          const endLine = doc.lineAt(range.to).number;
          for (let l = startLine; l <= endLine; l++) {
            activeLinesSet.add(l);
          }
        }

        for (const { from, to } of view.visibleRanges) {
          const startLineNum = doc.lineAt(from).number;
          const endLineNum = doc.lineAt(to).number;

          let inCodeBlock = false;
          let opening: ReturnType<typeof doc.line> | undefined;
          const display = (line: ReturnType<typeof doc.line>) =>
            state.field(codeDisplays, false)?.get(line.from) ?? { numbers: false, wrap: view.lineWrapping };
          const initialPos = doc.line(startLineNum).from;
          try {
            const treeNode = syntaxTree(state).resolve(initialPos, 1);
            let curr: any = treeNode;
            while (curr) {
              if (curr.name === "FencedCode" || curr.name === "CodeBlock") {
                inCodeBlock = curr.name === "CodeBlock" || curr.from < initialPos;
                if (curr.name === "FencedCode") opening = doc.lineAt(curr.from);
                break;
              }
              curr = curr.parent;
            }
          } catch {
            for (let check = Math.max(1, startLineNum - 100); check < startLineNum; check++) {
              if (codeFenceRegex.test(doc.line(check).text)) {
                inCodeBlock = !inCodeBlock;
              }
            }
          }

          for (let i = startLineNum; i <= endLineNum; i++) {
            const line = doc.line(i);
            const isFence = codeFenceRegex.test(line.text);
            const match = headingRegex.exec(line.text);
            const isActive = activeLinesSet.has(i);

            const mark = isFence ? syntaxTree(state).resolve(line.from + line.text.search(/\S/), 1) : null;
            if (mark && (!inCodeBlock || mark.name === "CodeMark")) {
              const fence = mark.name === "CodeMark" ? mark.parent : null;
              if (fence?.name === "FencedCode") inCodeBlock = fence.firstChild?.from !== mark.from;
              opening = inCodeBlock ? undefined : line;
              const folded = !inCodeBlock && isCodeFolded(view, line.to);
              const hasTools = !inCodeBlock && fence?.lastChild?.name === "CodeMark" && fence.lastChild.from > line.to;
              decorations.push(
                Decoration.line({
                  attributes: {
                    class: `cm-live-codeblock-line cm-live-codeblock-fence ${inCodeBlock ? "cm-live-codeblock-last" : "cm-live-codeblock-first"}${isActive ? "" : " cm-live-codeblock-fence-hidden"}`,
                  },
                }).range(line.from),
              );
              if (hasTools && (!isActive || folded)) {
                replaceMarkdownSyntax(decorations, line.from, line.to,
                  new CodeToolsWidget(line.text.replace(codeFenceRegex, "").trim().split(/\s+/, 1)[0], folded, display(line)));
              } else if (!isActive) {
                hideMarkdownSyntax(decorations, line.from, line.to);
              }
              inCodeBlock = !inCodeBlock && !folded;
              continue;
            }

            if (inCodeBlock) {
              const mode = opening && display(opening);
              const attributes: Record<string, string> = { class: "cm-live-codeblock-line" };
              if (mode) attributes.class += mode.wrap ? " cm-code-wrap" : " cm-code-pan";
              if (mode?.numbers && opening) attributes["data-code-line"] = String(i - opening.number);
              decorations.push(
                Decoration.line({
                  attributes,
                }).range(line.from),
              );
              continue;
            }

            if (line.text.trim() === "") {
              decorations.push(Decoration.line({ attributes: { class: `cm-live-blank-line${isActive ? " cm-live-blank-active" : ""}` } }).range(line.from));
              continue;
            }

            if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(line.text.trim()) &&
              (i === 1 || doc.line(i - 1).text.trim() === "")) {
              const prevBlock = classifyPreviousBlock(doc, i, activeLinesSet);
              decorations.push(Decoration.line({ attributes: { class: `cm-live-rule-line${prevBlock === "p" ? " cm-live-after-p" : ""}` } }).range(line.from));
              decorations.push(Decoration.replace({ widget: new HorizontalRuleWidget() }).range(line.from, line.to));
              continue;
            }

            if (line.text.includes("![")) {
              decorations.push(Decoration.line({ attributes: { class: "cm-live-image-line" } }).range(line.from));
              const trimmedLine = line.text.trim();
              if (MARKDOWN_IMAGE_SINGLE_REGEX.test(trimmedLine) || WIKI_IMAGE_SINGLE_REGEX.test(trimmedLine)) {
                continue;
              }
            }

            // Callout block detection
            const calloutMatch = line.text.match(/^[ \t]*(?:<[a-zA-Z]+[^>]*>)?>+[ \t]*\[!(\w+)\]([+-]?)(?:[ \t]+(.*?))?[ \t]*$/i);
            if (calloutMatch) {
              const calloutStart = i;
              const calloutType = calloutMatch[1].toLowerCase();
              const foldChar = calloutMatch[2];
              const isFoldable = foldChar === "+" || foldChar === "-";
              const isCollapsed = foldChar === "-";
              const customTitle = calloutMatch[3]?.trim();
              const displayTitle = customTitle || defaultCalloutTitle(calloutType);

              // Collect callout lines
              let calloutEnd = i;
              while (calloutEnd + 1 <= doc.lines && /^[ \t]*(?:<[a-zA-Z]+[^>]*>)?>+/.test(doc.line(calloutEnd + 1).text)) {
                // If the next line is a new callout header, stop this callout block
                if (/^[ \t]*(?:<[a-zA-Z]+[^>]*>)?>+[ \t]*\[!\w+\]/i.test(doc.line(calloutEnd + 1).text)) {
                  break;
                }
                calloutEnd++;
              }

              let isCalloutFocused = false;
              for (let c = calloutStart; c <= calloutEnd; c++) {
                if (activeLinesSet.has(c)) {
                  isCalloutFocused = true;
                  break;
                }
              }

              if (!isCalloutFocused) {
                const bodyLines: string[] = [];
                for (let c = calloutStart + 1; c <= calloutEnd; c++) {
                  const lText = doc.line(c).text;
                  const stripped = lText.replace(/^[ \t]*(?:<[a-zA-Z]+[^>]*>)?>+[ \t]?/, "");
                  bodyLines.push(stripped);
                }
                const bodyText = bodyLines.join("\n");

                // Replace calloutStart line content with the rendered MarkdownCalloutWidget
                decorations.push(
                  Decoration.replace({
                    widget: new MarkdownCalloutWidget(calloutType, displayTitle, bodyText, calloutStart, calloutEnd, isFoldable, isCollapsed),
                  }).range(line.from, line.to),
                );

                // Hide subsequent callout lines within their own line boundaries without replacing line breaks
                for (let j = calloutStart + 1; j <= calloutEnd; j++) {
                  const subLine = doc.line(j);
                  if (subLine.from < subLine.to) {
                    decorations.push(
                      Decoration.replace({
                        widget: new EmptyInlineWidget(),
                      }).range(subLine.from, subLine.to),
                    );
                  }
                  decorations.push(
                    Decoration.line({
                      attributes: {
                        class: "cm-hidden-line",
                        style: "display: none !important; height: 0 !important; min-height: 0 !important; padding: 0 !important; margin: 0 !important; line-height: 0 !important; overflow: hidden !important;",
                      },
                    }).range(subLine.from),
                  );
                }

                i = calloutEnd;
                continue;
              } else {
                // Focused mode: user clicked into the callout to edit
                for (let c = calloutStart; c <= calloutEnd; c++) {
                  const cLine = doc.line(c);
                  const isCurrentActive = activeLinesSet.has(c);
                  const isFirst = c === calloutStart;
                  const isLast = c === calloutEnd;

                  const positionClass = isFirst && isLast
                    ? "cm-live-callout-first cm-live-callout-last"
                    : isFirst
                    ? "cm-live-callout-first"
                    : isLast
                    ? "cm-live-callout-last"
                    : "cm-live-callout-mid";

                  decorations.push(
                    Decoration.line({
                      attributes: {
                        class: `cm-live-callout-line ${positionClass} cm-live-callout-${calloutType}`,
                      },
                    }).range(cLine.from),
                  );

                  if (isFirst) {
                    if (!isCurrentActive) {
                      decorations.push(
                        Decoration.replace({
                          widget: new InlineTextWidget(displayTitle, "cm-live-callout-title"),
                        }).range(cLine.from, cLine.to),
                      );
                    }
                  } else {
                    if (!isCurrentActive) {
                      const prefixMatch = cLine.text.match(/^[ \t]*(?:<[a-zA-Z]+[^>]*>)?>+[ \t]?/);
                      if (prefixMatch) {
                        hideMarkdownSyntax(decorations, cLine.from, cLine.from + prefixMatch[0].length);
                      }
                    }
                  }
                }

                i = calloutEnd;
                continue;
              }
            }

            if (
              isTableRow(line.text) &&
              i < doc.lines &&
              isTableSeparator(doc.line(i + 1).text)
            ) {
              const tableStart = i;
              const tableRows: string[] = [line.text, doc.line(i + 1).text];
              let tableEnd = i + 1;
              while (tableEnd + 1 <= doc.lines && isTableRow(doc.line(tableEnd + 1).text)) {
                tableEnd++;
                tableRows.push(doc.line(tableEnd).text);
              }

              // Replace tableStart line content with the rendered MarkdownTableWidget
              decorations.push(
                Decoration.replace({
                  widget: new MarkdownTableWidget(tableRows, tableStart, comments, activeCommentId),
                }).range(line.from, line.to),
              );

              // Hide subsequent table lines within their own line boundaries without replacing line breaks (\n)
              for (let j = tableStart + 1; j <= tableEnd; j++) {
                const subLine = doc.line(j);
                if (subLine.from < subLine.to) {
                  decorations.push(
                    Decoration.replace({
                      widget: new EmptyInlineWidget(),
                    }).range(subLine.from, subLine.to),
                  );
                }
                decorations.push(
                  Decoration.line({
                    attributes: { style: "display: none;" },
                  }).range(subLine.from),
                );
              }

              i = tableEnd;
              continue;
            }

            let lineHasSelection = false;
            for (const range of selection.ranges) {
              if (range.from <= line.to && range.to >= line.from) {
                lineHasSelection = true;
                break;
              }
            }
            const cacheKey = lineHasSelection
              ? null
              : `${i}:${inCodeBlock ? 1 : 0}:${isActive ? 1 : 0}:${activeLinesSet.has(i - 1) ? 1 : 0}`;
            if (cacheKey) {
              const cachedEntry = this.lineCache.get(cacheKey);
              if (cachedEntry) {
                for (let k = 0; k < cachedEntry.decos.length; k++) {
                  decorations.push(cachedEntry.decos[k]);
                }
                for (let k = 0; k < cachedEntry.atoms.length; k++) {
                  atomicList.push(cachedEntry.atoms[k]);
                }
                continue;
              }
            }

            const lineDecos: any[] = [];

            if (match) {
              const level = match[2].length;

              // Live Preview keeps the heading's rendered text aligned even
              // when this line owns the saved cursor. The source marker stays
              // in the document and can still be changed via heading actions.
              const tagMatch = match[0].match(/^(?:[ \t]*)(?:<[a-zA-Z]+[^>]*>)/);
              const offset = tagMatch ? tagMatch[0].length : match[1].length;
              const hashesLength = match[2].length + 1;
              hideMarkdownSyntax(lineDecos, line.from + offset, line.from + offset + hashesLength);

              const alignment = line.text.match(headingAlignment);
              if (alignment) hideMarkdownSyntax(lineDecos, line.to - alignment[0].length, line.to);
              const prevKind = level >= 2 ? classifyPreviousBlock(doc, i, activeLinesSet) : null;
              const afterClass = prevKind === "h1" ? " cm-live-after-h1" : prevKind === "p" ? " cm-live-after-p" : "";
              lineDecos.push(
                Decoration.line({
                  attributes: {
                    class: `cm-heading-${level}${afterClass}`,
                    ...(alignment && { style: "text-align: " + alignment[1] }),
                  },
                }).range(line.from),
              );
            }

            const paragraph = !match && !isFence && !line.text.includes("![") &&
              !/^\s*(?:[-*+]\s|\d+[.)]\s|>\s?|\|)/.test(line.text);
            if (paragraph) {
              lineDecos.push((lineHasSelection ? activeParagraph : inactiveParagraph).range(line.from));
              const nextLine = i < doc.lines ? doc.line(i + 1).text : "";
              if (
                i === doc.lines ||
                headingRegex.test(nextLine) ||
                codeFenceRegex.test(nextLine) ||
                /^\s*(?:[-*+]\s|\d+[.)]\s|>|(?:-{3,}|\*{3,}|_{3,})\s*$)/.test(nextLine)
              ) {
                lineDecos.push(Decoration.line({ attributes: { class: "cm-live-paragraph-end" } }).range(line.from));
              }
            }

            // Keep rendered formatting in place as the cursor moves. The
            // Markdown source remains in EditorState for editing and undo.
            addInactiveBlockPreviewDecorations(
              lineDecos,
              doc,
              i,
              line.from,
              line.text,
              i > 1 ? doc.line(i - 1).text : "",
              i < doc.lines ? doc.line(i + 1).text : "",
              classifyPreviousBlock(doc, i, activeLinesSet),
            );
            addInactiveInlinePreviewDecorations(lineDecos, line.from, line.text, selection);
            if (line.text.length <= 8000 && !line.text.includes("data:image/")) {
              addInactiveInlineHTMLDecorations(lineDecos, line.from, line.text);
            }
            const lineAtoms: any[] = [];
            for (let k = 0; k < lineDecos.length; k++) {
              const entry = lineDecos[k];
              decorations.push(entry);
              const widget = entry.value?.spec?.widget;
              if (
                entry.from < entry.to &&
                (widget instanceof EmptyInlineWidget ||
                  widget instanceof InlineTextWidget ||
                  widget instanceof CheckboxWidget)
              ) {
                lineAtoms.push(entry);
                atomicList.push(entry);
              }
            }
            if (cacheKey) {
              this.lineCache.set(cacheKey, { decos: lineDecos, atoms: lineAtoms });
            }
          }
        }

        return {
          decorations: Decoration.set(decorations, true),
          atomicRanges: Decoration.set(atomicList, true),
        };
      }
    },
    {
      decorations: (v) => v.decorations,
    },
  );

  return [
    plugin,
    EditorView.atomicRanges.of((view) => view.plugin(plugin)?.atomicRanges ?? Decoration.none),
  ];
}

const INLINE_PHRASE_STOP_WORDS = new Set([
  "the", "a", "an", "and", "or", "but", "in", "on", "at", "to", "for",
  "of", "with", "by", "from", "is", "are", "was", "were", "be", "been",
  "being", "this", "that", "these", "those", "it", "its", "they", "them",
  "their", "you", "your", "we", "our", "i", "me", "my", "as", "if", "then",
  "also", "very", "just", "really", "about", "into", "over", "after", "before",
]);

interface ParsedListLine {
  lineNumber: number;
  from: number;
  to: number;
  indent: string;
  marker: string;
  hasChecklist: boolean;
  content: string;
}

interface SectionHeading {
  lineNumber: number;
  level: number;
  title: string;
}

interface ActiveListSectionContext {
  heading: SectionHeading;
  sectionStartLine: number;
  sectionEndLine: number;
  sectionContent: string;
  listItems: ParsedListLine[];
  activeList: ParsedListLine;
  listPrefix: string;
  anchorPos: number;
  anchorLine: number;
  replaceFrom: number;
  replaceTo: number;
  isPlaceholderLine: boolean;
}

const SECTION_HEADING_REGEX = /^(#{2,6})\s+(.+?)\s*$/;
const SECTION_LIST_ITEM_REGEX = /^(\s*)([-*+]\s+)(\[[ xX]\]\s+)?(.+?)\s*$/;
const SECTION_LIST_PLACEHOLDER_REGEX = /^(\s*)([-*+]\s+)(\[[ xX]\]\s*)?$/;
const SECTION_STOP_WORDS = new Set([
  ...INLINE_PHRASE_STOP_WORDS,
  "todo",
  "tasks",
  "notes",
  "items",
  "list",
  "section",
]);

const SECTION_GENERATION_SIMILARITY_FLOOR = 0.38;
const SECTION_PRIMARY_RELEVANCE_THRESHOLD = 0.48;
const SECTION_DISPLAY_CAP = 2;
const SECTION_FORCED_MINIMUM_RELEVANCE_FLOOR = 0.34;
const SECTION_SEMANTIC_DUPLICATE_OVERLAP = 0.72;
const SUGGESTION_STABILITY_WINDOW_MS = 2600;
const SUGGESTION_SIGNIFICANT_IMPROVEMENT_DELTA = 0.12;
const INTENT_SHIFT_COSINE_THRESHOLD = 0.5;
const INTENT_SHIFT_RESET_WINDOW_MS = 1800;
const SECTION_EXPLORATION_BOOST_WEIGHT = 0.15;
const CONFIDENCE_HIGH_SIMILARITY = 0.72;
const CONFIDENCE_MEDIUM_SIMILARITY = 0.56;
const SECTION_SUGGESTION_DEBUG =
  typeof import.meta !== "undefined" && Boolean(import.meta.env?.DEV);

const SECTION_INTENT_FALLBACK_RULES: Array<{ pattern: RegExp; keywords: string[] }> = [
  {
    pattern: /\b(learn|study|reading|research|explore|practice|skills?)\b/i,
    keywords: [
      "learn",
      "learning",
      "guide",
      "basics",
      "fundamentals",
      "concept",
      "course",
      "practice",
      "tutorial",
      "skill",
      "skills",
    ],
  },
  {
    pattern: /\b(project|build|roadmap|planning|milestone|deliver)\b/i,
    keywords: ["project", "planning", "roadmap", "implementation", "architecture", "workflow"],
  },
  {
    pattern: /\b(career|work|job|interview)\b/i,
    keywords: ["career", "interview", "resume", "networking", "skills", "development"],
  },
  {
    pattern: /\b(finance|money|invest|budget)\b/i,
    keywords: ["finance", "budget", "investment", "savings", "tax", "planning"],
  },
  {
    pattern: /\b(health|fitness|wellness)\b/i,
    keywords: ["health", "fitness", "exercise", "sleep", "nutrition", "wellness"],
  },
];

interface SectionSuggestionPlan {
  suggestions: EnrichedSuggestion[];
  lowConfidencePaths: Set<string>;
  deferredMinimum: boolean;
  topSignalScore: number;
}

function normalizeSuggestionText(value: string): string {
  return value
    .toLowerCase()
    .replace(/\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g, "$1")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenizeSectionText(value: string): string[] {
  return normalizeSuggestionText(value)
    .split(" ")
    .filter((token) => token.length > 2 && !SECTION_STOP_WORDS.has(token));
}

function tokenOverlapScore(source: string[], target: string[]): number {
  if (source.length === 0 || target.length === 0) return 0;
  const targetSet = new Set(target);
  const overlap = source.filter((token) => targetSet.has(token)).length;
  return overlap / Math.max(1, Math.min(source.length, target.length));
}

function buildRecencyWeightedTokenMap(items: ParsedListLine[]): Map<string, number> {
  const weights = new Map<string, number>();
  items.forEach((item, index) => {
    const decay = Math.max(0.5, 1 - index * 0.22);
    const tokens = tokenizeSectionText(item.content);
    for (const token of tokens) {
      const current = weights.get(token) || 0;
      if (decay > current) {
        weights.set(token, decay);
      }
    }
  });
  return weights;
}

function weightedTokenOverlapScore(
  weightedSourceTokens: Map<string, number>,
  targetTokens: string[],
): number {
  if (weightedSourceTokens.size === 0 || targetTokens.length === 0) return 0;
  const uniqueTarget = new Set(targetTokens);
  let overlap = 0;
  uniqueTarget.forEach((token) => {
    overlap += weightedSourceTokens.get(token) || 0;
  });
  return overlap / Math.max(1, Math.min(weightedSourceTokens.size, uniqueTarget.size));
}

function buildTokenFrequencyMap(value: string): Map<string, number> {
  const map = new Map<string, number>();
  const tokens = tokenizeSectionText(value);
  for (const token of tokens) {
    map.set(token, (map.get(token) || 0) + 1);
  }
  return map;
}

function cosineSimilarityFromTokenMaps(
  a: Map<string, number>,
  b: Map<string, number>,
): number {
  if (a.size === 0 || b.size === 0) return 0;

  let dot = 0;
  let normA = 0;
  let normB = 0;

  for (const [, value] of a) {
    normA += value * value;
  }
  for (const [, value] of b) {
    normB += value * value;
  }
  if (normA === 0 || normB === 0) return 0;

  for (const [token, value] of a) {
    const other = b.get(token);
    if (!other) continue;
    dot += value * other;
  }

  return dot / Math.sqrt(normA * normB);
}

function buildIntentContextSnapshot(
  doc: EditorState["doc"],
  cursorPos: number,
  sectionContext: ActiveListSectionContext | null,
): string {
  if (sectionContext) {
    const recentItems = sectionContext.listItems
      .filter((item) => item.lineNumber <= sectionContext.anchorLine)
      .sort((a, b) => b.lineNumber - a.lineNumber)
      .slice(0, 4)
      .map((item) => item.content)
      .join(" ");

    return [
      sectionContext.heading.title,
      recentItems,
      sectionContext.activeList.content,
      sectionContext.sectionContent,
    ]
      .filter(Boolean)
      .join("\n");
  }

  const cursorLine = doc.lineAt(cursorPos).number;
  const startLine = Math.max(1, cursorLine - 2);
  const endLine = Math.min(doc.lines, cursorLine + 2);
  const lines: string[] = [];
  for (let lineNumber = startLine; lineNumber <= endLine; lineNumber++) {
    lines.push(doc.line(lineNumber).text);
  }
  return lines.join("\n");
}

function resolveSuggestionConfidence(
  similarity: number,
  forceLowConfidence = false,
): "high" | "medium" | "low" {
  if (forceLowConfidence) return "low";
  if (similarity >= CONFIDENCE_HIGH_SIMILARITY) return "high";
  if (similarity >= CONFIDENCE_MEDIUM_SIMILARITY) return "medium";
  return "low";
}

function extractSectionIntentFallbackKeywords(headingTitle: string): string[] {
  const matched = SECTION_INTENT_FALLBACK_RULES.filter((rule) =>
    rule.pattern.test(headingTitle),
  );
  if (matched.length === 0) return [];
  return [...new Set(matched.flatMap((rule) => rule.keywords))];
}

function keywordOverlapScore(candidateTokens: string[], keywords: string[]): number {
  if (candidateTokens.length === 0 || keywords.length === 0) return 0;
  const keywordSet = new Set(keywords);
  const overlap = candidateTokens.filter((token) => keywordSet.has(token)).length;
  return overlap / Math.max(1, Math.min(candidateTokens.length, keywords.length));
}

function normalizedTextOverlap(a: string, b: string): number {
  const tokensA = tokenizeSectionText(a);
  const tokensB = tokenizeSectionText(b);
  if (tokensA.length === 0 || tokensB.length === 0) return 0;

  const setA = new Set(tokensA);
  const setB = new Set(tokensB);
  let intersection = 0;
  setA.forEach((token) => {
    if (setB.has(token)) intersection += 1;
  });
  return intersection / Math.max(1, Math.min(setA.size, setB.size));
}

function looksLikeMinorVariation(a: string, b: string): boolean {
  const normalizedA = normalizeSuggestionText(a);
  const normalizedB = normalizeSuggestionText(b);
  if (!normalizedA || !normalizedB) return false;
  if (normalizedA === normalizedB) return true;

  if (
    Math.min(normalizedA.length, normalizedB.length) >= 6 &&
    (normalizedA.includes(normalizedB) || normalizedB.includes(normalizedA))
  ) {
    return true;
  }

  return normalizedTextOverlap(normalizedA, normalizedB) >= SECTION_SEMANTIC_DUPLICATE_OVERLAP;
}

function parseListLine(
  lineText: string,
  lineNumber: number,
  from: number,
  to: number,
): ParsedListLine | null {
  const match = lineText.match(SECTION_LIST_ITEM_REGEX);
  if (!match) return null;

  return {
    lineNumber,
    from,
    to,
    indent: match[1] || "",
    marker: match[2] || "- ",
    hasChecklist: Boolean(match[3]),
    content: (match[4] || "").trim(),
  };
}

function findNearestHeading(
  doc: EditorState["doc"],
  cursorLineNumber: number,
): SectionHeading | null {
  for (let lineNumber = cursorLineNumber; lineNumber >= 1; lineNumber--) {
    const line = doc.line(lineNumber);
    const match = line.text.match(SECTION_HEADING_REGEX);
    if (!match) continue;

    return {
      lineNumber,
      level: match[1].length,
      title: (match[2] || "").trim(),
    };
  }

  return null;
}

function findSectionEndLine(
  doc: EditorState["doc"],
  headingLineNumber: number,
  headingLevel: number,
): number {
  for (let lineNumber = headingLineNumber + 1; lineNumber <= doc.lines; lineNumber++) {
    const line = doc.line(lineNumber);
    const match = line.text.match(SECTION_HEADING_REGEX);
    if (!match) continue;

    const level = match[1].length;
    if (level <= headingLevel) {
      return lineNumber - 1;
    }
  }

  return doc.lines;
}

function detectActiveListSectionContext(
  doc: EditorState["doc"],
  cursorPos: number,
): ActiveListSectionContext | null {
  const cursorLine = doc.lineAt(cursorPos);
  const cursorLineNumber = cursorLine.number;

  const heading = findNearestHeading(doc, cursorLineNumber);
  if (!heading) return null;

  const sectionStartLine = heading.lineNumber + 1;
  const sectionEndLine = findSectionEndLine(doc, heading.lineNumber, heading.level);
  if (sectionStartLine > sectionEndLine) return null;
  if (cursorLineNumber < sectionStartLine || cursorLineNumber > sectionEndLine) return null;

  const sectionLines: string[] = [];
  const listItems: ParsedListLine[] = [];

  for (let lineNumber = sectionStartLine; lineNumber <= sectionEndLine; lineNumber++) {
    const line = doc.line(lineNumber);
    sectionLines.push(line.text);
    const parsed = parseListLine(line.text, lineNumber, line.from, line.to);
    if (parsed) listItems.push(parsed);
  }

  if (listItems.length === 0) return null;

  let activeList = parseListLine(
    cursorLine.text,
    cursorLineNumber,
    cursorLine.from,
    cursorLine.to,
  );
  let listPrefix = "";
  let isPlaceholderLine = false;
  let replaceFrom = cursorLine.to;
  let replaceTo = cursorLine.to;

  if (activeList) {
    listPrefix = `${activeList.indent}${activeList.marker}${activeList.hasChecklist ? "[ ] " : ""}`;
  } else {
    const placeholder = cursorLine.text.match(SECTION_LIST_PLACEHOLDER_REGEX);

    if (placeholder) {
      const hasNearbyList = listItems.some(
        (item) => Math.abs(item.lineNumber - cursorLineNumber) <= 2,
      );
      if (!hasNearbyList) return null;

      activeList = {
        lineNumber: cursorLineNumber,
        from: cursorLine.from,
        to: cursorLine.to,
        indent: placeholder[1] || "",
        marker: placeholder[2] || "- ",
        hasChecklist: Boolean(placeholder[3]),
        content: "",
      };
      listPrefix = `${activeList.indent}${activeList.marker}${activeList.hasChecklist ? "[ ] " : ""}`;
      isPlaceholderLine = true;
      replaceFrom = cursorLine.from;
      replaceTo = cursorLine.to;
    } else if (cursorLine.text.trim() === "") {
      const previousLineNumber = cursorLineNumber - 1;
      if (previousLineNumber < sectionStartLine) return null;

      const previousLine = doc.line(previousLineNumber);
      const previousList = parseListLine(
        previousLine.text,
        previousLineNumber,
        previousLine.from,
        previousLine.to,
      );
      if (!previousList || cursorLineNumber - previousList.lineNumber > 1) return null;

      activeList = previousList;
      listPrefix = `${previousList.indent}${previousList.marker}${previousList.hasChecklist ? "[ ] " : ""}`;
      isPlaceholderLine = true;
      replaceFrom = cursorLine.from;
      replaceTo = cursorLine.to;
    } else {
      return null;
    }
  }

  if (!activeList) return null;

  return {
    heading,
    sectionStartLine,
    sectionEndLine,
    sectionContent: sectionLines.join("\n"),
    listItems,
    activeList,
    listPrefix,
    anchorPos: isPlaceholderLine ? replaceTo : activeList.to,
    anchorLine: isPlaceholderLine ? cursorLineNumber : activeList.lineNumber,
    replaceFrom,
    replaceTo,
    isPlaceholderLine,
  };
}

function buildSectionScopedSuggestions(
  context: ActiveListSectionContext,
  candidates: EnrichedSuggestion[],
  debugSource = "section-primary",
  allowForcedMinimum = false,
  resetBias = false,
): SectionSuggestionPlan {
  if (candidates.length === 0) {
    return {
      suggestions: [],
      lowConfidencePaths: new Set(),
      deferredMinimum: false,
      topSignalScore: 0,
    };
  }

  const recentListItems = [...context.listItems]
    .filter((item) => item.lineNumber <= context.anchorLine)
    .sort((a, b) => b.lineNumber - a.lineNumber)
    .slice(0, 3);
  const recentTokenWeights = buildRecencyWeightedTokenMap(recentListItems);

  const sectionIntentTokens = tokenizeSectionText(context.heading.title);
  const sectionContextTokens = tokenizeSectionText(context.sectionContent);
  const fallbackIntentKeywords = extractSectionIntentFallbackKeywords(
    context.heading.title,
  );

  const existingItems = new Set(
    context.listItems
      .map((item) => normalizeSuggestionText(item.content))
      .filter(Boolean),
  );

  const generationCandidates = candidates
    .filter((candidate, index, source) =>
      source.findIndex((item) => item.path === candidate.path) === index,
    )
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, 30);

  const afterSimilarityFilter = generationCandidates.filter(
    (candidate) => candidate.similarity >= SECTION_GENERATION_SIMILARITY_FLOOR,
  );

  const withSectionSignals = afterSimilarityFilter
    .map((candidate) => {
      const candidateTokens = tokenizeSectionText(
        `${candidate.title} ${candidate.sharedConcepts.join(" ")}`,
      );
      const recentListOverlap = weightedTokenOverlapScore(
        recentTokenWeights,
        candidateTokens,
      );
      const intentOverlap = tokenOverlapScore(sectionIntentTokens, candidateTokens);
      const contextOverlap = tokenOverlapScore(sectionContextTokens, candidateTokens);
      const keywordOverlap = keywordOverlapScore(
        candidateTokens,
        fallbackIntentKeywords,
      );
      const hasSectionSignal =
        recentListOverlap > 0 || intentOverlap > 0 || contextOverlap > 0 || keywordOverlap > 0;

      const recencyRelevanceWeight = resetBias ? 0.06 : 0.2;
      const contextRelevanceWeight = resetBias ? 0.15 : 0.11;
      const intentRelevanceWeight = resetBias ? 0.11 : 0.08;
      const keywordRelevanceWeight = resetBias ? 0.07 : 0.05;

      const relevance =
        candidate.similarity +
        recentListOverlap * recencyRelevanceWeight +
        contextOverlap * contextRelevanceWeight +
        intentOverlap * intentRelevanceWeight +
        keywordOverlap * keywordRelevanceWeight;

      const fallbackRelevance = resetBias
        ? contextOverlap * 0.38 +
        intentOverlap * 0.28 +
        keywordOverlap * 0.2 +
        candidate.similarity * 0.14
        : recentListOverlap * 0.52 +
        contextOverlap * 0.24 +
        intentOverlap * 0.12 +
        keywordOverlap * 0.08 +
        candidate.similarity * 0.04;

      // Fallback exploration should only nudge rank order, never dominate strong matches.
      const explorationBoost = Math.max(0, 1 - recentListOverlap) * SECTION_EXPLORATION_BOOST_WEIGHT;

      return {
        candidate,
        relevance,
        fallbackRelevance,
        explorationBoost,
        recentListOverlap,
        intentOverlap,
        contextOverlap,
        keywordOverlap,
        hasSectionSignal,
      };
    })
    .filter((entry) => entry.hasSectionSignal);

  const existingItemTexts = context.listItems
    .map((item) => item.content)
    .filter(Boolean);

  const seenTitles: string[] = [];
  const afterDedup = withSectionSignals.filter((entry) => {
    const normalizedTitle = normalizeSuggestionText(entry.candidate.title);
    if (!normalizedTitle) return false;
    if (existingItems.has(normalizedTitle)) return false;
    if (existingItemTexts.some((itemText) => looksLikeMinorVariation(entry.candidate.title, itemText))) {
      return false;
    }
    if (seenTitles.some((seen) => looksLikeMinorVariation(seen, entry.candidate.title))) {
      return false;
    }
    seenTitles.push(entry.candidate.title);
    return true;
  });

  const primary = afterDedup
    .filter((entry) => entry.relevance >= SECTION_PRIMARY_RELEVANCE_THRESHOLD && entry.candidate.similarity >= 0.35)
    .sort((a, b) => b.relevance - a.relevance);

  const lowConfidencePaths = new Set<string>();
  const finalEntries = primary.slice(0, SECTION_DISPLAY_CAP);
  const deferredMinimum = false;

  const suggestions = finalEntries
    .slice(0, SECTION_DISPLAY_CAP)
    .map((entry) => entry.candidate);
  const topSignalScore = finalEntries[0]
    ? Math.max(
      finalEntries[0].relevance,
      finalEntries[0].fallbackRelevance + finalEntries[0].explorationBoost * 0.35,
    )
    : 0;

  if (SECTION_SUGGESTION_DEBUG) {
    console.debug("[section-suggestions]", {
      source: debugSource,
      heading: context.heading.title,
      totalCandidates: generationCandidates.length,
      afterSimilarityFilter: afterSimilarityFilter.length,
      afterSectionFilter: withSectionSignals.length,
      afterDeduplication: afterDedup.length,
      finalDisplayed: suggestions.length,
      usedFallback: primary.length === 0 && suggestions.length > 0,
      forcedMinimum:
        allowForcedMinimum &&
        primary.length === 0 &&
        suggestions.length > 0 &&
        lowConfidencePaths.size > 0,
      deferredMinimum,
      allowForcedMinimum,
      resetBias,
    });
  }

  return { suggestions, lowConfidencePaths, deferredMinimum, topSignalScore };
}



function wireSuggestionAction(
  button: HTMLButtonElement,
  callback: () => void,
): void {
  button.tabIndex = -1;
  button.setAttribute("contenteditable", "false");
  button.addEventListener("mousedown", (event) => {
    event.preventDefault();
  });
  button.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    callback();
  });
}



class EndOfNoteSuggestionsWidget extends WidgetType {
  private readonly key: string;

  constructor(
    private readonly suggestions: EnrichedSuggestion[],
    private readonly nextStepSuggestions: EnrichedSuggestion[],
    private readonly onAccept: (path: string) => void,
    private readonly isClosing: boolean = false,
  ) {
    super();
    this.key = nextStepSuggestions.map(
      (suggestion) => `${suggestion.path}:${Math.round(suggestion.similarity * 100)}`,
    ).join("|") + (isClosing ? ":closing" : "");
  }

  eq(other: EndOfNoteSuggestionsWidget): boolean {
    return this.key === other.key;
  }

  toDOM(): HTMLElement {
    const root = document.createElement("div");
    root.className = "editor-virtual-end-suggestions" + (this.isClosing ? " editor-virtual-end-suggestions--closing" : "");
    root.setAttribute("contenteditable", "false");
    root.style.userSelect = "none";
    root.style.caretColor = "transparent";

    const uniqueNextSteps = this.nextStepSuggestions.filter(
      (candidate, index, list) =>
        list.findIndex(
          (item) =>
            item.path === candidate.path ||
            item.title.toLowerCase().trim() === candidate.title.toLowerCase().trim(),
        ) === index,
    );

    if (uniqueNextSteps.length > 0) {
      const heading = document.createElement("div");
      heading.className = "editor-virtual-end-heading editor-virtual-end-heading--next-step";
      heading.textContent = "You may be moving toward...";
      root.appendChild(heading);

      for (const suggestion of uniqueNextSteps) {
        const line = document.createElement("div");
        line.className = "editor-virtual-end-line";

        const noteButton = document.createElement("button");
        noteButton.type = "button";
        noteButton.className = "editor-virtual-end-note editor-virtual-end-note--next-step";
        noteButton.textContent = `-> [[${suggestion.title}]]`;
        wireSuggestionAction(noteButton, () => this.onAccept(suggestion.path));
        line.appendChild(noteButton);
        root.appendChild(line);
      }
    }

    return root;
  }

  updateDOM(dom: HTMLElement): boolean {
    const expectedClass = "editor-virtual-end-suggestions" + (this.isClosing ? " editor-virtual-end-suggestions--closing" : "");
    if (dom.className !== expectedClass) {
      dom.className = expectedClass;
    }

    // Smoothly update children in place to prevent animation re-triggers
    dom.innerHTML = "";

    const uniqueNextSteps = this.nextStepSuggestions.filter(
      (candidate, index, list) =>
        list.findIndex(
          (item) =>
            item.path === candidate.path ||
            item.title.toLowerCase().trim() === candidate.title.toLowerCase().trim(),
        ) === index,
    );

    if (uniqueNextSteps.length > 0) {
      const heading = document.createElement("div");
      heading.className = "editor-virtual-end-heading editor-virtual-end-heading--next-step";
      heading.textContent = "You may be moving toward...";
      dom.appendChild(heading);

      for (const suggestion of uniqueNextSteps) {
        const line = document.createElement("div");
        line.className = "editor-virtual-end-line";

        const noteButton = document.createElement("button");
        noteButton.type = "button";
        noteButton.className = "editor-virtual-end-note editor-virtual-end-note--next-step";
        noteButton.textContent = `-> [[${suggestion.title}]]`;
        wireSuggestionAction(noteButton, () => this.onAccept(suggestion.path));
        line.appendChild(noteButton);
        dom.appendChild(line);
      }
    }

    return true;
  }

  ignoreEvent(): boolean {
    return true;
  }
}



interface SuggestionContentStateFieldOptions {
  endSuggestions: EnrichedSuggestion[];
  nextStepSuggestions: EnrichedSuggestion[];
  showEndSuggestions: boolean;
  isActivelyTyping: boolean;
  isClosing?: boolean;
  onEndAccept: (path: string) => void;
  getStableEnd: () => { paths: string[]; topSimilarity: number; until: number } | null;
  setStableEnd: (val: { paths: string[]; topSimilarity: number; until: number } | null) => void;
  getPreviousContextVector: () => Map<string, number> | null;
  setPreviousContextVector: (val: Map<string, number> | null) => void;
  getIntentShiftUntil: () => number;
  setIntentShiftUntil: (val: number) => void;
}

const setSuggestionsRefreshEffect = StateEffect.define<null>();

function buildSuggestionsDecorations(
  state: EditorState,
  options: SuggestionContentStateFieldOptions,
): DecorationSet {
  // Context detection walks the surrounding section (potentially the whole
  // note). Do not run it on each keystroke/cursor move when no widget is drawn.
  if (!options.showEndSuggestions ||
      options.isActivelyTyping ||
      (options.endSuggestions.length === 0 && options.nextStepSuggestions.length === 0)) {
    return Decoration.none;
  }
  const decorations: any[] = [];
  const doc = state.doc;
  const cursorPos = state.selection.main.head;
  const cursorLine = doc.lineAt(cursorPos).number;
  const now = Date.now();
  const sectionContext = detectActiveListSectionContext(doc, cursorPos);
  const contextSnapshot = buildIntentContextSnapshot(
    doc,
    cursorPos,
    sectionContext,
  );
  const currentContextVector = buildTokenFrequencyMap(contextSnapshot);

  const intentShiftUntil = options.getIntentShiftUntil();
  let resetBiasForThisPass = now < intentShiftUntil;

  const previousContextVector = options.getPreviousContextVector();
  if (previousContextVector && currentContextVector.size > 0) {
    const contextSimilarity = cosineSimilarityFromTokenMaps(
      previousContextVector,
      currentContextVector,
    );
    if (contextSimilarity < INTENT_SHIFT_COSINE_THRESHOLD) {
      const nextIntentShiftUntil = now + INTENT_SHIFT_RESET_WINDOW_MS;
      options.setIntentShiftUntil(nextIntentShiftUntil);
      resetBiasForThisPass = true;
      options.setStableEnd(null);
    }
  }

  if (currentContextVector.size > 0) {
    options.setPreviousContextVector(currentContextVector);
  }

  if (options.showEndSuggestions && options.endSuggestions.length > 0) {
    const nearEndStartLine = Math.max(1, doc.lines - 2);
    const editingEndLocation =
      options.isActivelyTyping && cursorLine >= nearEndStartLine;

    if (!editingEndLocation) {
      let endSuggestions = options.endSuggestions;
      const stableEnd = options.getStableEnd();
      if (stableEnd && now < stableEnd.until) {
        const topIncomingSimilarity = endSuggestions[0]?.similarity ?? 0;
        const shouldKeepStableSuggestions =
          !resetBiasForThisPass &&
          topIncomingSimilarity <=
          stableEnd.topSimilarity +
          SUGGESTION_SIGNIFICANT_IMPROVEMENT_DELTA;

        if (shouldKeepStableSuggestions) {
          const stableSuggestions = stableEnd.paths
            .map((path) =>
              options.endSuggestions.find((suggestion) => suggestion.path === path),
            )
            .filter((suggestion): suggestion is EnrichedSuggestion => Boolean(suggestion));
          if (stableSuggestions.length > 0) {
            endSuggestions = stableSuggestions;
          }
        }
      }

      const currentStableEnd = options.getStableEnd();
      if (!currentStableEnd || now >= currentStableEnd.until) {
        options.setStableEnd({
          paths: endSuggestions.map((suggestion) => suggestion.path),
          topSimilarity: endSuggestions[0]?.similarity ?? 0,
          until: now + SUGGESTION_STABILITY_WINDOW_MS,
        });
      }

      decorations.push(
        Decoration.widget({
          widget: new EndOfNoteSuggestionsWidget(
            endSuggestions,
            options.nextStepSuggestions,
            options.onEndAccept,
            options.isClosing || false,
          ),
          side: 1,
          block: true,
        }).range(doc.length),
      );
    }
  }

  if (
    options.showEndSuggestions &&
    options.endSuggestions.length === 0 &&
    options.nextStepSuggestions.length > 0
  ) {
    decorations.push(
      Decoration.widget({
        widget: new EndOfNoteSuggestionsWidget(
          [],
          options.nextStepSuggestions,
          options.onEndAccept,
          options.isClosing || false,
        ),
        side: 1,
        block: true,
      }).range(doc.length),
    );
  }

  if (decorations.length === 0) return Decoration.none;
  return Decoration.set(decorations, true);
}

function suggestionContentStateField(getOptions: () => SuggestionContentStateFieldOptions) {
  return StateField.define<DecorationSet>({
    create(state) {
      return buildSuggestionsDecorations(state, getOptions());
    },
    update(decorations, tr) {
      const hasRefresh = tr.effects.some((e) => e.is(setSuggestionsRefreshEffect));
      if (hasRefresh) {
        return buildSuggestionsDecorations(tr.state, getOptions());
      }
      const opts = getOptions();
      if (!opts.showEndSuggestions || opts.isActivelyTyping) {
        return decorations === Decoration.none ? decorations : Decoration.none;
      }
      if (tr.docChanged || tr.selection) {
        return buildSuggestionsDecorations(tr.state, opts);
      }
      return decorations.map(tr.changes);
    },
    provide: (f) => EditorView.decorations.from(f),
  });
}
type InlineAIPreviewSpec = {
  from: number;
  to: number;
  before: string;
  after: string;
};

const setInlineAIPreviewEffect = StateEffect.define<InlineAIPreviewSpec | null>();

class InlineAIInsertWidget extends WidgetType {
  constructor(private readonly text: string) {
    super();
  }

  eq(other: InlineAIInsertWidget): boolean {
    return this.text === other.text;
  }

  toDOM(): HTMLElement {
    const root = document.createElement("span");
    root.className = "cm-inline-ai-insert";
    root.textContent = this.text || " ";
    return root;
  }
}

function buildInlineAIPreviewDecorations(spec: InlineAIPreviewSpec | null): DecorationSet {
  if (!spec) return Decoration.none;
  // A CodeMirror inline widget cannot lay out multiple Markdown lines accurately.
  // The review panel shows exact source changes for those proposals instead.
  if (spec.before.includes("\n") || spec.after.includes("\n")) return Decoration.none;
  const from = Math.max(0, spec.from);
  const decorations: any[] = [];
  for (const change of computeInlineAIDiff(spec.before, spec.after)) {
    const removedFrom = from + change.from;
    const removedTo = from + change.to;
    if (removedFrom < removedTo) {
      decorations.push(Decoration.mark({ class: "cm-inline-ai-removed" }).range(removedFrom, removedTo));
    }
    if (change.insert) {
      decorations.push(Decoration.widget({
        widget: new InlineAIInsertWidget(change.insert),
        side: 1,
      }).range(removedTo));
    }
  }

  return Decoration.set(decorations, true);
}

const inlineAIPreviewField = StateField.define<DecorationSet>({
  create() {
    return Decoration.none;
  },
  update(decorations, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setInlineAIPreviewEffect)) {
        return buildInlineAIPreviewDecorations(effect.value);
      }
    }
    if (tr.docChanged) return Decoration.none;
    return decorations.map(tr.changes);
  },
  provide: (field) => EditorView.decorations.from(field),
});

async function executeInlineAIOperation(
  text: string,
  operation: "rewrite" | "expand" | "simplify" | "explain" | "custom",
  customInstruction?: string,
  fullNoteContent?: string,
  noteTitle?: string
): Promise<string> {
  await loadSettingsAsync();
  const config = loadAIConfig();
  if (!config) {
    throw new Error("Configure an AI provider and model in AI Settings.");
  }

  let prompt = "";
  if (operation === "rewrite") {
    prompt = `You are a professional writing assistant. Rewrite the exact text provided below to make it more polished, clear, and professional, while keeping the meaning identical.
The original text is in Markdown format. You MUST preserve the exact markdown formatting, headings, bold/italic markup, bullet points, lists, task list checkboxes (e.g., - [ ], - [x]), blockquotes, tables, links, and indentation of the original text.
Do NOT omit any list syntax or surrounding structure. If the original text starts with a bullet point or checklist, the rewritten text MUST start with the exact same prefix.
Return ONLY the rewritten markdown text. Do not add any introductory or concluding text, do not wrap the response in quotation marks, and do not use any emojis.

Original text to rewrite:
${text}`;
  } else if (operation === "expand") {
    prompt = `Expand the selected Markdown into a concise, useful note. Keep its topic and tone.
If the selection is only a short title or phrase, write one clear heading followed by 4–6 distinct, specific points with brief explanations. Keep the result under 250 words. If it is already a longer passage, preserve its headings, lists, indentation, and formatting while adding only useful detail; keep the result under twice the original length.
Use readable Markdown with short paragraphs and bullets only where they help. Do not repeat a heading, bullet, example, or idea. Do not invent named products, facts, or citations. End after the final point.
Return only the expanded Markdown, with no introduction or commentary.

Original text to expand:
${text}`;
  } else if (operation === "simplify") {
    prompt = `You are a professional writing assistant. Simplify the exact text provided below to make it extremely clear, simple, and direct, while keeping the core meaning identical.
The original text is in Markdown format. You MUST preserve the exact markdown formatting, headings, bold/italic markup, bullet points, lists, task list checkboxes (e.g., - [ ], - [x]), blockquotes, tables, links, and indentation of the original text.
Do NOT omit any list syntax or surrounding structure. If the original text starts with a bullet point or checklist, the simplified text MUST start with the exact same prefix.
Return ONLY the simplified markdown text. Do not add any introductory or concluding text, do not wrap the response in quotation marks, and do not use any emojis.

Original text to simplify:
${text}`;
  } else if (operation === "explain") {
    prompt = `You are a professional writing assistant. Explain the key concept, meaning, and context of the following highlighted text in a clear, concise paragraph. Return ONLY the explanation paragraph, with no introduction, surrounding quotes, or emojis:\n\n"${text}"`;
  } else if (operation === "custom") {
    prompt = `You are an intelligent, precise AI writing assistant inside a local-first markdown editor. 
You have been asked to perform the following instruction on the SELECTED TEXT: "${customInstruction}".

To help you perform this task accurately and in a highly context-aware manner, here is the context of the ACTIVE NOTE:
Note Title: ${noteTitle || "Untitled"}
Full Note Content:
"""
${fullNoteContent || text}
"""

Here is the SPECIFIC SELECTED TEXT you must modify:
"""
${text}
"""

INSTRUCTIONS:
1. Apply the instruction ("${customInstruction}") to the SELECTED TEXT appropriately.
2. Use the FULL NOTE CONTENT and Title as context to intelligently fill in details, resolve references, or deduce relevant information. For example, if asked to fill in review sections or lists, pull relevant events, tasks, and accomplishments from the rest of the note. Do not literally insert the raw instruction text into the blank spaces; instead, fill them with meaningful, contextual content.
3. You MUST preserve the exact markdown formatting, headings, bold/italic markup, bullet points, lists, task list checkboxes (e.g., - [ ], - [x]), blockquotes, tables, links, and indentation of the original selected text as much as possible.
4. Return ONLY the modified version of the SELECTED TEXT. Do not add any introductory or concluding text, do not wrap the response in quotation marks, and do not use any emojis.`;
  }

  const baseUrl = getBaseUrl(config);
  const finalOnlyPrompt = config.provider === "ollama" ? prompt : `${prompt}

Return the final replacement only inside these exact tags:
<openonyx_final>
...
</openonyx_final>
Do not include analysis, reasoning, planning, explanations, labels, or commentary outside those tags.`;
  const shortExpansion = operation === "expand" && text.trim().split(/\s+/).length <= 12;
  const requestBody: Record<string, unknown> = {
    model: config.modelId,
    max_tokens: shortExpansion ? 450 : operation === "expand"
      ? Math.min(1800, Math.max(500, Math.ceil(text.length / 3) + 300))
      : operation === "explain" ? 500 : Math.min(2600, Math.max(700, Math.ceil(text.length / 3) + 300)),
    temperature: operation === "expand" ? 0.2 : 0.3,
    messages: [
      { role: "system", content: config.provider === "ollama"
        ? "You are a concise writing assistant in a Markdown editor. Return only the finished Markdown. Never include reasoning, labels, XML tags, or repeated points. Stop after the requested content."
        : "You are a precise writing assistant inside a local-first markdown editor. Never reveal reasoning, analysis, chain-of-thought, planning, or explanations. Respond only with the final requested replacement text inside <openonyx_final> tags, preserving list styles, indentation, headings, tables, and markdown markup exactly." },
      { role: "user", content: finalOnlyPrompt },
    ],
  };
  if (config.provider === "openrouter") {
    requestBody.include_reasoning = false;
    requestBody.reasoning = { exclude: true };
  }
  const response = await fetchProvider(config, `${baseUrl}/chat/completions`, {
    method: "POST",
    headers: getProviderHeaders(config),
    body: JSON.stringify(requestBody),
  });

  if (!response.ok) {
    throw new Error(await parseProviderError(response));
  }

  const data = await response.json();
  const result = data.choices?.[0]?.message?.content?.trim();
  if (!result) {
    throw new Error("Empty response from AI.");
  }
  const cleaned = cleanInlineAIResponse(result, operation, text);
  if (!cleaned) throw new Error("The AI model did not return a usable edit. Try again.");
  return cleaned;
}

const EMPTY_COMMENTS: NoteComment[] = [];

export const Editor = React.memo(function Editor({
  vaultGeneration = 0,
  tabs,
  activeTabId,
  documentPath,
  vaultName,
  locationPath,
  sourceCache,
  content,
  viewMode,
  availableNotes,
  specialContent,
  onAdjustFontSize,
  onTabSelect,
  onTabClose,
  onContentChange,
  onLocalDocumentChange,
  onViewModeChange,
  onLinkClick,
  onGetNoteContent,
  onImagePaste,
  suggestions,
  nextStepSuggestions,
  onAcceptSuggestion,
  onRejectSuggestion,
  onOpenNote,
  onOpenOriginal,
  onRevealMedia,
  onMediaError,
  annotation,
  showInsight,
  onToggleInsight,
  theme,
  settings,
  onCollabOperations,
  onCursorChange,
  remoteCursors,
  localClientId,
  onEditorViewReady,
  getViewState,
  onViewStateChange,
  readOnly = false,
  disableInlineAI = false,
  onGenerateInsight,
  isGeneratingInsight = false,
  isFocused: focusedLeaf,
  yCollabExtension,
}: EditorProps) {
  const isFocused = focusedLeaf ?? false;
  const activeTab = tabs.find((t) => t.id === activeTabId);
  const activePath = documentPath ?? activeTab?.path;
  const matchesContent = (state: EditorState) =>
    sourceCache && activePath && activeTab?.path === activePath && !activeTab.isModified
      ? sourceCache.matchesSource(activePath, state, content)
      : sourceString(state) === content;

  const activeTabName = useMemo(() => {
    if (!activeTab || !activeTab.path) return "";
    if (activeTab.path === "__new_tab__") return "New tab";
    const parts = activeTab.path.split("/");
    return parts[parts.length - 1].replace(/\.md$/, "");
  }, [activeTab]);

  const onViewStateChangeRef = useRef(onViewStateChange);
  useEffect(() => {
    onViewStateChangeRef.current = onViewStateChange;
  }, [onViewStateChange]);

  const getViewStateRef = useRef(getViewState);
  useEffect(() => {
    getViewStateRef.current = getViewState;
  }, [getViewState]);

  const activePathRef = useRef(activePath);
  const pendingViewStateRestorePathRef = useRef<string | null>(null);
  useEffect(() => {
    activePathRef.current = activePath;
  }, [activePath]);

  useEffect(() => {
    pendingViewStateRestorePathRef.current = activePath || null;
  }, [activePath]);

  const editorRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<HTMLDivElement | null>(null);
  const [previewEl, setPreviewEl] = useState<HTMLDivElement | null>(null);
  // Keep the preview attached through parent renders and pointer focus changes.
  const attachPreview = useCallback((element: HTMLDivElement | null) => {
    previewRef.current = element;
    setPreviewEl(element);
  }, []);
  const containerRef = useRef<HTMLDivElement>(null);

  const viewRef = useRef<EditorView | null>(null);
  const viewHasUsedCRDTRef = useRef(false);
  const editorStateCacheRef = useRef<Map<string, CachedEditorState>>(new Map());
  const editorViewCacheRef = useRef<Map<string, CachedEditorView>>(new Map());
  const unmountingRef = useRef(false);
  const onLinkClickRef = useRef(onLinkClick);
  onLinkClickRef.current = onLinkClick;
  const obsidianEditorRef = useRef<ObsidianEditor | null>(null);
  const boundMarkdownViewRef = useRef<MarkdownEditorBinding | null>(null);
  const contentRef = useRef(content);
  const onViewModeChangeRef = useRef(onViewModeChange);
  onViewModeChangeRef.current = onViewModeChange;
  const viewModeRef = useRef(viewMode);
  viewModeRef.current = viewMode;
  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;
  const isFocusedRef = useRef(isFocused);
  isFocusedRef.current = isFocused;

  useEffect(() => {
    unmountingRef.current = false;
    return () => {
      unmountingRef.current = true;
      for (const cached of editorViewCacheRef.current.values()) cached.dispose();
      editorViewCacheRef.current.clear();
    };
  }, []);

  // Tracks the timestamp of the last local (user) edit. Used by the content
  // sync effect to avoid replacing the CM document with stale debounced
  // content while the user is actively typing.
  const lastLocalEditTsRef = useRef<number>(0);
  const handleContextMenuRef = useRef<((e: React.MouseEvent | MouseEvent) => void) | null>(null);

  const [internalShowInsight, setInternalShowInsight] = useState(false);
  const isInsightVisible = showInsight !== undefined ? showInsight : internalShowInsight;
  const toggleInsight = (val: boolean) => {
    if (onToggleInsight) onToggleInsight(val);
    setInternalShowInsight(val);
  };
  const wheelRemainderRef = useRef(0);
  const suggestionContentCompartmentRef = useRef(new Compartment());
  const suggestionOptionsRef = useRef<SuggestionContentStateFieldOptions | null>(null);
  const pluginExtensionsCompartmentRef = useRef(new Compartment());
  const spellcheckCompartmentRef = useRef(new Compartment());
  const editorSettingsCompartmentRef = useRef(new Compartment());
  const editorKeymapCompartmentRef = useRef(new Compartment());
  const editorBehaviorCompartmentRef = useRef(new Compartment());
  const collabCompartmentRef = useRef(new Compartment());
  const typingPauseTimerRef = useRef<number | null>(null);
  const flowTriggerDelayTimerRef = useRef<number | null>(null);
  const flowTriggerWindowTimerRef = useRef<number | null>(null);
  const sectionPauseTimerRef = useRef<number | null>(null);
  const sectionEnterTriggerTimerRef = useRef<number | null>(null);


  // Refs for collaboration callbacks -- avoids stale closures in the CodeMirror
  // update listener which is created once per tab and never re-created when
  // the collab space becomes active asynchronously.
  const onContentChangeRef = useRef(onContentChange);
  const localDocumentRef = useRef(onLocalDocumentChange);
  const onCollabOperationsRef = useRef(onCollabOperations);
  const onCursorChangeRef = useRef(onCursorChange);
  const localClientIdRef = useRef(localClientId);

  // Keep callback refs in sync on every render
  useEffect(() => {
    onContentChangeRef.current = onContentChange;
    localDocumentRef.current = onLocalDocumentChange;
    onCollabOperationsRef.current = onCollabOperations;
    onCursorChangeRef.current = onCursorChange;
    localClientIdRef.current = localClientId;
  });

  // Ref for the Yjs CRDT collaboration extension. Stored as a ref so the
  // CodeMirror extension array (created once per EditorState) reads the
  // value that was current at view-creation time.
  const yCollabExtensionRef = useRef(yCollabExtension);
  useEffect(() => {
    yCollabExtensionRef.current = yCollabExtension;
    if (yCollabExtension) viewHasUsedCRDTRef.current = true;
    if (viewRef.current) {
      viewRef.current.dispatch({
        effects: collabCompartmentRef.current.reconfigure(
          yCollabExtension
            ? [yCollabExtension]
            : [history(), remoteCursorsExtension()]
        ),
      });
      console.log(`[YJS] Reconfigured editor collaboration compartment (yCollabExtension is ${yCollabExtension ? "defined" : "undefined"})`);
    }
  }, [yCollabExtension]);

  const [editorWidth, setEditorWidth] = useState(50); // percentage
  const [searchRequest, setSearchRequest] = useState<{ replace: boolean } | null>(null);
  useEffect(() => { setSearchRequest(null); }, [activeTabId, activePath, isFocused, viewMode]);
  const [editorMountTick, setEditorMountTick] = useState(0);

  // isActivelyTyping is stored as a ref to avoid re-rendering the entire
  // Editor component on every single keystroke. We only promote to state
  // when the value *changes* (true->false or false->true) so that derived
  // UI (suggestion visibility) updates correctly without per-keystroke renders.
  const isActivelyTypingRef = useRef(false);
  const [isActivelyTyping, setIsActivelyTyping] = useState(false);
  const [isSuggestionIdle, setIsSuggestionIdle] = useState(false);
  const [isNearNoteEnd, setIsNearNoteEnd] = useState(false);
  const hadRenderedEndSuggestionsRef = useRef(false);
  const editorScrollTrackerRef = useRef<ReturnType<typeof createEditorScrollTracker> | null>(null);

  // Smoothly animated suggestions closing states
  const [renderedNextStepSuggestions, setRenderedNextStepSuggestions] = useState<EnrichedSuggestion[]>([]);
  const [renderedShowEndSuggestions, setRenderedShowEndSuggestions] = useState(false);
  const [isClosingSuggestions, setIsClosingSuggestions] = useState(false);
  const closingTimeoutRef = useRef<number | null>(null);

  // Persistent refs for stable suggestions and context shifts
  const stableEndRef = useRef<{ paths: string[]; topSimilarity: number; until: number } | null>(null);
  const previousContextVectorRef = useRef<Map<string, number> | null>(null);
  const intentShiftUntilRef = useRef<number>(0);

  const [imageLightbox, setImageLightbox] = useState<ImageGallery | null>(null);
  useEffect(() => setImageLightbox(null), [activePath, activeTabId]);

  // Comment images belong to the focused pane only.
  useEffect(() => {
    const handleOpenLightbox = (event: Event) => {
      if (!isFocusedRef.current) return;
      const { src, alt } = (event as CustomEvent<{ src: string; alt?: string }>).detail ?? {};
      if (src) setImageLightbox({ items: [{ src, alt: alt || "Image preview" }], index: 0 });
    };
    window.addEventListener("openonyx:open-lightbox", handleOpenLightbox);
    return () => window.removeEventListener("openonyx:open-lightbox", handleOpenLightbox);
  }, []);

  const isSpecialTab = !!specialContent;

  const syncObsidianEditorContext = useCallback(() => {
    const view = viewRef.current;
    const obsidianEditor = obsidianEditorRef.current;
    if (!view || !obsidianEditor) return;

    const obsidianApp = (window as any).__oo_app;
    const currentPath = activePathRef.current || (window as any).__oo_active_file || '';
    const currentFile = obsidianApp?.vault?.getFileByPath?.(currentPath) || null;

    view.dispatch({
      effects: [
        setEditorInfoEffect.of({
          file: currentFile,
          editor: obsidianEditor,
          node: view.dom,
          view,
        }),
        setEditorEditorEffect.of(obsidianEditor),
        setEditorLivePreviewEffect.of(true),
      ],
    });

    if (obsidianApp?.workspace) {
      obsidianApp.workspace.activeEditor = {
        editor: obsidianEditor,
        file: currentFile,
      };
      const mainLeaf = obsidianApp.workspace.getMainLeaf?.() || obsidianApp.workspace.activeLeaf;
      const markdownView = mainLeaf?.view ?? null;
      if (boundMarkdownViewRef.current !== markdownView) {
        releaseMarkdownEditor(boundMarkdownViewRef.current, obsidianEditor);
        boundMarkdownViewRef.current = markdownView;
      }
      if (markdownView) {
        markdownView.editor = obsidianEditor;
        markdownView.sourceMode = { cmEditor: obsidianEditor, editor: obsidianEditor, sourceMode: true };
        setWritableViewProperty(markdownView, 'file', currentFile);
        markdownView.file = currentFile;
      }
    }
  }, []);

  useEffect(() => {
    if (isSpecialTab) return;
    syncObsidianEditorContext();
  }, [activePath, editorMountTick, isSpecialTab, syncObsidianEditorContext]);

  const readVimModeSetting = useCallback((): boolean => {
    try {
      const saved = localStorage.getItem("openonyx-settings");
      if (!saved) return false;
      const parsed = JSON.parse(saved) as { vimMode?: boolean };
      return !!parsed.vimMode;
    } catch {
      return false;
    }
  }, []);

  const readSpellcheckSetting = useCallback((): boolean => {
    try {
      const saved = localStorage.getItem("openonyx-settings");
      if (!saved) return false;
      const parsed = JSON.parse(saved) as { spellcheck?: boolean };
      return !!parsed.spellcheck;
    } catch {
      return false;
    }
  }, []);

  // A cached view or DOM range may survive a same-root reopen. Record its
  // owner when selected, never when Ask later requests the selected text.
  const generationRef = useRef(vaultGeneration);
  const selectionOwners = useRef(new WeakMap<EditorView | Range, number>());
  React.useLayoutEffect(() => {
    const selected = window.getSelection();
    if (selected?.rangeCount && !selected.isCollapsed) {
      const range = selected.getRangeAt(0);
      if (!selectionOwners.current.has(range)) selectionOwners.current.set(range, generationRef.current);
    }
    generationRef.current = vaultGeneration;
  }, [vaultGeneration]);
  const [selectionRange, setSelectionRange] = useState<{ generation: number; rect: DOMRect; text: string; from: number; to: number; surface?: "editor" | "preview" } | null>(null);
  const [isSelecting, setIsSelecting] = useState(false);
  useEffect(() => {
    const start = (event: PointerEvent) => { if (containerRef.current?.contains(event.target as Node)) setIsSelecting(true); };
    const end = () => setIsSelecting(false);
    document.addEventListener("pointerdown", start);
    document.addEventListener("pointerup", end);
    return () => { document.removeEventListener("pointerdown", start); document.removeEventListener("pointerup", end); };
  }, []);
  const pendingFormatRef = useRef<{ command: string; from: number; to: number } | null>(null);
  const selectionRangeRef = useRef(selectionRange);
  selectionRangeRef.current = selectionRange;
  useEffect(() => {
    if (viewMode === "preview" || !pendingFormatRef.current) return;
    const frame = requestAnimationFrame(() => {
      const pending = pendingFormatRef.current;
      const view = viewRef.current;
      if (!view || !pending) return;
      pendingFormatRef.current = null;
      view.dispatch({ selection: { anchor: Math.min(pending.from, view.state.doc.length), head: Math.min(pending.to, view.state.doc.length) } });
      document.dispatchEvent(new CustomEvent("editor:format", { detail: { command: pending.command } }));
    });
    return () => cancelAnimationFrame(frame);
  }, [viewMode, editorMountTick]);
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [explanation, setExplanation] = useState<string | null>(null);
  const [explanationCoords, setExplanationCoords] = useState<{ x: number; y: number } | null>(null);
  const [isInlineQuerying, setIsInlineQuerying] = useState(false);
  const [showPromptInput, setShowPromptInput] = useState(false);
  const [askMenuPosition, setAskMenuPosition] = useState<{ left: number; top: number } | null>(null);
  const [customPromptText, setCustomPromptText] = useState("");
  const [isInputFocused, setIsInputFocused] = useState(false);
  const [pendingInlineEdit, setPendingInlineEdit] = useState<{
    operation: "rewrite" | "expand" | "simplify" | "custom";
    before: string;
    after: string;
    from: number;
    to: number;
    rect: DOMRect;
  } | null>(null);

  const [comments, setComments] = useState<NoteComment[]>([]);
  const [pendingComment, setPendingComment] = useState<PendingComment | null>(null);
  const [pendingCommentSurface, setPendingCommentSurface] = useState<"editor" | "preview" | null>(null);
  const [activeCommentId, setActiveCommentId] = useState<string | null>(null);
  const anchoredComments = useMemo(
    () => (comments.length === 0 ? EMPTY_COMMENTS : normalizeCommentAnchors(comments, content)),
    [comments, content],
  );
  const handleSelectComment = useCallback((commentId: string) => {
    setActiveCommentId(commentId);
    viewRef.current?.dispatch({
      effects: setActiveCommentEffect.of(commentId),
    });
  }, []);

  useEffect(() => {
    pendingFormatRef.current = null;
    setSelectionRange(null);
    setExplanation(null);
    setInlineError(null);
    setPendingInlineEdit(null);
    viewRef.current?.dispatch({
      effects: setInlineAIPreviewEffect.of(null),
    });
  }, [activePath]);

  useEffect(() => {
    const capture = () => {
      if (!isFocusedRef.current) return;
      const view = viewRef.current;
      const selected = view?.state.selection.main;
      const generation = generationRef.current;
      let text = "";
      if (view && selected && !selected.empty) {
        if (selectionOwners.current.get(view) === generation) text = view.state.sliceDoc(selected.from, selected.to);
      } else if (selectionRange?.generation === generation) {
        text = selectionRange.text;
      }
      document.dispatchEvent(new CustomEvent("studio:selection-context", { detail: text.trim() ? { text, path: activePathRef.current || "" } : null }));
    };
    document.addEventListener("studio:capture-selection", capture);
    return () => document.removeEventListener("studio:capture-selection", capture);
  }, [selectionRange]);

  const handleSelectionChange = useCallback(() => {
    if (isSpecialTab) return;
    const sel = window.getSelection();
    if ((!sel || sel.isCollapsed) && !selectionRangeRef.current) return;
    const selectionAnchor = sel?.anchorNode;
    const selectionFocus = sel?.focusNode;
    const selectionElement =
      selectionAnchor instanceof HTMLElement
        ? selectionAnchor
        : selectionAnchor?.parentElement ||
          (selectionFocus instanceof HTMLElement ? selectionFocus : selectionFocus?.parentElement) ||
          null;
    if (selectionElement?.closest(".cm-comments-layer, .cm-comment-popover, .cm-comment-input-box")) {
      setSelectionRange((prev) => prev === null ? prev : null);
      return;
    }
    if (!sel || sel.isCollapsed || !sel.toString().trim()) {
      if (pendingInlineEdit) return;
      if (pendingComment) return;
      if (isInputFocused) return;
      if (viewRef.current && !viewRef.current.state.selection.main.empty && isFocusedRef.current) return;
      const activeEl = document.activeElement;
      if (
        activeEl &&
        (activeEl.closest(".inline-ai-toolbar, .onyx-toolbar, [data-selection-menu]") ||
          activeEl.classList.contains("inline-ai-prompt-input") ||
          activeEl.closest(".cm-comment-input-box") ||
          activeEl.closest(".cm-comments-layer"))
      ) {
        return;
      }
      // Only call setState if we actually have a value to clear -- avoids
      // re-rendering on every keystroke when there's no text selection.
      setSelectionRange((prev) => prev === null ? prev : null);
      return;
    }

    try {
      const range = sel.getRangeAt(0);
      const isInsideEditor = editorRef.current?.contains(range.commonAncestorContainer) || previewRef.current?.contains(range.commonAncestorContainer);
      if (!isInsideEditor) {
        const activeEl = document.activeElement;
        if (
          activeEl &&
          (activeEl.closest(".inline-ai-toolbar, .onyx-toolbar, [data-selection-menu]") ||
            activeEl.classList.contains("inline-ai-prompt-input") ||
            activeEl.closest(".cm-comment-input-box") ||
            activeEl.closest(".cm-comments-layer"))
        ) {
          return;
        }
        setSelectionRange(null);
        return;
      }

      const rect = range.getBoundingClientRect();
      const view = viewRef.current;

      let from = 0;
      let to = 0;

      if (view) {
        if (editorRef.current?.contains(range.commonAncestorContainer)) {
          const cmFrom = view.state.selection.main.from;
          const cmTo = view.state.selection.main.to;
          if (cmFrom !== cmTo) {
            from = cmFrom;
            to = cmTo;
          } else {
            try {
              from = view.posAtDOM(range.startContainer, range.startOffset);
              to = view.posAtDOM(range.endContainer, range.endOffset);
            } catch (e) {
              from = cmFrom;
              to = cmTo;
            }
          }

          // If selection is inside a live preview table widget, locate the exact row and line
          const tableWrapper = (
            (range.commonAncestorContainer as HTMLElement)?.closest?.(".cm-live-table-wrapper") ||
            range.commonAncestorContainer?.parentElement?.closest?.(".cm-live-table-wrapper")
          ) as HTMLElement | null;
          if (tableWrapper) {
            const tablePos = view.posAtDOM(tableWrapper);
            if (tablePos >= 0) {
              const startLine = view.state.doc.lineAt(tablePos).number;
              const tblRange = getTableRange(view.state.doc, startLine);
              if (tblRange) {
                const cell = (
                  (range.commonAncestorContainer as HTMLElement)?.closest?.("td, th") ||
                  range.commonAncestorContainer?.parentElement?.closest?.("td, th")
                ) as HTMLTableCellElement | null;
                const row = cell?.closest("tr");
                const isHeader = Boolean(cell?.closest("thead"));
                const tbody = cell?.closest("tbody");
                const rowIndex = isHeader ? 0 : (tbody && row ? Array.from(tbody.querySelectorAll("tr")).indexOf(row) : 0);
                const targetLineNum = Math.min(isHeader ? tblRange.start : (tblRange.start + 2 + Math.max(0, rowIndex)), tblRange.end);
                const targetLine = view.state.doc.line(targetLineNum);
                const selectedText = sel.toString().trim();
                const idx = targetLine.text.indexOf(selectedText);
                if (idx !== -1) {
                  from = targetLine.from + idx;
                  to = from + selectedText.length;
                }
              }
            }
          }

          // Safe fallback: if we got collapsed boundaries but the selection is not empty, find it via substring index
          const selectedText = sel.toString().trim();
          if (from === to && selectedText) {
            const docString = view.state.doc.toString();
            const index = docString.indexOf(selectedText);
            if (index !== -1) {
              from = index;
              to = index + selectedText.length;
            }
          }
        }
      }

      const selectedInPreview = Boolean(previewRef.current?.contains(range.commonAncestorContainer));
      if (selectedInPreview && previewRef.current) {
        // Measure rendered text only. The scrolling location is not Markdown.
        const article = previewRef.current.querySelector(":scope > .markdown-preview") ?? previewRef.current;
        const before = range.cloneRange();
        before.selectNodeContents(article);
        before.setEnd(range.startContainer, range.startOffset);
        const preferredFrom = estimatePreviewSourceOffset(
          content,
          before.toString().length,
          article.textContent?.length || 0,
        );
        const resolved = resolveInlineAISelection(content, sel.toString(), preferredFrom);
        from = resolved?.from ?? 0;
        to = resolved?.to ?? 0;
      }

      const generation = selectionOwners.current.get(range) ?? generationRef.current;
      selectionOwners.current.set(range, generation);
      setSelectionRange({
        generation,
        rect,
        text: sel.toString(),
        from,
        to,
        surface: selectedInPreview ? "preview" : "editor",
      });
    } catch (e) {
      // Ignore transient selection range errors
    }
  }, [isSpecialTab, isInputFocused, pendingInlineEdit, pendingComment, content]);

  const applyPendingInlineEdit = useCallback(() => {
    if (!pendingInlineEdit) return;
    const view = viewRef.current;
    const doc = view?.state.doc.toString() || content;
    let from = pendingInlineEdit.from;
    let to = pendingInlineEdit.to;
    if (doc.slice(from, to) !== pendingInlineEdit.before) {
      const resolved = resolveInlineAISelection(doc, pendingInlineEdit.before, from);
      if (!resolved) {
        alert("The selected text changed before this AI edit was applied. Run the edit again.");
        setPendingInlineEdit(null);
        return;
      }
      from = resolved.from;
      to = resolved.to;
    }

    if (view) {
      view.dispatch({
        changes: { from, to, insert: pendingInlineEdit.after },
        selection: { anchor: from + pendingInlineEdit.after.length },
        effects: setInlineAIPreviewEffect.of(null),
      });
      view.focus();
    } else {
      onContentChange(doc.slice(0, from) + pendingInlineEdit.after + doc.slice(to), true, activePathRef.current || undefined);
    }
    window.getSelection()?.removeAllRanges();
    setPendingInlineEdit(null);
    setSelectionRange(null);
    setShowPromptInput(false);
    setCustomPromptText("");
  }, [pendingInlineEdit, content, onContentChange]);

  const discardPendingInlineEdit = useCallback(() => {
    viewRef.current?.dispatch({
      effects: setInlineAIPreviewEffect.of(null),
    });
    setPendingInlineEdit(null);
    setShowPromptInput(false);
    setCustomPromptText("");
  }, []);

  useEffect(() => {
    if (!pendingInlineEdit || viewMode === "preview") return;
    const view = viewRef.current;
    if (!view || view.state.doc.sliceString(pendingInlineEdit.from, pendingInlineEdit.to) !== pendingInlineEdit.before) return;
    view.dispatch({
      selection: { anchor: pendingInlineEdit.from, head: pendingInlineEdit.to },
      scrollIntoView: true,
      effects: setInlineAIPreviewEffect.of(pendingInlineEdit),
    });
  }, [pendingInlineEdit, viewMode, editorMountTick]);

  useEffect(() => {
    document.addEventListener("selectionchange", handleSelectionChange);
    return () => {
      document.removeEventListener("selectionchange", handleSelectionChange);
    };
  }, [handleSelectionChange]);

  // Comments lifecycle, effects, and action handlers
  useEffect(() => {
    if (!activePath) {
      setComments([]);
      setPendingComment(null);
      setPendingCommentSurface(null);
      return;
    }
    const initial = getCommentsSync(activePath);
    setComments(initial);
    setPendingComment(null);
    setPendingCommentSurface(null);
    if (viewRef.current) {
      viewRef.current.dispatch({
        effects: [
          setCommentsEffect.of(initial),
          setPendingCommentEffect.of(null),
        ],
      });
    }

    void loadComments(activePath).then((loaded) => {
      if (activePathRef.current === activePath) {
        setComments(loaded);
        if (viewRef.current) {
          viewRef.current.dispatch({
            effects: setCommentsEffect.of(loaded),
          });
        }
      }
    });
  }, [activePath]);

  useEffect(() => {
    const unsub = subscribeToComments((path, updated) => {
      if (path === activePathRef.current) {
        setComments(updated);
        viewRef.current?.dispatch({
          effects: setCommentsEffect.of(updated),
        });
      }
    });

    const handleSelectCommentEvent = (e: Event) => {
      const custom = e as CustomEvent<{ commentId: string }>;
      if (custom.detail?.commentId) {
        handleSelectComment(custom.detail.commentId);
      }
    };
    window.addEventListener("openonyx:select-comment", handleSelectCommentEvent);

    return () => {
      unsub();
      window.removeEventListener("openonyx:select-comment", handleSelectCommentEvent);
    };
  }, [handleSelectComment]);

  const handleStartAddComment = useCallback((requestedSurface?: "editor" | "preview") => {
    const view = viewRef.current;
    let from = 0;
    let to = 0;
    let text = "";

    const domSel = window.getSelection();
    let domRange: Range | null = null;
    if (domSel && domSel.rangeCount > 0) {
      domRange = domSel.getRangeAt(0);
    }
    const selectionIsInPreview = Boolean(
      domRange && previewRef.current?.contains(domRange.commonAncestorContainer),
    );
    const targetSurface = requestedSurface
      || (viewMode === "preview" || (viewMode === "split" && selectionIsInPreview) ? "preview" : "editor");

    const tableWrapper = (
      (domRange?.commonAncestorContainer as HTMLElement)?.closest?.(".cm-live-table-wrapper, table") ||
      domRange?.commonAncestorContainer?.parentElement?.closest?.(".cm-live-table-wrapper, table") ||
      (document.activeElement as HTMLElement)?.closest?.(".cm-live-table-wrapper, table")
    ) as HTMLElement | null;

    if (targetSurface === "preview") {
      const rawSelected = domSel ? domSel.toString().trim() : "";
      text = rawSelected || selectionRange?.text?.trim() || "";
      if (text) {
        const docString = view ? view.state.doc.toString() : content;
        const idx = docString.indexOf(text);
        if (idx !== -1) {
          from = idx;
          to = idx + text.length;
        } else {
          const idxLower = docString.toLowerCase().indexOf(text.toLowerCase());
          if (idxLower !== -1) {
            from = idxLower;
            to = idxLower + text.length;
          } else {
            from = 0;
            to = 0;
          }
        }
      }
    } else if (view && tableWrapper) {
      const actualWrapper = tableWrapper.closest(".cm-live-table-wrapper") || tableWrapper;
      const pos = view.posAtDOM(actualWrapper);
      const doc = view.state.doc;
      let startLine = 1;
      try {
        startLine = doc.lineAt(Math.max(0, Math.min(pos, doc.length))).number;
      } catch {
        startLine = 1;
      }
      const tblRange = getTableRange(doc, startLine);

      const rawSelected = domSel ? domSel.toString().trim() : "";
      const cell = (
        (domRange?.commonAncestorContainer as HTMLElement)?.closest?.("td, th") ||
        domRange?.commonAncestorContainer?.parentElement?.closest?.("td, th") ||
        (document.activeElement as HTMLElement)?.closest?.("td, th")
      ) as HTMLTableCellElement | null;

      text = rawSelected || selectionRange?.text?.trim() || cell?.textContent?.trim() || "Table cell";

      if (tblRange) {
        const row = cell?.closest("tr");
        const isHeader = Boolean(cell?.closest("thead"));
        const tbody = cell?.closest("tbody");
        const rowIndex = isHeader ? 0 : (tbody && row ? Array.from(tbody.querySelectorAll("tr")).indexOf(row) : 0);
        const targetLineNum = isHeader ? tblRange.start : (tblRange.start + 2 + Math.max(0, rowIndex));
        const effectiveLineNum = Math.min(targetLineNum, tblRange.end);
        const targetLine = doc.line(effectiveLineNum);
        const lineText = targetLine.text;

        let foundIdx = lineText.indexOf(text);
        if (foundIdx === -1 && text) {
          foundIdx = lineText.toLowerCase().indexOf(text.toLowerCase());
        }

        if (foundIdx !== -1) {
          from = targetLine.from + foundIdx;
          to = from + text.length;
        } else {
          let found = false;
          for (let ln = tblRange.start; ln <= tblRange.end; ln++) {
            const l = doc.line(ln);
            const idx = l.text.indexOf(text);
            if (idx !== -1) {
              from = l.from + idx;
              to = from + text.length;
              found = true;
              break;
            }
          }
          if (!found) {
            from = targetLine.from;
            to = targetLine.to;
          }
        }
      } else {
        const line = doc.lineAt(Math.max(0, Math.min(pos, doc.length)));
        from = line.from;
        to = line.to;
      }
    } else if (view) {
      const main = view.state.selection.main;
      if (!main.empty) {
        from = main.from;
        to = main.to;
        text = view.state.sliceDoc(from, to);
      } else if (
        selectionRange &&
        selectionRange.from <= main.head &&
        main.head <= selectionRange.to &&
        selectionRange.text.trim()
      ) {
        from = selectionRange.from;
        to = selectionRange.to;
        text = selectionRange.text;
      } else {
        const pos = main.head;
        const word = view.state.wordAt(pos);
        if (word && word.from < word.to && view.state.sliceDoc(word.from, word.to).trim()) {
          from = word.from;
          to = word.to;
          text = view.state.sliceDoc(from, to);
          view.dispatch({ selection: { anchor: from, head: to } });
        } else {
          const line = view.state.doc.lineAt(pos);
          if (line.text.trim()) {
            from = line.from;
            to = line.to;
            text = line.text;
            view.dispatch({ selection: { anchor: from, head: to } });
          } else {
            from = pos;
            to = pos;
            text = line.text || "Comment";
          }
        }
      }
    } else if (selectionRange) {
      from = selectionRange.from;
      to = selectionRange.to;
      text = selectionRange.text;
    }

    let targetTop = 20;
    if (targetSurface === "preview") {
      const previewContainer = previewEl || previewRef.current;
      if (previewContainer) {
        const pRect = previewContainer.getBoundingClientRect();
        if (selectionRange?.rect) {
          targetTop = Math.max(8, selectionRange.rect.top - pRect.top + previewContainer.scrollTop);
        } else if (domRange) {
          const r = domRange.getBoundingClientRect();
          targetTop = Math.max(8, r.top - pRect.top + previewContainer.scrollTop);
        }
      }
    } else if (view) {
      const rectToUse = selectionRange?.rect || (domRange ? domRange.getBoundingClientRect() : null);
      if (rectToUse && (rectToUse.width > 0 || rectToUse.height > 0) && view.scrollDOM) {
        const sRect = view.scrollDOM.getBoundingClientRect();
        targetTop = Math.max(8, rectToUse.top - sRect.top + view.scrollDOM.scrollTop);
      } else {
        try {
          const line = view.lineBlockAt(Math.min(from, view.state.doc.length));
          targetTop = line.top;
        } catch {
          targetTop = 20;
        }
      }
    }

    const source = view ? view.state.doc.toString() : content;
    const anchoredRange = resolveCommentSourceRange(source, from, to, text);
    const pending: PendingComment = {
      id: "pending",
      from: anchoredRange.from,
      to: anchoredRange.to,
      selectedText: text,
      targetTop,
    };

    setPendingComment(pending);
    setPendingCommentSurface(targetSurface);
    if (view && anchoredRange.from < anchoredRange.to) {
      view.dispatch({
        effects: setPendingCommentEffect.of(anchoredRange),
      });
    }

    setSelectionRange(null);
    window.getSelection()?.removeAllRanges();
  }, [viewMode, content, selectionRange, previewEl]);

  const handleSaveComment = useCallback(async (commentText: string, image?: string) => {
    if (!pendingComment || !activePathRef.current) return;
    const notePath = activePathRef.current;
    await addComment(notePath, {
      from: pendingComment.from,
      to: pendingComment.to,
      selectedText: pendingComment.selectedText,
      content: commentText,
      image: image || pendingComment.image,
    });

    setPendingComment(null);
    setPendingCommentSurface(null);
    viewRef.current?.dispatch({
      effects: setPendingCommentEffect.of(null),
    });
  }, [pendingComment]);

  const handleCancelPendingComment = useCallback(() => {
    setPendingComment(null);
    setPendingCommentSurface(null);
    viewRef.current?.dispatch({
      effects: setPendingCommentEffect.of(null),
    });
  }, []);

  const handleResolveComment = useCallback(async (commentId: string) => {
    if (!activePathRef.current) return;
    await resolveComment(activePathRef.current, commentId);
  }, []);

  const handleDeleteComment = useCallback(async (commentId: string) => {
    if (!activePathRef.current) return;
    await deleteComment(activePathRef.current, commentId);
  }, []);

  const handleEditComment = useCallback(async (commentId: string, content: string, image?: string) => {
    if (!activePathRef.current) return;
    await updateComment(activePathRef.current, commentId, content, image);
  }, []);

  const handleReplyComment = useCallback(async (commentId: string, content: string, image?: string) => {
    if (!activePathRef.current) return;
    await addReply(activePathRef.current, commentId, content, image);
  }, []);

  // Keyboard shortcut: Ctrl+Shift+M / Cmd+Shift+M to Add Comment
  useEffect(() => {
    const handleShortcut = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === "M" || e.key === "m")) {
        const view = viewRef.current;
        const sel = window.getSelection();
        const hasSelection =
          (view && !view.state.selection.main.empty) ||
          (Boolean(sel && !sel.isCollapsed && sel.toString().trim()));
        if (hasSelection) {
          e.preventDefault();
          handleStartAddComment();
        }
      }
    };
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, [handleStartAddComment]);

  const handleInlineAction = async (
    operation: "rewrite" | "expand" | "simplify" | "explain" | "custom",
    customInstruction?: string
  ) => {
    if (!selectionRange) return;
    const selection = selectionRange;
    const { text } = selection;
    const isPreviewSelection = selection.surface === "preview" || (viewMode === "preview" && selection.surface !== "editor");
    const sourceRange = operation === "explain" ? null : isPreviewSelection
      ? resolveInlineAISelection(content, text, selection.from)
      : selection.to > selection.from
        ? { from: selection.from, to: selection.to, sourceText: content.slice(selection.from, selection.to) }
        : resolveInlineAISelection(content, text, selection.from);

    if (operation !== "explain" && (!sourceRange || readOnly)) {
      setInlineError(readOnly
        ? "This note is read-only. Inline AI cannot change it."
        : "Could not locate the selected text in this note. Select it in Edit mode and try again.");
      return;
    }

    setIsInlineQuerying(true);
    setInlineError(null);
    setExplanation(null);
    setExplanationCoords(null);

    try {
      const activeTab = tabs.find((t) => t.id === activeTabId);
      const noteTitle = activeTab?.name || activeTab?.path?.split("/").pop()?.replace(".md", "") || "";
      const result = await executeInlineAIOperation(
        sourceRange?.sourceText || text,
        operation,
        customInstruction,
        content || "",
        noteTitle
      );
      if (operation === "explain") {
        setExplanation(result);
        setExplanationCoords({
          x: selection.rect.left + window.scrollX,
          y: selection.rect.bottom + window.scrollY + 8
        });
      } else {
        if (activePathRef.current !== activePath) return;
        const view = viewRef.current;
        if (view && view.state.doc.sliceString(sourceRange!.from, sourceRange!.to) === sourceRange!.sourceText) {
          view.dispatch({
            effects: setInlineAIPreviewEffect.of({
              from: sourceRange!.from,
              to: sourceRange!.to,
              before: sourceRange!.sourceText,
              after: result,
            }),
          });
        }
        setPendingInlineEdit({
          operation,
          before: sourceRange!.sourceText,
          after: result,
          from: sourceRange!.from,
          to: sourceRange!.to,
          rect: selection.rect,
        });
        if (viewMode === "preview") onViewModeChange("editor");
        setShowPromptInput(false);
        setCustomPromptText("");
      }
    } catch (err) {
      setInlineError(err instanceof Error ? err.message : "Inline AI operation failed.");
    } finally {
      setIsInlineQuerying(false);
    }
  };

  const activeSuggestions = useMemo(() => suggestions || [], [suggestions]);
  const activeNextStepSuggestions = useMemo(
    () => nextStepSuggestions || [],
    [nextStepSuggestions],
  );
  const endOfNoteSuggestions = useMemo(() => {
    const broaderPool = activeSuggestions
      .filter((suggestion) => suggestion.group === "broader")
      .sort((a, b) => b.similarity - a.similarity);
    const primary = broaderPool
      .filter((suggestion) => suggestion.similarity >= 0.4)
      .slice(0, 3);
    if (primary.length > 0) return primary;
    return broaderPool.slice(0, Math.min(1, broaderPool.length));
  }, [activeSuggestions]);
  const deferredContent = useDeferredValue(content);
  const nextStepEndSuggestions = useMemo(() => {
    const docText = deferredContent || "";
    return activeNextStepSuggestions
      .filter((suggestion) => {
        const titleEscaped = suggestion.title.replace(/[-\/\\^$*+?.()|[\]{}]/g, "\\$&");
        const regex = new RegExp(`\\[\\[${titleEscaped}(\\|[^\\]]+)?\\]\\]`, "i");
        return !regex.test(docText);
      })
      .filter((suggestion) => suggestion.similarity >= 0.35)
      .slice(0, 3);
  }, [activeNextStepSuggestions, deferredContent]);
  const showEndSuggestionContent =
    !isSpecialTab &&
    (activeSuggestions.length > 0 || nextStepEndSuggestions.length > 0) &&
    !isActivelyTyping &&
    (isSuggestionIdle || isNearNoteEnd);
  const hasAnySuggestionsRef = useRef(false);
  const hasSuggestions = activeSuggestions.length > 0 || activeNextStepSuggestions.length > 0;
  hasAnySuggestionsRef.current = hasSuggestions;

  const markActiveTyping = useCallback(() => {
    if (!hasAnySuggestionsRef.current) return;
    if (!isActivelyTypingRef.current) {
      isActivelyTypingRef.current = true;
      setIsActivelyTyping(true);
    }
    if (typingPauseTimerRef.current) {
      window.clearTimeout(typingPauseTimerRef.current);
    }
    typingPauseTimerRef.current = window.setTimeout(() => {
      isActivelyTypingRef.current = false;
      setIsActivelyTyping(false);
      typingPauseTimerRef.current = null;
    }, 1200);
  }, []);

  const isNearScrollEnd = useCallback((element: HTMLElement | null): boolean => {
    if (!element) return false;
    const remaining = element.scrollHeight - (element.scrollTop + element.clientHeight);
    return remaining <= 220;
  }, []);

  const updateEndSuggestionProximity = useCallback(() => {
    if (isSpecialTab) {
      setIsNearNoteEnd(false);
      return;
    }

    const editorVisible = viewMode === "editor" || viewMode === "split";
    const previewVisible = viewMode === "preview" || viewMode === "split";
    const editorScroller = editorVisible
      ? ((viewRef.current?.scrollDOM as HTMLElement | null) || null)
      : null;
    const previewScroller = previewVisible ? previewRef.current : null;

    setIsNearNoteEnd(
      isNearScrollEnd(editorScroller) || isNearScrollEnd(previewScroller),
    );
  }, [isNearScrollEnd, isSpecialTab, viewMode]);

  useEffect(() => {
    if (isSpecialTab || activeSuggestions.length === 0) {
      setIsSuggestionIdle(false);
      return;
    }

    setIsSuggestionIdle(false);
    const timer = window.setTimeout(() => {
      setIsSuggestionIdle(true);
    }, 600);

    return () => window.clearTimeout(timer);
  }, [activeSuggestions.length, activeTabId, isSpecialTab]);

  useEffect(() => {
    if (flowTriggerDelayTimerRef.current) {
      window.clearTimeout(flowTriggerDelayTimerRef.current);
      flowTriggerDelayTimerRef.current = null;
    }
    if (flowTriggerWindowTimerRef.current) {
      window.clearTimeout(flowTriggerWindowTimerRef.current);
      flowTriggerWindowTimerRef.current = null;
    }
    if (sectionPauseTimerRef.current) {
      window.clearTimeout(sectionPauseTimerRef.current);
      sectionPauseTimerRef.current = null;
    }
    if (sectionEnterTriggerTimerRef.current) {
      window.clearTimeout(sectionEnterTriggerTimerRef.current);
      sectionEnterTriggerTimerRef.current = null;
    }
  }, [activeTabId]);

  // Keep track of previous nextStepEndSuggestions and showEndSuggestionContent to animate closing smoothly
  useEffect(() => {
    const targetShow = showEndSuggestionContent;
    const targetSuggestions = nextStepEndSuggestions;

    // Case 1: We want to show suggestions (both show flag is true AND we have suggestions)
    if (targetShow && targetSuggestions.length > 0) {
      if (closingTimeoutRef.current) {
        window.clearTimeout(closingTimeoutRef.current);
        closingTimeoutRef.current = null;
      }
      setIsClosingSuggestions(false);
      setRenderedNextStepSuggestions(targetSuggestions);
      setRenderedShowEndSuggestions(true);
    }
    // Case 2: We are currently showing suggestions, but we should now hide them
    else if (renderedShowEndSuggestions && !isClosingSuggestions) {
      setIsClosingSuggestions(true);

      if (closingTimeoutRef.current) {
        window.clearTimeout(closingTimeoutRef.current);
      }

      closingTimeoutRef.current = window.setTimeout(() => {
        setIsClosingSuggestions(false);
        setRenderedShowEndSuggestions(false);
        setRenderedNextStepSuggestions([]);
        closingTimeoutRef.current = null;
      }, 350); // 350ms matching the CSS collapse animation duration
    }
  }, [showEndSuggestionContent, nextStepEndSuggestions, renderedShowEndSuggestions, isClosingSuggestions]);

  // Immediately clear closing state and hide suggestions when switching tabs
  useEffect(() => {
    if (closingTimeoutRef.current) {
      window.clearTimeout(closingTimeoutRef.current);
      closingTimeoutRef.current = null;
    }
    setIsClosingSuggestions(false);
    setRenderedShowEndSuggestions(false);
    setRenderedNextStepSuggestions([]);

    // Clear stable suggestion refs
    stableEndRef.current = null;
    previousContextVectorRef.current = null;
    intentShiftUntilRef.current = 0;
  }, [activeTabId]);

  useEffect(() => {
    return () => {
      if (typingPauseTimerRef.current) {
        window.clearTimeout(typingPauseTimerRef.current);
      }
      if (flowTriggerDelayTimerRef.current) {
        window.clearTimeout(flowTriggerDelayTimerRef.current);
      }
      if (flowTriggerWindowTimerRef.current) {
        window.clearTimeout(flowTriggerWindowTimerRef.current);
      }
      if (sectionPauseTimerRef.current) {
        window.clearTimeout(sectionPauseTimerRef.current);
      }
      if (sectionEnterTriggerTimerRef.current) {
        window.clearTimeout(sectionEnterTriggerTimerRef.current);
      }
      if (closingTimeoutRef.current) {
        window.clearTimeout(closingTimeoutRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (isSpecialTab || !("__TAURI_INTERNALS__" in window) || !navigator.platform.startsWith("Linux")) return;
    const editor = viewMode !== "preview" && viewRef.current?.scrollDOM;
    const preview = viewMode !== "editor" && previewRef.current;
    const stopEditor = editor ? attachNoteWheel(editor) : undefined;
    const stopPreview = preview ? attachNoteWheel(preview) : undefined;
    return () => {
      stopEditor?.();
      stopPreview?.();
    };
  }, [activePath, editorMountTick, isSpecialTab, previewEl, viewMode]);

  const previewHeadingLinesRef = useRef<number[]>([]);
  const previewHeadingElementsRef = useRef<HTMLElement[]>([]);
  useEffect(() => {
    if (isSpecialTab || viewMode === "editor") return;
    previewHeadingLinesRef.current = extractMarkdownHeadings(content).map(heading => heading.line);
  }, [content, isSpecialTab, viewMode]);

  useEffect(() => {
    if (isSpecialTab) {
      setIsNearNoteEnd(false);
      return;
    }

    let scrollFrame = 0;
    let scrollTarget: HTMLElement | null = null;
    let lastPublishedLine = 0;
    const publishLine = (line: number) => {
      if (!isFocusedRef.current || !activePathRef.current || line === lastPublishedLine) return;
      lastPublishedLine = line;
      document.dispatchEvent(new CustomEvent("editor:scroll-line", { detail: { line, path: activePathRef.current } }));
    };
    const updatePreviewHeadings = () => {
      previewHeadingElementsRef.current = Array.from(previewRef.current?.querySelectorAll<HTMLElement>(
        ".markdown-preview h1, .markdown-preview h2, .markdown-preview h3, .markdown-preview h4, .markdown-preview h5, .markdown-preview h6",
      ) || []);
    };
    const handleScroll = (event: Event) => {
      scrollTarget = event.currentTarget as HTMLElement;
      if (scrollFrame) return;
      scrollFrame = window.requestAnimationFrame(() => {
        scrollFrame = 0;
        const target = scrollTarget;
        if (!target) return;
        updateEndSuggestionProximity();
        if (isFocusedRef.current && activePathRef.current) {
          let line = 1;
          if (target === previewRef.current) {
            const headings = previewHeadingElementsRef.current;
            let low = 0;
            let high = headings.length;
            const threshold = target.scrollTop + 140;
            while (low < high) {
              const mid = (low + high) >>> 1;
              if (headings[mid].offsetTop <= threshold) low = mid + 1;
              else high = mid;
            }
            line = previewHeadingLinesRef.current[Math.max(0, low - 1)] || 1;
          }
          publishLine(line);
        }
        if (activePathRef.current) {
          onViewStateChangeRef.current?.(activePathRef.current, {
            scroll: target.scrollTop,
          });
        }
      });
    };
    const editorView = viewRef.current;
    const previewScroller = previewRef.current;

    const scrollTracker = editorView ? createEditorScrollTracker(editorView, (position) => {
      if (viewRef.current !== editorView) return;
      if (hasAnySuggestionsRef.current) setIsNearNoteEnd(position.nearEnd);
      publishLine(position.line);
      if (activePathRef.current) {
        onViewStateChangeRef.current?.(activePathRef.current, { scroll: position.scroll });
      }
    }, () => viewMode === "split" && isNearScrollEnd(previewScroller), () => hasAnySuggestionsRef.current) : undefined;
    editorScrollTrackerRef.current = scrollTracker || null;
    previewScroller?.addEventListener("scroll", handleScroll, { passive: true });
    updatePreviewHeadings();
    const headingObserver = previewScroller ? new MutationObserver(updatePreviewHeadings) : null;
    if (previewScroller) headingObserver?.observe(previewScroller, { childList: true, subtree: true });

    const rafId = window.requestAnimationFrame(updateEndSuggestionProximity);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.cancelAnimationFrame(scrollFrame);
      headingObserver?.disconnect();
      scrollTracker?.dispose();
      if (editorScrollTrackerRef.current === scrollTracker) editorScrollTrackerRef.current = null;
      previewScroller?.removeEventListener("scroll", handleScroll);
    };
  }, [
    activeTabId,
    editorMountTick,
    isSpecialTab,
    isNearScrollEnd,
    updateEndSuggestionProximity,
    viewMode,
  ]);

  useEffect(() => {
    if (isSpecialTab || !hasSuggestions) return;
    const rafId = window.requestAnimationFrame(updateEndSuggestionProximity);
    return () => window.cancelAnimationFrame(rafId);
  }, [content, hasSuggestions, isSpecialTab, updateEndSuggestionProximity]);
  const handleOpenImageLightbox = useCallback((src: string, alt: string, gallery?: ImageGallery) => {
    setImageLightbox(gallery ?? { items: [{ src, alt }], index: 0 });
  }, []);

  // Update available notes for autocomplete
  useEffect(() => {
    if (availableNotes) {
      setAvailableNotes(availableNotes);
    }
  }, [availableNotes]);

  // Handle checkbox toggle in preview - updates the source markdown
  const handleCheckboxToggle = useCallback(
    (checkboxIndex: number, checked: boolean) => {
      // Several tasks can be toggled before the debounced content prop catches up.
      const lines = contentRef.current.split("\n");
      const header = settings?.propertiesInDocument === "source" ? undefined : propertyHeader(contentRef.current);
      let currentCheckbox = 0;

      for (let i = header ? header.lines.length + 2 : 0; i < lines.length; i++) {
        const match = lines[i].match(/^(\s*[-*+]\s+)\[([ xX])\]/);
        if (match) {
          if (currentCheckbox === checkboxIndex) {
            // Toggle the checkbox
            lines[i] = lines[i].replace(
              /^(\s*[-*+]\s+)\[([ xX])\]/,
              `$1[${checked ? "x" : " "}]`,
            );
            contentRef.current = lines.join("\n");
            onContentChange(contentRef.current, true, activePathRef.current || undefined);
            return;
          }
          currentCheckbox++;
        }
      }
    },
    [onContentChange, settings?.propertiesInDocument],
  );

  const handleEndOfNoteAccept = useCallback(
    (path: string) => {
      const view = viewRef.current;
      if (!view) return;

      // Refocus editor to avoid browser scrolling to top due to widget DOM destruction focus loss
      view.focus();

      const targetName = path.split("/").pop()?.replace(/\.md$/, "") || path;
      const linkText = `[[${targetName}]]`;
      const currentDoc = view.state.doc.toString();
      const separator = currentDoc.endsWith("\n") ? "\n" : "\n\n";
      const insert = separator + linkText + "\n";

      view.dispatch({
        changes: { from: view.state.doc.length, to: view.state.doc.length, insert },
        selection: { anchor: view.state.doc.length + insert.length },
        scrollIntoView: true,
      });

      onAcceptSuggestion?.(path, "related");
    },
    [onAcceptSuggestion],
  );

  // Resizer logic
  const handleDrag = useCallback((e: MouseEvent) => {
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const newWidth = ((e.clientX - rect.left) / rect.width) * 100;
    if (newWidth > 15 && newWidth < 85) setEditorWidth(newWidth);
  }, []);

  const stopDrag = useCallback(() => {
    document.removeEventListener("mousemove", handleDrag);
    document.removeEventListener("mouseup", stopDrag);
    document.body.style.cursor = "default";
  }, [handleDrag]);

  const startDrag = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      document.addEventListener("mousemove", handleDrag);
      document.addEventListener("mouseup", stopDrag);
      document.body.style.cursor = "ew-resize";
    },
    [handleDrag, stopDrag],
  );

  // Ctrl/Cmd + wheel to zoom editor/preview text size
  const handleZoomWheel = useCallback(
    (e: WheelEvent) => {
      if (settings?.quickFontSizeAdjustment === false) return;
      if (!(e.ctrlKey || e.metaKey)) return;

      const targetNode = e.target as Node | null;
      const targetElement =
        targetNode instanceof HTMLElement ? targetNode : null;
      if (isSpecialTab) {
        const isCanvasNoteBody = !!targetElement?.closest(".cv-embedded-md");
        if (!isCanvasNoteBody) return;
      }

      e.preventDefault();
      e.stopPropagation();

      let scope: "both" | "editor" | "preview" = "both";
      if (isSpecialTab) {
        scope = "preview";
      } else if (e.shiftKey) {
        if (targetNode && editorRef.current?.contains(targetNode)) {
          scope = "editor";
        } else if (targetNode && previewRef.current?.contains(targetNode)) {
          scope = "preview";
        } else {
          return;
        }
      }

      wheelRemainderRef.current += e.deltaY;
      const threshold = 80;
      const steps = Math.trunc(Math.abs(wheelRemainderRef.current) / threshold);
      if (steps === 0) return;

      const direction = wheelRemainderRef.current < 0 ? 1 : -1;
      onAdjustFontSize(direction * steps, scope);
      wheelRemainderRef.current -=
        Math.sign(wheelRemainderRef.current) * steps * threshold;
    },
    [onAdjustFontSize, isSpecialTab, settings?.quickFontSizeAdjustment],
  );

  useEffect(() => {
    const container = containerRef.current;
    if (!container || settings?.quickFontSizeAdjustment === false) return;

    container.addEventListener("wheel", handleZoomWheel, { passive: false });
    return () => container.removeEventListener("wheel", handleZoomWheel);
  }, [handleZoomWheel, settings?.quickFontSizeAdjustment]);

  // Handle image paste from clipboard
  const handlePaste = useCallback(
    async (e: ClipboardEvent) => {
      if (!viewRef.current) return;

      const items = e.clipboardData?.items;
      if (!items) return;

      for (const item of items) {
        if (item.type.startsWith("image/")) {
          e.preventDefault();
          const file = item.getAsFile();
          if (file) {
            let imagePath: string | null = null;
            if (onImagePaste) {
              try {
                imagePath = await onImagePaste(file);
              } catch (err) {
                console.error("Could not save pasted image:", err);
              }
            }
            if (!onImagePaste) {
              imagePath = await new Promise<string>((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(reader.result as string);
                reader.onerror = reject;
                reader.readAsDataURL(file);
              });
            }
            if (imagePath) {
              // Insert markdown image syntax at cursor
              const view = viewRef.current;
              const pos = view.state.selection.main.head;
              const fileName = file.name || "image.png";
              const imageMarkdown = `![${fileName}](${imagePath})\n`;
              view.dispatch({
                changes: { from: pos, insert: imageMarkdown },
                selection: { anchor: pos + imageMarkdown.length },
              });
            }
          }
          break;
        }
      }
    },
    [onImagePaste],
  );

  // Handle image drop
  const handleDrop = useCallback(
    async (e: DragEvent) => {
      if (!viewRef.current) return;

      const files = e.dataTransfer?.files;
      if (!files) return;

      for (const file of files) {
        if (file.type.startsWith("image/")) {
          e.preventDefault();
          let imagePath: string | null = null;
          if (onImagePaste) {
            try {
              imagePath = await onImagePaste(file);
            } catch (err) {
              console.error("Could not save dropped image:", err);
            }
          }
          if (!onImagePaste) {
            imagePath = await new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(reader.result as string);
              reader.onerror = reject;
              reader.readAsDataURL(file);
            });
          }
          if (imagePath) {
            const view = viewRef.current;
            const coords = { x: e.clientX, y: e.clientY };
            const pos = view.posAtCoords(coords) ?? view.state.selection.main.head;
            const fileName = file.name || "image.png";
            const imageMarkdown = `![${fileName}](${imagePath})\n`;
            view.dispatch({
              changes: { from: pos, insert: imageMarkdown },
              selection: { anchor: pos + imageMarkdown.length },
            });
          }
          break;
        }
      }
    },
    [onImagePaste],
  );

  // CodeMirror's domEventHandlers own paste/drop. A second bubbling listener here
  // inserted the same clipboard image twice.
  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;

    const allowDrop = (event: DragEvent) => event.preventDefault();
    editor.addEventListener("dragover", allowDrop);

    return () => {
      editor.removeEventListener("dragover", allowDrop);
    };
  }, []);

  // Read mode image paste listener
  useEffect(() => {
    const previewElTarget = previewRef.current || previewEl;
    if (!previewElTarget || viewMode !== "preview") return;

    const handlePreviewPaste = async (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target?.closest(".cm-comment-input-box") ||
        target?.closest("input") ||
        target?.closest("textarea")
      ) {
        return;
      }

      const items = e.clipboardData?.items;
      if (!items) return;

      for (const item of items) {
        if (item.type.startsWith("image/")) {
          e.preventDefault();
          const file = item.getAsFile();
          if (file) {
            let imagePath: string | null = null;
            if (onImagePaste) {
              try {
                imagePath = await onImagePaste(file);
              } catch {}
            }
            if (!onImagePaste) {
              imagePath = await new Promise<string>((resolve) => {
                const reader = new FileReader();
                reader.onload = () => resolve(reader.result as string);
                reader.readAsDataURL(file);
              });
            }
            if (imagePath) {
              const fileName = file.name || "image.png";
              const imageMarkdown = `\n\n![${fileName}](${imagePath})\n`;
              onContentChange(content + imageMarkdown, true, activePathRef.current || undefined);
            }
          }
          break;
        }
      }
    };

    previewElTarget.addEventListener("paste", handlePreviewPaste);
    return () => {
      previewElTarget.removeEventListener("paste", handlePreviewPaste);
    };
  }, [viewMode, previewEl, content, onImagePaste, onContentChange]);

  const handlePasteRef = useRef(handlePaste);
  handlePasteRef.current = handlePaste;
  const handleDropRef = useRef(handleDrop);
  handleDropRef.current = handleDrop;

  // Keep contentRef in sync
  useEffect(() => {
    contentRef.current = content;
  }, [content]);

  const needsEditorView = !isSpecialTab && viewMode !== "preview";
  const location = useMemo(
    () => isSpecialTab ? null : noteLocation(vaultName, locationPath ?? activePath),
    [isSpecialTab, vaultName, locationPath, activePath],
  );
  const liveNote = Boolean(location) && settings?.defaultEditingMode !== "source";
  const propertyNote = !isSpecialTab && !!activePath && /\.md$/i.test(activePath) && !activePath.startsWith("__");
  const concealYaml = propertyNote && settings?.defaultEditingMode !== "source" && settings?.propertiesInDocument !== "source";
  const properties = propertyNote && activePath && (settings?.propertiesInDocument ?? "visible") === "visible"
    && propertyHeader(content) ? (
      <InlineNoteProperties key={vaultGeneration + ":" + activePath} source={content}
        editor={viewRef} host={containerRef} content={contentRef} path={activePath} generation={vaultGeneration}
        notes={availableNotes} readOnly={readOnly} onOpen={onOpenNote} onChange={next => onContentChange(next, true, activePath)} />
    ) : null;
  const propertyHost = properties && concealYaml && needsEditorView && viewRef.current?.dom.dataset.notePath === activePath
    ? viewRef.current?.state.field(propertyWidget, false)?.widget.host : undefined;
  const referencePath = location && settings?.coreBacklinks !== false && onOpenNote
    ? locationPath ?? activePath : undefined;
  const referenceView = liveNote && needsEditorView && viewRef.current?.dom.dataset.notePath === activePath
    ? viewRef.current : null;
  const referenceHost = referenceView?.state.field(noteReferencesField, false)?.slot.host;
  const breadcrumb = location && (
    <NoteLocation key={"location:" + location.path} location={location} notes={availableNotes} onOpen={onOpenNote} />
  );

  // Initialize CodeMirror only while the editing surface is visible. Reading
  // mode owns its image DOM; a hidden editor would decode the same media twice.
  useEffect(() => {
    const trimViewCache = () => {
      const cache = editorViewCacheRef.current;
      while (cache.size > 8) {
        const oldestPath = cache.keys().next().value!;
        cache.get(oldestPath)?.dispose();
        cache.delete(oldestPath);
      }
    };
    // Retrieve the destination before enforcing the inactive-view limit.
    // Cleanup briefly adds the outgoing view to the cache during a switch.
    if (!needsEditorView) { trimViewCache(); return; }
    if (!editorRef.current) return;

    const activateView = (record: CachedEditorView, reused = false) => {
      const { view, editor } = record;
      view.dom.dataset.notePath = activePath || "";
      view.dom.dataset.vaultGeneration = String(vaultGeneration);
      if (view.dom.parentElement !== editorRef.current) editorRef.current?.append(view.dom);
      view.dom.style.display = "";
      viewRef.current = view;
      obsidianEditorRef.current = editor;
      viewHasUsedCRDTRef.current = Boolean(yCollabExtensionRef.current);
      syncObsidianEditorContext();
      toggleVimMode(view, readVimModeSetting());
      if (reused) view.requestMeasure();
      let restoreFrame: number | undefined;
      if (view.state.doc.length > 0 && pendingViewStateRestorePathRef.current === activePath) {
        pendingViewStateRestorePathRef.current = null;
        if (!reused && activePath) {
          restoreFrame = restoreEditorScroll(view, getViewStateRef.current?.(activePath)?.scroll);
        }
      }
      const stopGutterAlignment = observeEditorGutterAlignment(view, editorRef.current!);
      let cancelWarmup: (() => void) | undefined;
      const warmFrame = window.requestAnimationFrame(() => {
        if (viewRef.current === view) cancelWarmup = warmEditorImages(view);
      });
      onEditorViewReady?.(view, activePath || undefined);
      setEditorMountTick((tick) => tick + 1);

      return () => {
        if (restoreFrame !== undefined) window.cancelAnimationFrame(restoreFrame);
        stopGutterAlignment();
        window.cancelAnimationFrame(warmFrame);
        cancelWarmup?.();
        if (activePath && !viewHasUsedCRDTRef.current) {
          const cache = editorStateCacheRef.current;
          cache.delete(activePath);
          cache.set(activePath, { state: view.state, settings, readOnly });
          if (cache.size > 8) cache.delete(cache.keys().next().value!);
        }
        const obsidianApp = (window as any).__oo_app;
        if (obsidianApp?.workspace?.activeEditor?.editor === editor) {
          obsidianApp.workspace.activeEditor = null;
        }
        releaseMarkdownEditor(boundMarkdownViewRef.current, editor);
        boundMarkdownViewRef.current = null;
        viewRef.current = null;
        obsidianEditorRef.current = null;
        onEditorViewReady?.(null, activePath || undefined);

        if (unmountingRef.current || viewHasUsedCRDTRef.current || !activePath) {
          record.dispose();
          return;
        }
        view.dom.style.display = "none";
        view.dom.remove();
        const cache = editorViewCacheRef.current;
        cache.delete(activePath);
        cache.set(activePath, record);
      };
    };

    const cachedView = activePath ? editorViewCacheRef.current.get(activePath) : undefined;
    if (cachedView) {
      editorViewCacheRef.current.delete(activePath!);
      trimViewCache();
      if (!yCollabExtensionRef.current && cachedView.settings === settings &&
          cachedView.readOnly === readOnly && matchesContent(cachedView.view.state)) {
        return activateView(cachedView, true);
      }
      cachedView.dispose();
    }
    trimViewCache();

    // Create new editor view
    const cachedState = activePathRef.current ? getViewStateRef.current?.(activePathRef.current) : undefined;
    const initialCursor = cachedState?.cursor ?? 0;

    const cachedEditorState = activePath ? editorStateCacheRef.current.get(activePath) : undefined;
    const reusableState = !yCollabExtensionRef.current && cachedEditorState &&
      cachedEditorState.settings === settings &&
      cachedEditorState.readOnly === readOnly &&
      matchesContent(cachedEditorState.state)
      ? cachedEditorState.state
      : null;
    viewHasUsedCRDTRef.current = Boolean(yCollabExtensionRef.current);
    const loaded = reusableState ? { doc: reusableState.doc, extension: [] } : sourceDocument(content);
    const state = reusableState ?? EditorState.create({
      doc: loaded.doc,
      selection: { anchor: Math.max(concealYaml ? propertyLayout(loaded.doc)?.from ?? 0 : 0,
        Math.min(initialCursor, loaded.doc.length)) },
      extensions: [
        loaded.extension,
        codeMirrorPluginExceptionSink,
        // Dynamically configured collaboration compartment (Yjs yCollab vs legacy history/cursors)
        collabCompartmentRef.current.of(
          yCollabExtensionRef.current
            ? [yCollabExtensionRef.current]
            : [history(), remoteCursorsExtension()]
        ),
        // CodeMirror owns the match decorations. The floating panel owns the controls.
        search({ createPanel: () => {
          const dom = document.createElement("div");
          dom.hidden = true;
          return { dom };
        } }),
        drawSelection({ cursorBlinkRate: 1200 }),
        caretMotion,
        highlightSelectionMatches(),
        // Handle resize arrows before the editor moves its text cursor.
        imageWidgetPlugin(handleOpenImageLightbox),
        editorKeymapCompartmentRef.current.of(getEditorKeymapExtensions(settings)),
        markdown({ codeLanguages: codeLanguage }),
        codeDisplays,
        codeHover,
        codeFolding(),
        editorSettingsCompartmentRef.current.of(getEditorSettingsExtensions(settings)),
        syntaxHighlighting(markdownHighlightStyle),
        linkAutocomplete([formatSlashCompletion]),
        linkAutocompleteTheme,
        editorBehaviorCompartmentRef.current.of(getEditorBehaviorExtensions(settings, concealYaml)),
        wikiLinkPlugin((linkName, heading) => onLinkClickRef.current(linkName, heading)),
        tagPlugin(),
        // These fields are part of Obsidian's CM6 contract. Community editor
        // extensions (Advanced Canvas, Icon Folder, and others) read them
        // directly through state.field(...).
        editorInfoField,
        editorEditorField,
        editorLivePreviewField,
        vimCompartment.of([]),
        spellcheckCompartmentRef.current.of(
          EditorView.contentAttributes.of({ spellcheck: readSpellcheckSetting() ? "true" : "false" })
        ),
        pluginExtensionsCompartmentRef.current.of(
          getSafePluginEditorExtensions(),
        ),
        ...(location && onOpenNote ? [noteReferencesField] : []),
        suggestionContentCompartmentRef.current.of(
          suggestionContentStateField(() => suggestionOptionsRef.current!),
        ),
        inlineAIPreviewField,
        EditorView.updateListener.of((update) => {
          if (viewRef.current !== update.view || activePathRef.current !== activePath) return;
          if (update.selectionSet && isFocusedRef.current) {
            const generation = generationRef.current;
            selectionOwners.current.set(update.view, generation);
            const selected = update.state.selection.main;
            if (selected.empty) {
              if (selectionRangeRef.current || !update.startState.selection.main.empty) setSelectionRange(null);
            } else requestAnimationFrame(() => {
              if (generationRef.current !== generation || viewRef.current !== update.view || !isFocusedRef.current) return;
              const current = viewRef.current.state.selection.main;
              if (current.empty) return;
              const start = viewRef.current.coordsAtPos(current.from);
              const end = viewRef.current.coordsAtPos(current.to);
              if (start && end) setSelectionRange({ generation, from: current.from, to: current.to, text: viewRef.current.state.sliceDoc(current.from, current.to), rect: new DOMRect(Math.min(start.left, end.left), start.top, Math.abs(end.right - start.left), end.bottom - start.top) });
            });
          }
          if (update.selectionSet && activePathRef.current) {
            onViewStateChangeRef.current?.(activePathRef.current, {
              cursor: update.state.selection.main.head,
            });
            if (isFocusedRef.current) {
              try {
                const pos = update.state.selection.main.head;
                const line = update.state.doc.lineAt(pos).number;
                const cursorKey = `${activePathRef.current}\0${line}`;
                if ((update.view as any).__ooLastCursorLineKey !== cursorKey) {
                  (update.view as any).__ooLastCursorLineKey = cursorKey;
                  document.dispatchEvent(
                    new CustomEvent("editor:cursor-line", {
                      detail: { line, path: activePathRef.current },
                    })
                  );
                }
              } catch (err) {
                console.error("Error dispatching cursor-line event:", err);
              }
            }
          }
          if ((update.selectionSet || update.docChanged || update.focusChanged) && activePathRef.current) {
            try {
              const pos = update.state.selection.main.head;
              const lineObj = update.state.doc.lineAt(pos);
              let headingLevel: number | null = null;
              const match = lineObj.text.match(/^(#{1,6})\s/);
              if (match) {
                headingLevel = match[1].length;
              }
              const formatKey = `${activePathRef.current}\0${headingLevel ?? ""}`;
              if ((update.view as any).__ooLastFormatStateKey !== formatKey) {
                (update.view as any).__ooLastFormatStateKey = formatKey;
                document.dispatchEvent(
                  new CustomEvent("editor:format-state", {
                    detail: { path: activePathRef.current, heading: headingLevel },
                  })
                );
              }
            } catch (err) {
              // Ignore
            }
          }
          if (update.docChanged) {
            // A change is a "user edit" if it changed the doc AND is not
            // explicitly marked as remote (from collaboration) or a
            // programmatic content-sync ('setContent').  This catches
            // raw view.dispatch() calls from paste, drop, image insert,
            // and AI suggestions that lack userEvent annotations.
            const isRemoteOrSync = update.transactions.some(
              (tr) =>
                tr.annotation(Transaction.remote) ||
                tr.isUserEvent("setContent"),
            );
            const isUserEdit = !isRemoteOrSync;
            // Read from refs to avoid stale closures -- the CM view is
            // created once per tab and these callbacks change when the
            // collab space becomes active asynchronously.
            if (isUserEdit && activePath && localDocumentRef.current) {
              localDocumentRef.current(NoteSnapshot.fromState(update.state), true, activePath);
            } else {
              onContentChangeRef.current(sourceString(update.state), isUserEdit, activePath || undefined);
            }
            if (isUserEdit) {
              recordFocusEdit(update.state.doc.length - update.startState.doc.length);
              // Record that a local edit just happened, so the content-sync
              // effect knows not to overwrite the CM doc with stale content.
              lastLocalEditTsRef.current = Date.now();
              pendingViewStateRestorePathRef.current = null;

              // Extract granular operations for legacy collaboration broadcast.
              // Skip when Yjs CRDT is active -- Yjs handles update propagation
              // via its own doc.on('update') listener, not through extracted ops.
              if (!yCollabExtensionRef.current) {
                const collabOps = onCollabOperationsRef.current;
                const cid = localClientIdRef.current;
                if (collabOps && cid) {
                  const allOps = extractOperations(update.changes, cid, authManager.getUserId() || undefined);
                  if (allOps.length > 0) {
                    collabOps(allOps);
                  }
                }
              }

              markActiveTyping();
            }
          }
          // Cursor/selection change detection for presence broadcast.
          // Only broadcast when the selection change was NOT caused by a remote
          // transaction -- otherwise we bounce cursor positions back to peers,
          // creating feedback loops.
          const cursorCb = onCursorChangeRef.current;
          if (update.selectionSet && cursorCb && !update.transactions.some(tr => tr.annotation(Transaction.remote))) {
            const sel = update.state.selection.main;
            cursorCb({ from: sel.from, to: sel.to });
          }
        }),
        EditorView.domEventHandlers({
          pointerdown() {
            pendingViewStateRestorePathRef.current = null;
            return false;
          },
          scroll(event, view) {
            if (event.target === view.scrollDOM && viewRef.current === view) {
              editorScrollTrackerRef.current?.schedule();
            }
            return false;
          },
          paste(event, _view) {
            const items = event.clipboardData?.items;
            if (!items) return false;
            for (const item of items) {
              if (item.type.startsWith("image/")) {
                void handlePasteRef.current(event);
                return true;
              }
            }
            return false;
          },
          drop(event, _view) {
            const files = event.dataTransfer?.files;
            if (!files) return false;
            for (const file of files) {
              if (file.type.startsWith("image/")) {
                void handleDropRef.current(event);
                return true;
              }
            }
            return false;
          },
          contextmenu(event, _view) {
            handleContextMenuRef.current?.(event);
            return true;
          },
        }),
        EditorView.editable.of(!readOnly),
        EditorView.scrollMargins.of(noteDockMargins),
        EditorView.theme({
          "&": {
            height: "100%",
            fontSize: "var(--preview-font-size, var(--editor-font-size))",
            color: "var(--text-primary)",
            backgroundColor: "transparent",
            caretColor: "var(--editor-caret)",
          },
          ".cm-scroller": {
            position: "relative",
            overflowY: "auto",
            overflowX: "hidden",
            boxSizing: "border-box",
            width: "100%",
            maxWidth: "100%",
            fontFamily: "var(--font-family)",
            lineHeight: "var(--editor-line-height, 1.5)",
          },
          ".cm-content": {
            padding: "80px 44px",
            boxSizing: "border-box",
            width: "100%",
            maxWidth: "var(--reading-view-width)",
            minWidth: "0",
            margin: "0 auto",
            caretColor: "var(--editor-caret)",
            lineHeight: "var(--editor-line-height, 1.5)",
          },
          ".cm-line": {
            padding: "0",
            borderRadius: "0",
            width: "100%",
            maxWidth: "100%",
            boxSizing: "border-box",
            overflowWrap: "break-word",
            caretColor: "var(--editor-caret)",
            lineHeight: "inherit",
          },
          ".cm-image-widget": {
            display: "block",
            position: "relative",
            width: "100%",
            maxWidth: "100%",
            boxSizing: "border-box",
            margin: "0",
            clear: "both",
            contain: "layout style",
          },
          ".cm-image-widget-stage": {
            display: "block",
            position: "relative",
            maxWidth: "100%",
            width: "fit-content",
            boxSizing: "border-box",
            overflow: "hidden",
            contain: "layout style",
          },
          ".cm-image-widget-image": {
            display: "block",
            maxWidth: "100%",
            height: "auto !important",
            boxSizing: "border-box",
            userSelect: "none",
            cursor: "grab",
          },
          ".cm-image-widget-resize-edge": {
            position: "absolute",
            top: "0",
            bottom: "0",
            width: "10px",
            cursor: "ew-resize",
            zIndex: "1",
          },
          ".cm-image-widget-resize-edge-left": {
            left: "0",
          },
          ".cm-image-widget-resize-edge-right": {
            right: "0",
          },
          ".cm-image-widget-src": {
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
            maxWidth: "240px",
          },
          ".cm-live-short-url": {
            fontFamily: "var(--font-mono)",
            fontSize: "0.85em",
            color: "var(--text-muted)",
            backgroundColor: "var(--bg-tertiary)",
            borderRadius: "var(--radius-sm, 4px)",
            padding: "1px 6px",
          },
          ".cm-image-widget-resize": {
            position: "absolute",
            right: "0",
            bottom: "0",
            width: "22px",
            height: "22px",
            padding: "0",
            border: "0",
            borderRadius: "6px 0 0 0",
            background: "var(--bg-elevated)",
            color: "var(--text-primary)",
            cursor: "ew-resize",
            opacity: "0",
            zIndex: "2",
          },
          ".cm-image-widget-resize::after": {
            content: '""',
            position: "absolute",
            right: "5px",
            bottom: "5px",
            width: "8px",
            height: "8px",
            borderRight: "2px solid currentColor",
            borderBottom: "2px solid currentColor",
          },
          ".cm-image-widget:hover .cm-image-widget-resize, .cm-image-widget-resize:focus-visible": {
            opacity: "1",
          },
          ".cm-image-widget-meta": {
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            maxWidth: "100%",
            boxSizing: "border-box",
            gap: "8px",
            position: "absolute",
            left: "6px",
            bottom: "6px",
            width: "max-content !important",
            padding: "4px 6px",
            borderRadius: "var(--radius-sm, 4px)",
            backgroundColor: "var(--bg-elevated)",
            opacity: "0",
            pointerEvents: "none",
            fontSize: "11px",
            color: "var(--text-muted)",
          },
          ".cm-image-widget:hover .cm-image-widget-meta, .cm-image-widget:focus-within .cm-image-widget-meta": {
            opacity: "1",
            pointerEvents: "auto",
          },
          ".cm-image-widget-meta button": {
            background: "none",
            border: "none",
            color: "var(--text-muted)",
            cursor: "pointer",
            fontSize: "11px",
            padding: "2px 6px",
            borderRadius: "var(--radius-sm, 4px)",
            transition: "all 0.15s ease",
          },
          ".cm-image-widget-meta button:focus-visible": {
            outline: "2px solid var(--accent-primary)",
          },
          ".cm-image-widget-meta button:hover": {
            color: "var(--text-primary)",
            background: "var(--bg-hover)",
          },
          ".cm-image-widget-delete:hover": {
            color: "var(--text-danger, #ef4444)",
            background: "var(--bg-hover)",
          },
          ".cm-line[class*='cm-heading-'] span:not(.cm-live-code):not(.cm-live-link):not(.cm-live-wikilink):not(.cm-live-highlight)": {
            fontFamily: "var(--font-family) !important",
            color: "inherit !important",
            fontWeight: "inherit !important",
          },
          ".cm-line[class*='cm-heading-']": {
            position: "relative",
          },
          ".cm-line[class*='cm-heading-'] > .cm-widgetBuffer": {
            position: "absolute",
            width: "0",
            height: "0",
            pointerEvents: "none",
          },
          ".cm-live-highlight, mark": {
            color: "#000000 !important",
          },
          ".cm-live-html-content *, .cm-live-highlight *, mark *": {
            color: "inherit !important",
            fontStyle: "inherit !important",
            fontWeight: "inherit !important",
            textDecoration: "inherit !important",
          },
          ".cm-heading-1": {
            fontSize: "var(--h1-size, 2.7em)",
            fontWeight: "var(--h1-weight, 650)",
            color: "var(--h1-color, var(--text-primary))",
            lineHeight: "var(--h1-line-height, 1.12)",
            letterSpacing: "-0.035em",
            paddingTop: "0",
            paddingBottom: "26px",
          },
          ".cm-heading-2": {
            fontSize: "var(--h2-size, 1.53em)",
            fontWeight: "var(--h2-weight, 600)",
            color: "var(--h2-color, var(--text-primary))",
            lineHeight: "var(--h2-line-height, 1.25)",
            letterSpacing: "-0.018em",
            paddingTop: "24px",
            paddingBottom: "6px",
          },
          ".cm-heading-3": {
            fontSize: "var(--h3-size, 1.37em)",
            fontWeight: "var(--h3-weight, 600)",
            color: "var(--h3-color, var(--text-primary))",
            lineHeight: "var(--h3-line-height, 1.3)",
            paddingTop: "1.3rem",
            paddingBottom: "0.6rem",
          },
          ".cm-heading-4": {
            fontSize: "var(--h4-size, 1.25em)",
            fontWeight: "var(--h4-weight, 600)",
            color: "var(--h4-color, var(--text-primary))",
            lineHeight: "var(--h4-line-height, 1.4)",
            paddingTop: "1.2rem",
            paddingBottom: "0.5rem",
          },
          ".cm-heading-5": {
            fontSize: "var(--h5-size, 1.1em)",
            fontWeight: "var(--h5-weight, 600)",
            color: "var(--h5-color, var(--text-primary))",
            lineHeight: "var(--h5-line-height, 1.4)",
            paddingTop: "1rem",
            paddingBottom: "0.5rem",
          },
          ".cm-heading-6": {
            fontSize: "var(--h6-size, 1em)",
            fontWeight: "var(--h6-weight, 600)",
            color: "var(--h6-color, var(--text-primary))",
            lineHeight: "var(--h6-line-height, 1.4)",
            paddingTop: "1rem",
            paddingBottom: "0.5rem",
          },
          ".cm-heading-2.cm-live-after-p": {
            paddingTop: "10px",
          },
          ".cm-heading-3.cm-live-after-p": {
            paddingTop: "calc(1.3rem - 14px)",
          },
          ".cm-heading-4.cm-live-after-p": {
            paddingTop: "calc(1.2rem - 14px)",
          },
          ".cm-heading-5.cm-live-after-p, .cm-heading-6.cm-live-after-p": {
            paddingTop: "calc(1rem - 14px)",
          },
          ".cm-heading-2.cm-live-after-h1, .cm-heading-3.cm-live-after-h1, .cm-heading-4.cm-live-after-h1, .cm-heading-5.cm-live-after-h1, .cm-heading-6.cm-live-after-h1": {
            paddingTop: "0",
          },
          ".cm-live-blank-line": {
            display: "block",
            minHeight: "1lh",
          },
          ".cm-live-image-line": {
            marginBottom: "0",
            paddingBottom: "14px",
            position: "relative",
          },
          ".cm-live-image-line > .cm-widgetBuffer": {
            position: "absolute",
            width: "0",
            height: "0",
            pointerEvents: "none",
          },
          ".cm-live-rule-line": {
            position: "relative",
          },
          ".cm-live-rule-line > .cm-widgetBuffer": {
            position: "absolute",
            width: "0",
            height: "0",
            pointerEvents: "none",
          },
          ".cm-live-horizontal-rule": {
            border: "0",
            borderTop: "var(--hr-thickness, 1px) solid var(--hr-color, var(--border-medium))",
            margin: "1.5rem 0",
          },
          ".cm-live-paragraph-end": {
            paddingBottom: "14px",
          },
          ".cm-live-paragraph-line": {
            lineHeight: "var(--editor-line-height, 1.5)",
          },
          "&.cm-focused > .cm-scroller > .cm-cursorLayer .cm-cursor": {
            borderLeft: "2px solid var(--editor-caret, var(--text-primary, #eef3ff))",
            transition: "none !important",
          },
          ".cm-cursor": {
            transition: "none !important",
          },
          ".cm-dropCursor": {
            borderLeft: "2px solid var(--editor-caret, var(--text-primary, #eef3ff))",
          },
          ".cm-fatCursor": {
            backgroundColor: "var(--editor-caret)",
          },
          ".cm-activeLine": {
            backgroundColor: "var(--editor-active-line)",
          },
          ".cm-focused .cm-activeLine": {
            boxShadow: "inset 0 0 0 1px var(--editor-active-line-border)",
          },
          ".cm-selectionBackground": {
            backgroundColor: "var(--editor-selection)",
          },
          ".cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection":
          {
            backgroundColor: "var(--editor-selection-focused)",
          },
          ".cm-gutters": {
            backgroundColor: "transparent",
            border: "none",
          },
          ".cm-wikilink": {
            color: "var(--editor-link)",
            textDecoration: "none",
            cursor: "pointer",
            transition: "color 0.2s",
            borderBottom: "1px dotted transparent",
          },
          ".cm-wikilink:hover": {
            color: "var(--editor-link-hover)",
            borderBottomColor: "var(--editor-link-hover)",
          },
          ".cm-tag-mark": {
            color: "var(--editor-tag)",
            backgroundColor: "var(--editor-tag-bg)",
            fontWeight: "600",
            borderRadius: "999px",
            padding: "0 5px",
          },
          // Keep CodeMirror's cursor buffers on selected lines and around
          // actual widgets. Inactive Markdown markers need no layout boxes.
          ".cm-live-inactive-paragraph .cm-live-hidden-mark, .cm-live-inactive-paragraph .cm-widgetBuffer:has(+ .cm-live-hidden-mark), .cm-live-inactive-paragraph .cm-live-hidden-mark + .cm-widgetBuffer": {
            display: "none",
          },
          ".cm-live-hidden-mark": {
            display: "inline",
            fontSize: "0",
            lineHeight: "0",
            width: "0",
            overflow: "hidden",
            opacity: "0",
            pointerEvents: "none",
          },
          ".cm-live-strong": {
            fontWeight: "700",
            color: "inherit",
          },
          ".cm-live-emphasis": {
            fontStyle: "italic",
            color: "inherit",
          },
          ".cm-live-strike": {
            textDecoration: "line-through",
            color: "inherit",
          },
          ".cm-live-highlight": {
            backgroundColor: "#ffff00",
            borderRadius: "2px",
            padding: "0 2px",
            color: "#000000 !important",
          },
          ".cm-live-code": {
            borderRadius: "var(--radius-sm, 4px)",
            backgroundColor: "var(--code-background, var(--bg-tertiary))",
            color: "var(--code-normal, var(--text-primary))",
            fontFamily: "var(--font-mono)",
            padding: "0.2em 0.4em",
            fontSize: "0.9em",
          },
          ".cm-live-link, .cm-live-wikilink": {
            color: "var(--text-primary)",
            textDecoration: "underline",
            textDecorationColor: "var(--text-muted)",
            cursor: "pointer",
          },
          ".cm-live-link:hover, .cm-live-wikilink:hover": {
            color: "var(--text-primary)",
            textDecorationColor: "var(--text-primary)",
          },
          ".cm-live-codeblock-line": {
            backgroundColor: "var(--bg-secondary)",
            color: "var(--text-primary)",
            fontFamily: "var(--font-mono)",
            fontSize: "0.9em",
            lineHeight: "1.6",
            borderLeft: "1px solid var(--border-subtle)",
            borderRight: "1px solid var(--border-subtle)",
            paddingLeft: "var(--space-4, 16px)",
            paddingRight: "var(--space-4, 16px)",
          },
          ".cm-live-codeblock-first": {
            paddingTop: "var(--space-4, 16px)",
            borderTop: "1px solid var(--border-subtle)",
            borderTopLeftRadius: "6px",
            borderTopRightRadius: "6px",
            marginTop: "0",
          },
          ".cm-live-codeblock-last": {
            paddingBottom: "var(--space-4, 16px)",
            borderBottom: "1px solid var(--border-subtle)",
            borderBottomLeftRadius: "6px",
            borderBottomRightRadius: "6px",
            marginBottom: "0",
          },
          ".cm-live-codeblock-fence": {
            minHeight: "0",
          },
          ".cm-live-codeblock-fence-hidden": {
            lineHeight: "0",
            minHeight: "0",
          },
          ".cm-live-table-wrapper": {
            width: "100%",
            overflowX: "auto",
            padding: "0",
            margin: "1.5rem 0",
          },
          ".cm-live-table": {
            width: "100%",
            borderCollapse: "collapse",
            fontFamily: "var(--font-family)",
            fontSize: "var(--preview-font-size, var(--editor-font-size))",
            color: "var(--text-primary)",
            border: "var(--table-border-width, 1px) solid var(--table-border-color, var(--border-medium))",
          },
          ".cm-live-table th, .cm-live-table td": {
            border: "var(--table-border-width, 1px) solid var(--table-border-color, var(--border-medium))",
            padding: "0.6rem 1rem",
            verticalAlign: "top",
          },
          ".cm-live-table th": {
            backgroundColor: "var(--table-header-background, var(--bg-tertiary))",
            color: "var(--table-header-color, var(--text-primary))",
            fontWeight: "600",
          },
          ".cm-live-table tr:nth-child(even) td": {
            backgroundColor: "var(--table-row-alt-background, var(--bg-secondary))",
          },
          ".cm-live-table-source-row": {
            backgroundColor: "color-mix(in_srgb,var(--bg-secondary)_30%,transparent)",
          },
          ".cm-live-table-source-separator": {
            color: "var(--editor-muted-token)",
            backgroundColor: "color-mix(in_srgb,var(--bg-secondary)_45%,transparent)",
          },
          ".cm-live-table-controls": {
            display: "flex",
            justifyContent: "flex-end",
            gap: "6px",
            padding: "4px 0 8px",
          },
          ".cm-live-table-control": {
            cursor: "pointer",
            border: "1px solid var(--border-subtle)",
            borderRadius: "4px",
            backgroundColor: "var(--bg-secondary)",
            color: "var(--text-secondary)",
            padding: "3px 7px",
            fontFamily: "var(--font-family)",
            fontSize: "11px",
            lineHeight: "1.2",
          },
          ".cm-live-table-control:hover": {
            backgroundColor: "var(--bg-hover)",
            color: "var(--text-primary)",
            borderColor: "var(--border-medium)",
          },
          ".cm-live-list-marker": {
            display: "inline-block",
            width: "1.5rem",
            minWidth: "1.5rem",
            marginLeft: "-1.5rem",
            textAlign: "center",
            color: "inherit",
            fontWeight: "400",
          },
          ".cm-live-task-checkbox": {
            WebkitAppearance: "none",
            appearance: "none",
            width: "1.15em",
            height: "1.15em",
            border: "1px solid var(--border-medium)",
            borderRadius: "var(--radius-sm)",
            backgroundColor: "var(--bg-tertiary)",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            position: "relative",
            margin: "0 0.4em 0 0",
            verticalAlign: "middle",
            cursor: "default",
            opacity: "1",
            pointerEvents: "auto",
            transition: "background-color 120ms ease-in-out, border-color 120ms ease-in-out",
          },
          ".cm-live-task-checkbox:checked": {
            backgroundColor: "var(--color-accent)",
            borderColor: "var(--color-accent)",
          },
          ".cm-live-task-checkbox::after": {
            content: "\"\"",
            position: "absolute",
            top: "45%",
            left: "50%",
            width: "0.32em",
            height: "0.62em",
            borderStyle: "solid",
            borderColor: "var(--text-on-accent)",
            borderWidth: "0 2.2px 2.2px 0",
            transform: "translate(-50%, -50%) rotate(45deg) scale(0)",
            transformOrigin: "center",
            transition: "transform 120ms ease-out",
          },
          ".cm-live-task-checkbox:checked::after": {
            transform: "translate(-50%, -50%) rotate(45deg) scale(1.1)",
          },
          ".cm-live-list-line": {
            position: "relative",
            marginBlock: "0.25rem",
          },
          ".cm-live-task-line": {
            position: "relative",
            marginBlock: "0.25rem",
          },
          ".cm-live-list-first": {
            marginTop: "0.5rem",
          },
          ".cm-live-list-last": {
            marginBottom: "0.5rem",
          },
          ".cm-live-indent-0": { paddingLeft: "1.5rem" },
          ".cm-live-indent-1": { paddingLeft: "3.0rem" },
          ".cm-live-indent-2": { paddingLeft: "4.5rem" },
          ".cm-live-indent-3": { paddingLeft: "6.0rem" },
          ".cm-live-indent-4": { paddingLeft: "7.5rem" },
          ".cm-live-indent-5": { paddingLeft: "9.0rem" },
          ".cm-live-indent-6": { paddingLeft: "10.5rem" },
          ".cm-live-blockquote-line": {
            borderLeft: "var(--blockquote-border-thickness, 3px) solid var(--blockquote-border-color, var(--interactive-accent))",
            backgroundColor: "var(--blockquote-background, var(--bg-secondary))",
            color: "var(--text-secondary)",
            paddingLeft: "1rem",
            paddingRight: "1rem",
            fontStyle: "italic",
          },
          ".cm-live-blockquote-first": {
            paddingTop: "0.5rem",
            marginTop: "1rem",
          },
          ".cm-live-blockquote-last": {
            paddingBottom: "0.5rem",
            marginBottom: "1rem",
          },
          ".cm-searchMatch": {
            backgroundColor: "var(--editor-search-match)",
            borderBottom: "1px solid var(--editor-search-match-border)",
          },
          ".cm-searchMatch-selected": {
            backgroundColor: "var(--editor-search-active)",
            border: "1px solid var(--editor-search-active-border)",
            borderRadius: "1px",
          },
          ".cm-inline-ai-removed": {
            backgroundColor: "color-mix(in srgb, var(--danger, #ef4444) 24%, transparent)",
            borderBottom: "1px solid color-mix(in srgb, var(--danger, #ef4444) 65%, transparent)",
            color: "var(--text-primary)",
            textDecoration: "line-through",
            textDecorationColor: "color-mix(in srgb, var(--danger, #ef4444) 75%, transparent)",
            borderRadius: "2px",
          },
          ".cm-inline-ai-insert": {
            display: "inline",
            padding: "0 2px",
            whiteSpace: "pre-wrap",
            overflowWrap: "anywhere",
            borderRadius: "2px",
            backgroundColor: "rgba(34, 197, 94, 0.24)",
            color: "#bbf7d0",
            fontFamily: "var(--font-family)",
            lineHeight: "1.3 !important",
          },
          ".cm-collab-cursor-wrapper": {
            position: "relative",
            display: "inline-block",
            width: "0",
            height: "0",
            verticalAlign: "text-top",
            pointerEvents: "none",
            userSelect: "none",
          },
          ".cm-collab-cursor": {
            position: "absolute",
            top: "0",
            left: "-1px",
            width: "0",
            height: "1.2em",
            pointerEvents: "none",
            zIndex: "10",
          },
          ".cm-collab-cursor-label": {
            position: "absolute",
            bottom: "100%",
            left: "-1px",
            transform: "translateY(-2px)",
            whiteSpace: "nowrap",
            fontSize: "10px",
            fontWeight: "600",
            lineHeight: "1",
            color: "#ffffff",
            padding: "2px 6px",
            borderRadius: "4px 4px 4px 0",
            pointerEvents: "none",
            zIndex: "11",
            boxShadow: "0 2px 6px rgba(0,0,0,0.3)",
          },
          ".cm-collab-selection": {
            borderRadius: "2px",
          },
        }),
        commentExtension(),
      ],
    });

    const view = new EditorView({
      state,
      parent: editorRef.current,
    });

    if (comments.length > 0) {
      view.dispatch({
        effects: setCommentsEffect.of(comments),
      });
    }
    const obsidianEditor = new ObsidianEditor(view);
    const handleEditorFocusIn = () => {
      const workspace = (window as any).__oo_app?.workspace;
      const mainLeaf = workspace?.getMainLeaf?.();
      if (mainLeaf && workspace?.activeLeaf !== mainLeaf) {
        workspace.setActiveLeaf(mainLeaf);
      }
    };
    view.dom.addEventListener('focusin', handleEditorFocusIn);
    const handleNativeContextMenu = (e: MouseEvent) => {
      handleContextMenuRef.current?.(e);
    };
    view.dom.addEventListener('contextmenu', handleNativeContextMenu);
    const record: CachedEditorView = {
      view,
      editor: obsidianEditor,
      settings,
      readOnly,
      dispose: () => {
        view.dom.removeEventListener('contextmenu', handleNativeContextMenu);
        view.dom.removeEventListener('focusin', handleEditorFocusIn);
        view.destroy();
      },
    };
    const deactivateView = activateView(record);

    // Broadcast initial cursor position so remote users see our cursor
    // immediately without waiting for a manual selection change.
    const cursorCb = onCursorChangeRef.current;
    if (cursorCb) {
      const sel = view.state.selection.main;
      cursorCb({ from: sel.from, to: sel.to });
    }

    return deactivateView;
  }, [activePath, needsEditorView, readOnly, syncObsidianEditorContext]);

  useEffect(() => {
    const applyPluginExtensions = () => {
      editorStateCacheRef.current.clear();
      for (const cached of editorViewCacheRef.current.values()) cached.dispose();
      editorViewCacheRef.current.clear();
      if (!viewRef.current) return;
      viewRef.current.dispatch({
        effects: pluginExtensionsCompartmentRef.current.reconfigure(
          getSafePluginEditorExtensions(),
        ),
      });
    };
    window.addEventListener('obsidian:editor-extensions-changed', applyPluginExtensions);
    return () => window.removeEventListener('obsidian:editor-extensions-changed', applyPluginExtensions);
  }, []);

  useEffect(() => {
    for (const cached of editorViewCacheRef.current.values()) cached.dispose();
    editorViewCacheRef.current.clear();
  }, [settings, readOnly]);

  useEffect(() => {
    const openPaths = new Set(tabs.map((tab) => tab.path));
    for (const [path, cached] of editorViewCacheRef.current) {
      if (openPaths.has(path)) continue;
      cached.dispose();
      editorViewCacheRef.current.delete(path);
      editorStateCacheRef.current.delete(path);
    }
    // A view may already have been evicted while its undo state survived.
    // Closing that tab must release the state independently of the view cache.
    for (const path of editorStateCacheRef.current.keys()) {
      if (!openPaths.has(path)) editorStateCacheRef.current.delete(path);
    }
  }, [tabs]);

  useEffect(() => {
    if (isSpecialTab) return;

    const applyVimSetting = (enabled: boolean) => {
      if (!viewRef.current) return;
      toggleVimMode(viewRef.current, enabled);
    };

    applyVimSetting(readVimModeSetting());

    const handleVimSettingChange = (event: Event) => {
      const customEvent = event as CustomEvent<{ enabled?: boolean }>;
      editorStateCacheRef.current.clear();
      for (const cached of editorViewCacheRef.current.values()) cached.dispose();
      editorViewCacheRef.current.clear();
      applyVimSetting(!!customEvent.detail?.enabled);
    };

    window.addEventListener(
      "oo:vim-setting-change",
      handleVimSettingChange as EventListener,
    );

    return () => {
      window.removeEventListener(
        "oo:vim-setting-change",
        handleVimSettingChange as EventListener,
      );
    };
  }, [isSpecialTab, readVimModeSetting]);

  useEffect(() => {
    if (isSpecialTab) return;

    const applySpellcheckSetting = (enabled: boolean) => {
      if (!viewRef.current) return;
      viewRef.current.dispatch({
        effects: spellcheckCompartmentRef.current.reconfigure(
          EditorView.contentAttributes.of({ spellcheck: enabled ? "true" : "false" })
        ),
      });
    };

    applySpellcheckSetting(readSpellcheckSetting());

    const handleSpellcheckSettingChange = (event: Event) => {
      const customEvent = event as CustomEvent<{ enabled?: boolean }>;
      editorStateCacheRef.current.clear();
      for (const cached of editorViewCacheRef.current.values()) cached.dispose();
      editorViewCacheRef.current.clear();
      applySpellcheckSetting(!!customEvent.detail?.enabled);
    };

    window.addEventListener(
      "oo:spellcheck-setting-change",
      handleSpellcheckSettingChange as EventListener,
    );

    return () => {
      window.removeEventListener(
        "oo:spellcheck-setting-change",
        handleSpellcheckSettingChange as EventListener,
      );
    };
  }, [isSpecialTab, readSpellcheckSetting]);

  useEffect(() => {
    if (isSpecialTab || !viewRef.current) return;

    viewRef.current.dispatch({
      effects: editorSettingsCompartmentRef.current.reconfigure(
        getEditorSettingsExtensions(settings),
      ),
    });
  }, [
    isSpecialTab,
    settings?.showLineNumbers,
    settings?.focusTimer?.layout,
    settings?.wordWrap,
    settings?.tabSize,
    settings?.rightToLeft,
    settings?.indentationGuides,
  ]);

  useEffect(() => {
    if (isSpecialTab || !viewRef.current) return;

    const attachProperties = concealYaml && !viewRef.current.state.field(propertyWidget, false);
    viewRef.current.dispatch({
      effects: [
        editorKeymapCompartmentRef.current.reconfigure(
          getEditorKeymapExtensions(settings),
        ),
        editorBehaviorCompartmentRef.current.reconfigure(
          getEditorBehaviorExtensions(settings, concealYaml),
        ),
      ],
    });
    if (attachProperties) setEditorMountTick(tick => tick + 1);
  }, [
    isSpecialTab,
    settings?.indentUsingTabs,
    settings?.autoPairBrackets,
    settings?.autoPairMarkdown,
    settings?.foldHeading,
    settings?.defaultEditingMode,
    concealYaml,
  ]);

  suggestionOptionsRef.current = {
    endSuggestions: endOfNoteSuggestions,
    nextStepSuggestions: renderedNextStepSuggestions,
    showEndSuggestions: renderedShowEndSuggestions,
    isActivelyTyping,
    isClosing: isClosingSuggestions,
    onEndAccept: handleEndOfNoteAccept,
    getStableEnd: () => stableEndRef.current,
    setStableEnd: (val) => { stableEndRef.current = val; },
    getPreviousContextVector: () => previousContextVectorRef.current,
    setPreviousContextVector: (val) => { previousContextVectorRef.current = val; },
    getIntentShiftUntil: () => intentShiftUntilRef.current,
    setIntentShiftUntil: (val) => { intentShiftUntilRef.current = val; },
  };

  useEffect(() => {
    if (isSpecialTab || !viewRef.current) return;
    const active = renderedShowEndSuggestions && !isActivelyTyping;
    if (!active && !hadRenderedEndSuggestionsRef.current) return;
    hadRenderedEndSuggestionsRef.current = active;

    viewRef.current.dispatch({
      effects: setSuggestionsRefreshEffect.of(null),
    });
  }, [
    endOfNoteSuggestions,
    renderedNextStepSuggestions,
    renderedShowEndSuggestions,
    isClosingSuggestions,
    handleEndOfNoteAccept,
    isActivelyTyping,
    isSpecialTab,
  ]);

  // Update content when it changes externally (tab switch or remote broadcast).
  // CRITICAL: We must NOT replace the CM doc if the change originated from a
  // local user edit.  The debounced `content` prop always lags behind the
  // real CM document by up to 250ms. Without this guard the effect would
  // overwrite the document with stale content, erasing characters the user
  // typed since the last debounce flush (the "auto-backspace" bug).
  useEffect(() => {
    if (isSpecialTab) return;
    if (!viewRef.current) return;
    if (viewRef.current.dom.dataset.notePath !== activePath) return;

    // When Yjs CRDT collaboration is active, ytext is the authoritative source of truth.
    // Do not dispatch full-document replacements on content prop updates.
    if (yCollabExtensionRef.current) {
      return;
    }

    // If the user edited locally recently, the content prop may be stale.
    // Skip the full-doc replace to avoid clobbering ongoing typing or jumping scroll.
    const msSinceLocalEdit = Date.now() - lastLocalEditTsRef.current;
    if (msSinceLocalEdit < 2000) return;

    const view = viewRef.current;
    if (!matchesContent(view.state)) {
      const prevScroll = view.scrollDOM?.scrollTop ?? 0;
      view.dispatch(replaceSource(view.state, content || ""));
      restoreEditorScroll(view, prevScroll);
    }
  }, [content, isSpecialTab, activePath]);

  useEffect(() => {
    if (isSpecialTab || !activePath || pendingViewStateRestorePathRef.current !== activePath) return;
    const view = viewRef.current;
    if (!view) return;
    if (content.length === 0 && view.state.doc.length === 0) return;

    const cachedState = getViewStateRef.current?.(activePath);
    const cursor = Math.min(cachedState?.cursor ?? 0, view.state.doc.length);
    view.dispatch({
      selection: { anchor: cursor },
    });

    const rafId = restoreEditorScroll(view, cachedState?.scroll);
    pendingViewStateRestorePathRef.current = null;

    return () => { if (rafId !== undefined) window.cancelAnimationFrame(rafId); };
  }, [activePath, content, isSpecialTab]);

  // Push remote cursor presence data into CodeMirror state
  useEffect(() => {
    if (!viewRef.current) return;
    const localUserId = authManager.getUserId();
    const visibleRemoteCursors = (remoteCursors || []).filter((cursor) => {
      if (activePath && cursor.file_path !== activePath) return false;
      if (cursor.client_id && localClientId && cursor.client_id === localClientId) return false;
      if (!cursor.client_id && localUserId && cursor.user_id === localUserId) return false;
      return true;
    });
    viewRef.current.dispatch({
      effects: setCursorsEffect.of(visibleRemoteCursors),
    });
  }, [activePath, localClientId, remoteCursors]);

  // Handle custom search / format events from Ribbon, toolbar, or App
  useEffect(() => {
    if (isSpecialTab) return;
    const handleOpenSearch = (event: Event) => {
      if (focusedLeaf !== false) setSearchRequest({ replace: !!(event as CustomEvent).detail?.replace });
    };

    const wrapSelection = (before: string, after: string = before, placeholder = "text") => {
      const view = viewRef.current;
      if (!view) return;
      const { from, to } = view.state.selection.main;
      const selected = view.state.sliceDoc(from, to);
      const insert = selected
        ? `${before}${selected}${after}`
        : `${before}${placeholder}${after}`;
      const cursorFrom = from + before.length;
      const cursorTo = selected
        ? from + before.length + selected.length
        : from + before.length + placeholder.length;
      view.dispatch({
        changes: { from, to, insert },
        selection: { anchor: cursorFrom, head: cursorTo },
      });
      view.focus();
    };

    const prefixLine = (prefix: string | null) => {
      const view = viewRef.current;
      if (!view) return;
      const { from } = view.state.selection.main;
      const line = view.state.doc.lineAt(from);

      const isHeadingCmd = prefix === null || prefix.startsWith("#");

      if (isHeadingCmd) {
        const headingMatch = line.text.match(/^(#{1,6}\s+)/);
        let cleanText = line.text;
        let offset = 0;
        if (headingMatch) {
          cleanText = line.text.substring(headingMatch[1].length);
          if (prefix === null) cleanText = cleanText.replace(headingAlignment, "");
          offset = -headingMatch[1].length;
        }

        const newText = prefix ? `${prefix}${cleanText}` : cleanText;
        const newOffset = prefix ? prefix.length : 0;

        view.dispatch({
          changes: { from: line.from, to: line.to, insert: newText },
          selection: { anchor: Math.max(line.from, from + offset + newOffset) },
        });
      } else if (prefix) {
        const already = line.text.startsWith(prefix);
        if (already) {
          view.dispatch({
            changes: { from: line.from, to: line.from + prefix.length, insert: "" },
          });
        } else {
          view.dispatch({
            changes: { from: line.from, insert: prefix },
            selection: { anchor: from + prefix.length },
          });
        }
      }
      view.focus();
    };

    const handleFormat = (e: Event) => {
      if (!isFocusedRef.current) return;
      if (readOnlyRef.current) return;
      const command = (e as CustomEvent<{ command: string }>).detail?.command;
      if (!command || command === "more") return;
      const view = viewRef.current;
      if (command === "copy-heading-link") {
        if (!view || !activePathRef.current) return;
        const line = view.state.doc.lineAt(selectionRangeRef.current?.from ?? view.state.selection.main.from);
        const name = headingLabel(line.text);
        if (!atxLevel(view.state, line.from) || !name || /[#|\[\]\r\n]/.test(name + activePathRef.current)) {
          document.dispatchEvent(new CustomEvent("editor:heading-copy", { detail: false }));
          return;
        }
        const link = "[[" + activePathRef.current.replace(/\.md$/i, "") + "#" + name + "]]";
        const report = (ok: boolean) => document.dispatchEvent(new CustomEvent("editor:heading-copy", { detail: ok }));
        void getAPI().writeClipboardText(link).then(() => report(true), () => report(false));
        return;
      }
      if (viewModeRef.current === "preview") {
        const selection = selectionRangeRef.current;
        const cursor = viewRef.current?.state.selection.main;
        pendingFormatRef.current = { command, from: selection?.from ?? cursor?.from ?? 0, to: selection?.to ?? cursor?.to ?? 0 };
        onViewModeChangeRef.current("editor");
        return;
      }
      if (view && formatSelectionBlock(view, command)) return;
      switch (command) {
        case "bold":
          wrapSelection("**", "**", "bold text");
          break;
        case "italic":
          wrapSelection("*", "*", "italic text");
          break;
        case "underline":
          wrapSelection("<u>", "</u>", "underlined");
          break;
        case "strikethrough":
          wrapSelection("~~", "~~", "struck");
          break;
        case "highlight":
          wrapSelection("==", "==", "highlight");
          break;
        case "code-block":
          wrapSelection("\n```\n", "\n```\n", "code");
          break;
        case "callout":
          wrapSelection("> [!note] ", "\n> ", "Note");
          break;
        case "task-list":
          prefixLine("- [ ] ");
          break;
        case "equation":
          wrapSelection("$$\n", "\n$$", "E = mc^2");
          break;
        case "diagram":
          wrapSelection("```mermaid\nflowchart LR\n  ", "\n```", "A --> B");
          break;
        case "math":
          wrapSelection("$", "$", "expression");
          break;
        case "code":
          wrapSelection("`", "`", "code");
          break;
        case "link":
          wrapSelection("[", "](url)", "link text");
          break;
        case "image": {
          const view = viewRef.current;
          if (!view) break;

          (async () => {
            try {
              const result = await getAPI().showOpenDialog({
                title: "Choose Images",
                buttonLabel: "Insert",
                properties: ["openFile", "multiSelections"],
                filters: [
                  { name: "Images", extensions: ["png", "jpg", "jpeg", "gif", "webp", "svg"] }
                ]
              });

              if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
                return;
              }

              let insertionText = "";
              for (const filePath of result.filePaths) {
                const fileName = filePath.split(/[/\\]/).pop() || "image.png";
                
                // Read binary data from the file path
                const binaryData = await getAPI().readBinary(filePath);
                
                // Convert Uint8Array to base64 (fast, native, memory-efficient FileReader)
                const base64Data = await new Promise<string>((resolve, reject) => {
                  const blob = new Blob([binaryData as any]);
                  const reader = new FileReader();
                  reader.onloadend = () => {
                    const res = reader.result as string;
                    const base64 = res.split(",")[1];
                    resolve(base64);
                  };
                  reader.onerror = reject;
                  reader.readAsDataURL(blob);
                });
                
                // Save image with content-hash deduplication
                const saveResult = await getAPI().saveImageDedup(fileName, base64Data);
                
                // Extract filename without extension for alt text
                const extIdx = fileName.lastIndexOf(".");
                const altText = extIdx !== -1 ? fileName.substring(0, extIdx) : fileName;
                
                insertionText += `![${altText}](${saveResult.relativePath})\n`;
              }

              const { from, to } = view.state.selection.main;
              view.dispatch({
                changes: { from, to, insert: insertionText },
                selection: { anchor: from + insertionText.length }
              });
              view.focus();
            } catch (err) {
              console.error("Failed to select/import images:", err);
            }
          })();
          break;
        }
        case "heading-1":
          prefixLine("# ");
          break;
        case "heading-2":
          prefixLine("## ");
          break;
        case "heading-3":
          prefixLine("### ");
          break;
        case "heading-5":
          prefixLine("##### ");
          break;
        case "heading-6":
          prefixLine("###### ");
          break;
        case "heading-4":
          prefixLine("#### ");
          break;
        case "heading-normal":
          prefixLine(null);
          break;
        case "bullet-list":
          prefixLine("- ");
          break;
        case "numbered-list":
          prefixLine("1. ");
          break;
        case "blockquote":
          prefixLine("> ");
          break;
        case "font-size-small":
          wrapSelection('<span style="font-size: 0.85em;">', "</span>", "small text");
          break;
        case "font-size-normal":
          wrapSelection('<span style="font-size: 1.0em;">', "</span>", "normal text");
          break;
        case "font-size-medium":
          wrapSelection('<span style="font-size: 1.2em;">', "</span>", "medium text");
          break;
        case "font-size-large":
          wrapSelection('<span style="font-size: 1.5em;">', "</span>", "large text");
          break;
        case "font-size-xl":
          wrapSelection('<span style="font-size: 2.0em;">', "</span>", "extra large text");
          break;
        case "text-color":
          wrapSelection('<span style="color: #ef4444;">', "</span>", "colored text");
          break;
        case "align-left":
          wrapSelection('<div align="left">', "</div>", "left aligned text");
          break;
        case "align-center":
          wrapSelection('<div align="center">', "</div>", "centered text");
          break;
        case "align-right":
          wrapSelection('<div align="right">', "</div>", "right aligned text");
          break;
        case "align-justify":
          wrapSelection('<div align="justify">', "</div>", "justified text");
          break;
        case "clear-format": {
          const view = viewRef.current;
          if (!view) break;
          const { from, to } = view.state.selection.main;
          const selected = view.state.sliceDoc(from, to);
          if (selected) {
            const cleared = selected
              .replace(/\*\*([^*]+)\*\*/g, "$1")
              .replace(/\*([^*]+)\*/g, "$1")
              .replace(/~~([^~]+)~~/g, "$1")
              .replace(/==([^=]+)==/g, "$1")
              .replace(/<u>([^<]+)<\/u>/g, "$1")
              .replace(/`([^`]+)`/g, "$1")
              .replace(/<span[^>]*>([^<]+)<\/span>/g, "$1")
              .replace(/<div[^>]*>([^<]+)<\/div>/g, "$1")
              .replace(/<p[^>]*>([^<]+)<\/p>/g, "$1");
            view.dispatch({
              changes: { from, to, insert: cleared },
              selection: { anchor: from, head: from + cleared.length },
            });
          }
          view.focus();
          break;
        }
        case "table": {
          const view = viewRef.current;
          if (!view) break;
          const { from, to } = view.state.selection.main;
          const table =
            "\n| Column 1 | Column 2 | Column 3 |\n| --- | --- | --- |\n|  |  |  |\n";
          view.dispatch({
            changes: { from, to, insert: table },
            selection: { anchor: from + table.length },
          });
          view.focus();
          break;
        }
        default:
          break;
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (focusedLeaf === false || e.defaultPrevented || e.altKey || e.shiftKey || e.isComposing) return;
      const key = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && (key === "f" || key === "h")) {
        e.preventDefault();
        setSearchRequest({ replace: key === "h" });
      }
    };

    document.addEventListener(
      "editor:open-search",
      handleOpenSearch as EventListener,
    );
    document.addEventListener("editor:format", handleFormat as EventListener);
    document.addEventListener("keydown", handleKeyDown);

    const handleGotoLine = (e: any) => {
      if (!isFocusedRef.current) return;
      const line = e.detail;
      if (viewModeRef.current === "preview" && previewRef.current && typeof line === "number") {
        const sourceHeadings = extractMarkdownHeadings(contentRef.current).map(heading => heading.line);
        const targetIndex = sourceHeadings.indexOf(line);
        const target = previewRef.current.querySelectorAll(".markdown-preview h1, .markdown-preview h2, .markdown-preview h3, .markdown-preview h4, .markdown-preview h5, .markdown-preview h6")[targetIndex];
        target?.scrollIntoView({ behavior: "smooth", block: "start" });
        return;
      }
      const view = viewRef.current;
      if (view && typeof line === "number") {
        try {
          const safeLine = Math.max(1, Math.min(line, view.state.doc.lines));
          const linePos = view.state.doc.line(safeLine);
          view.dispatch({
            selection: { anchor: linePos.from, head: linePos.from },
            scrollIntoView: true,
          });
          view.focus();
        } catch (err) {
          console.error("Error scrolling to line:", err);
        }
      }
    };

    document.addEventListener(
      "editor:goto-line",
      handleGotoLine as EventListener,
    );

    return () => {
      document.removeEventListener(
        "editor:open-search",
        handleOpenSearch as EventListener,
      );
      document.removeEventListener("editor:format", handleFormat as EventListener);
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener(
        "editor:goto-line",
        handleGotoLine as EventListener,
      );
    };
  }, [isSpecialTab, focusedLeaf]);

  useEffect(() => {
    if (!activeTabId || !activePath || !isFocused || isSpecialTab || !content) return;
    const reveal = () => {
      const view = viewRef.current;
      if (viewMode === "preview" ? !previewEl : !view || view.dom.dataset.notePath !== activePath) return;
      const target = takeSearchPassage(activeTabId, activePath);
      if (!target) return;
      // Resolve against the actual open document, including newer local edits.
      if (viewMode === "preview" && previewEl) {
        const match = searchPassage(content, target);
        if (!match) return;
        const phrase = match.phrase.toLowerCase();
        // Wait for MarkdownPreview to replace the previous note's contents
        // and for ReadingGuide to restore its saved position.
        requestAnimationFrame(() => {
          if (!previewEl.isConnected || !isFocusedRef.current || activePathRef.current !== activePath) return;
          const blocks = previewEl.querySelectorAll<HTMLElement>(".markdown-preview :is(p,li,h1,h2,h3,h4,h5,h6,th,td,pre)");
          const block = Array.from(blocks).find(node => node.textContent?.toLowerCase().includes(phrase));
          block?.scrollIntoView?.({ block: "center" });
        });
      } else if (view) {
        const match = searchPassage(view.state.doc.toString(), target);
        if (!match) return;
        const anchor = view.state.doc.line(match.line).from;
        view.dispatch({ selection: { anchor }, effects: EditorView.scrollIntoView(anchor, { y: "center" }) });
        view.focus();
      }
    };
    reveal();
    document.addEventListener(SEARCH_PASSAGE_EVENT, reveal);
    return () => document.removeEventListener(SEARCH_PASSAGE_EVENT, reveal);
  }, [activeTabId, activePath, isFocused, content, isSpecialTab, viewMode, previewEl, editorMountTick]);

  useEffect(() => {
    if (!activeTabId || !isFocused || !content || isSpecialTab) return;
    if (viewMode === "preview" ? !previewEl : !viewRef.current) return;
    const reveal = () => {
      const target = takeAdjacentHeading(activeTabId);
      if (!target) return;
      const heading = extractMarkdownHeadings(content).filter(h => h.text.toLowerCase() === target.text)[target.occurrence];
      if (!heading) return;
      const view = viewRef.current;
      if (viewMode === "preview") {
        document.dispatchEvent(new CustomEvent("editor:goto-line", { detail: heading.line }));
      } else if (view && heading.line <= view.state.doc.lines) {
        const anchor = view.state.doc.line(heading.line).from;
        view.dispatch({ selection: { anchor }, effects: EditorView.scrollIntoView(anchor, { y: "center" }) });
      }
    };
    reveal();
    document.addEventListener("studio:reveal-heading", reveal);
    return () => document.removeEventListener("studio:reveal-heading", reveal);
  }, [activeTabId, isFocused, content, isSpecialTab, viewMode, previewEl, editorMountTick]);

  useEffect(() => {
    if (isSpecialTab || !activeTabId) return;

    const handleHighlightText = (e: Event) => {
      const customEvent = e as CustomEvent<{ path: string; text: string }>;
      const { path, text } = customEvent.detail;
      const activeTab = tabs.find((t) => t.id === activeTabId);
      if (activeTab && activeTab.path === path && viewRef.current && text) {
        const docString = viewRef.current.state.doc.toString();
        const index = docString.indexOf(text);
        if (index !== -1) {
          viewRef.current.dispatch({
            selection: { anchor: index, head: index + text.length },
            scrollIntoView: true,
          });
          viewRef.current.focus();
        } else {
          const indexLower = docString.toLowerCase().indexOf(text.toLowerCase());
          if (indexLower !== -1) {
            viewRef.current.dispatch({
              selection: { anchor: indexLower, head: indexLower + text.length },
              scrollIntoView: true,
            });
            viewRef.current.focus();
          }
        }
      }
    };

    document.addEventListener("editor:highlight-text", handleHighlightText as EventListener);
    return () => {
      document.removeEventListener("editor:highlight-text", handleHighlightText as EventListener);
    };
  }, [activeTabId, tabs, isSpecialTab]);

  const handleContextMenu = useCallback((e: React.MouseEvent | MouseEvent) => {
    const mouseEvt = ('nativeEvent' in e ? (e as React.MouseEvent).nativeEvent : e) as MouseEvent;
    if ((mouseEvt as any)?.__oo_context_handled || (e as any)?.__oo_context_handled) return;
    (mouseEvt as any).__oo_context_handled = true;
    (e as any).__oo_context_handled = true;
    e.preventDefault();

    const cmView = viewRef.current;
    const clientX = typeof mouseEvt?.clientX === 'number' && !isNaN(mouseEvt.clientX) ? mouseEvt.clientX : 100;
    const clientY = typeof mouseEvt?.clientY === 'number' && !isNaN(mouseEvt.clientY) ? mouseEvt.clientY : 100;

    // If there is no selection or right-clicked outside existing selection, select word or position
    const targetEl = mouseEvt.target as HTMLElement | null;
    const contextSurface: "editor" | "preview" = previewRef.current?.contains(targetEl)
      ? "preview"
      : "editor";
    const tableEl = targetEl?.closest?.(".cm-live-table-wrapper, table, .cm-live-table");

    if (cmView && contextSurface === "editor") {
      if (tableEl) {
        // Inside a table widget: preserve or establish DOM selection without resetting CodeMirror
        const sel = window.getSelection();
        if (sel && !sel.isCollapsed && sel.toString().trim() && tableEl.contains(sel.anchorNode)) {
          const range = sel.getRangeAt(0);
          setSelectionRange({
            generation: selectionOwners.current.get(range) ?? generationRef.current,
            rect: range.getBoundingClientRect(),
            text: sel.toString(),
            from: 0,
            to: 0,
          });
        } else {
          // Attempt to select word under right-click in the table cell
          let range: Range | null = null;
          if (document.caretRangeFromPoint) {
            range = document.caretRangeFromPoint(clientX, clientY);
          } else if ((document as any).caretPositionFromPoint) {
            const pos = (document as any).caretPositionFromPoint(clientX, clientY);
            if (pos && pos.offsetNode) {
              range = document.createRange();
              range.setStart(pos.offsetNode, pos.offset);
              range.setEnd(pos.offsetNode, pos.offset);
            }
          }
          if (range && range.startContainer.nodeType === Node.TEXT_NODE) {
            const text = range.startContainer.textContent || "";
            let start = range.startOffset;
            let end = range.startOffset;
            while (start > 0 && /\w/.test(text[start - 1])) start--;
            while (end < text.length && /\w/.test(text[end])) end++;
            if (start < end) {
              const wordRange = document.createRange();
              wordRange.setStart(range.startContainer, start);
              wordRange.setEnd(range.startContainer, end);
              const domSel = window.getSelection();
              if (domSel) {
                domSel.removeAllRanges();
                domSel.addRange(wordRange);
                setSelectionRange({
                  generation: generationRef.current,
                  rect: wordRange.getBoundingClientRect(),
                  text: text.slice(start, end),
                  from: 0,
                  to: 0,
                });
              }
            } else {
              const cell = targetEl?.closest("td, th") as HTMLTableCellElement | null;
              if (cell) {
                setSelectionRange({
                  generation: generationRef.current,
                  rect: cell.getBoundingClientRect(),
                  text: cell.textContent?.trim() || "",
                  from: 0,
                  to: 0,
                });
              }
            }
          } else {
            const cell = targetEl?.closest("td, th") as HTMLTableCellElement | null;
            if (cell) {
              setSelectionRange({
                generation: generationRef.current,
                rect: cell.getBoundingClientRect(),
                text: cell.textContent?.trim() || "",
                from: 0,
                to: 0,
              });
            }
          }
        }
      } else {
        const state = cmView.state;
        const main = state.selection.main;
        const clickPos = cmView.posAtCoords({ x: clientX, y: clientY });
        const isInsideSelection = !main.empty && clickPos !== null && clickPos >= main.from && clickPos <= main.to;
        if (!isInsideSelection && clickPos !== null) {
          const word = state.wordAt(clickPos);
          if (word && word.from < word.to && state.sliceDoc(word.from, word.to).trim()) {
            cmView.dispatch({
              selection: { anchor: word.from, head: word.to }
            });
          } else {
            cmView.dispatch({
              selection: { anchor: clickPos, head: clickPos }
            });
          }
        }
      }
    }

    const getSettings = () => {
      try {
        const saved = localStorage.getItem("openonyx-settings");
        if (saved) return JSON.parse(saved);
      } catch (err) { }
      return null;
    };

    const toggleInlineFormat = (prefix: string, suffix: string = prefix) => {
      const view = viewRef.current;
      if (!view) return;
      const state = view.state;
      const main = state.selection.main;
      const selectedText = state.sliceDoc(main.from, main.to);
      const isWrapped = selectedText.startsWith(prefix) && selectedText.endsWith(suffix);

      let newText = '';
      let newAnchor = main.from;
      let newHead = main.to;

      if (isWrapped) {
        newText = selectedText.slice(prefix.length, selectedText.length - suffix.length);
        newAnchor = main.from;
        newHead = main.to - prefix.length - suffix.length;
      } else {
        newText = prefix + selectedText + suffix;
        newAnchor = main.from + prefix.length;
        newHead = main.to + prefix.length;
      }

      view.dispatch({
        changes: { from: main.from, to: main.to, insert: newText },
        selection: { anchor: isWrapped ? main.from : newAnchor, head: isWrapped ? newHead : newHead }
      });
      view.focus();
    };

    const toggleBlockFormat = (blockPrefix: string) => {
      const view = viewRef.current;
      if (!view) return;
      const state = view.state;
      const main = state.selection.main;
      const line = state.doc.lineAt(main.from);
      const lineText = line.text;
      const hasPrefix = lineText.startsWith(blockPrefix);

      let newText = '';
      if (hasPrefix) {
        newText = lineText.slice(blockPrefix.length);
      } else {
        newText = blockPrefix + lineText;
      }

      view.dispatch({
        changes: { from: line.from, to: line.to, insert: newText },
        selection: { anchor: Math.max(line.from, main.from + (hasPrefix ? -blockPrefix.length : blockPrefix.length)) }
      });
      view.focus();
    };

    const insertContent = (content: string, cursorOffset: number = 0) => {
      const view = viewRef.current;
      if (!view) return;
      const main = view.state.selection.main;

      view.dispatch({
        changes: { from: main.from, to: main.to, insert: content },
        selection: { anchor: main.from + cursorOffset }
      });
      view.focus();
    };

    const addLink = async () => {
      const view = viewRef.current;
      if (!view) return;
      const settings = getSettings();
      const useWikiLinks = settings ? settings.useWikiLinks !== false : true;
      const main = view.state.selection.main;
      const selectedText = view.state.sliceDoc(main.from, main.to);

      let clipboardText = '';
      try {
        clipboardText = await navigator.clipboard.readText();
      } catch (err) { }

      const isUrl = /^(https?:\/\/|www\.)\S+$/i.test(clipboardText.trim());

      let insertText = '';
      let newAnchor = main.from;
      if (isUrl) {
        insertText = `[${selectedText}](${clipboardText.trim()})`;
        newAnchor = main.from + insertText.length;
      } else if (useWikiLinks) {
        insertText = `[[${selectedText}]]`;
        newAnchor = main.from + insertText.length;
      } else {
        insertText = `[${selectedText}]()`;
        newAnchor = main.from + selectedText.length + 3;
      }

      view.dispatch({
        changes: { from: main.from, to: main.to, insert: insertText },
        selection: { anchor: newAnchor }
      });
      view.focus();
    };

    const addExternalLink = async () => {
      const view = viewRef.current;
      if (!view) return;
      const main = view.state.selection.main;
      const selectedText = view.state.sliceDoc(main.from, main.to);

      let clipboardText = '';
      try {
        clipboardText = await navigator.clipboard.readText();
      } catch (err) { }

      const isUrl = /^(https?:\/\/|www\.)\S+$/i.test(clipboardText.trim());

      let insertText = '';
      let newAnchor = main.from;
      if (isUrl) {
        insertText = `[${selectedText}](${clipboardText.trim()})`;
        newAnchor = main.from + insertText.length;
      } else {
        insertText = `[${selectedText}]()`;
        newAnchor = main.from + selectedText.length + 3;
      }

      view.dispatch({
        changes: { from: main.from, to: main.to, insert: insertText },
        selection: { anchor: newAnchor }
      });
      view.focus();
    };

    const searchSelection = () => {
      if (!selection) return;
      const event = new CustomEvent('oo:global-search', {
        detail: {
          query: selection,
          mode: 'search'
        }
      });
      window.dispatchEvent(event);
    };

    const extractSelection = () => {
      const view = viewRef.current;
      if (!view || !selection) return;

      const event = new CustomEvent('oo:show-prompt', {
        detail: {
          title: 'Extract Selection to Note',
          message: 'Enter a name for the new note:',
          defaultValue: '',
          onConfirm: async (fileName: string) => {
            if (!fileName || !fileName.trim()) return;
            const cleanName = fileName.trim();
            const notePath = cleanName.endsWith('.md') ? cleanName : `${cleanName}.md`;

            try {
              await getAPI().createFile(notePath, selection);

              window.dispatchEvent(new CustomEvent('oo:refresh-file-tree'));

              const main = view.state.selection.main;
              const linkText = `[[${cleanName}]]`;
              view.dispatch({
                changes: { from: main.from, to: main.to, insert: linkText },
                selection: { anchor: main.from + linkText.length }
              });
              view.focus();
            } catch (err) {
              console.error('Failed to extract selection:', err);
            }
          }
        }
      });
      window.dispatchEvent(event);
    };

    const menu = new Menu();

    // Prominently add "Add Comment" at the top of the context menu
    menu.addItem((item: any) =>
      item
        .setTitle('Add Comment')
        .setIcon('message-square')
        .onClick(() => {
          handleStartAddComment(contextSurface);
        })
    );
    menu.addSeparator();

    const findLinkOrEmbedAtCursor = (lineText: string, posInLine: number) => {
      const mdLinkRegex = /\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)/g;
      let match;
      while ((match = mdLinkRegex.exec(lineText)) !== null) {
        const start = match.index;
        const end = mdLinkRegex.lastIndex;
        if (posInLine >= start && posInLine <= end) {
          return {
            type: 'md-link',
            text: match[0],
            label: match[1],
            url: match[2],
            start,
            end
          };
        }
      }

      const iframeRegex = /<iframe[^>]+src=(["'])(.*?)\1[^>]*>.*?<\/iframe>/gi;
      iframeRegex.lastIndex = 0;
      while ((match = iframeRegex.exec(lineText)) !== null) {
        const start = match.index;
        const end = iframeRegex.lastIndex;
        if (posInLine >= start && posInLine <= end) {
          return {
            type: 'iframe',
            text: match[0],
            url: match[2],
            start,
            end
          };
        }
      }

      const urlRegex = /https?:\/\/[^\s\)\>]+/g;
      while ((match = urlRegex.exec(lineText)) !== null) {
        const start = match.index;
        const end = urlRegex.lastIndex;
        if (posInLine >= start && posInLine <= end) {
          return {
            type: 'raw-url',
            text: match[0],
            url: match[0],
            start,
            end
          };
        }
      }

      return null;
    };

    let detected = null;
    let targetFrom = 0;
    let targetTo = 0;

    if (cmView) {
      const state = cmView.state;
      const main = state.selection.main;
      const line = state.doc.lineAt(main.from);
      const lineText = line.text;
      const posInLine = main.from - line.from;

      if (!main.empty) {
        const selectionText = state.sliceDoc(main.from, main.to).trim();
        const mdLinkMatch = selectionText.match(/^\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)$/i);
        if (mdLinkMatch) {
          detected = {
            type: 'md-link',
            text: selectionText,
            label: mdLinkMatch[1],
            url: mdLinkMatch[2]
          };
          targetFrom = main.from;
          targetTo = main.to;
        } else {
          const iframeMatch = selectionText.match(/^<iframe[^>]+src=(["'])(.*?)\1[^>]*>.*?<\/iframe>$/i);
          if (iframeMatch) {
            detected = {
              type: 'iframe',
              text: selectionText,
              url: iframeMatch[2]
            };
            targetFrom = main.from;
            targetTo = main.to;
          } else {
            const urlMatch = selectionText.match(/^https?:\/\/[^\s\)\>]+$/i);
            if (urlMatch) {
              detected = {
                type: 'raw-url',
                text: selectionText,
                url: selectionText
              };
              targetFrom = main.from;
              targetTo = main.to;
            }
          }
        }
      } else {
        const cursorDetect = findLinkOrEmbedAtCursor(lineText, posInLine);
        if (cursorDetect) {
          detected = cursorDetect;
          targetFrom = line.from + cursorDetect.start;
          targetTo = line.from + cursorDetect.end;
        }
      }
    }

    if (detected && cmView) {
      if (detected.type === 'md-link') {
        menu.addItem((item: any) =>
          item
            .setTitle('Convert link to iframe embed')
            .setIcon('video')
            .onClick(() => {
              const replacement = `<iframe src="${detected.url}"></iframe>`;
              cmView.dispatch({
                changes: { from: targetFrom, to: targetTo, insert: replacement },
                selection: { anchor: targetFrom + replacement.length }
              });
              cmView.focus();
            })
        );
        menu.addSeparator();
      } else if (detected.type === 'iframe') {
        menu.addItem((item: any) =>
          item
            .setTitle('Convert embed to text link')
            .setIcon('link')
            .onClick(() => {
              const domain = getDisplayDomain(detected.url);
              const replacement = `[${domain}](${detected.url})`;
              cmView.dispatch({
                changes: { from: targetFrom, to: targetTo, insert: replacement },
                selection: { anchor: targetFrom + replacement.length }
              });
              cmView.focus();
            })
        );
        menu.addSeparator();
      } else if (detected.type === 'raw-url') {
        menu.addItem((item: any) =>
          item
            .setTitle('Convert URL to iframe embed')
            .setIcon('video')
            .onClick(() => {
              const replacement = `<iframe src="${detected.url}"></iframe>`;
              cmView.dispatch({
                changes: { from: targetFrom, to: targetTo, insert: replacement },
                selection: { anchor: targetFrom + replacement.length }
              });
              cmView.focus();
            })
        );
        menu.addItem((item: any) =>
          item
            .setTitle('Convert URL to text link')
            .setIcon('link')
            .onClick(() => {
              const domain = getDisplayDomain(detected.url);
              const replacement = `[${domain}](${detected.url})`;
              cmView.dispatch({
                changes: { from: targetFrom, to: targetTo, insert: replacement },
                selection: { anchor: targetFrom + replacement.length }
              });
              cmView.focus();
            })
        );
        menu.addSeparator();
      }
    }

    const selection = (contextSurface === "preview"
      ? (window.getSelection()?.toString() || selectionRange?.text || '')
      : (viewRef.current?.state.sliceDoc(
          viewRef.current.state.selection.main.from,
          viewRef.current.state.selection.main.to
        ) || ''));
    const searchTitle = selection
      ? `Search for "${selection.length > 20 ? selection.substring(0, 20) + '...' : selection}"`
      : 'Search for selection';

    menu.addItem((item: any) => item.setTitle('Add link').setIcon('link').onClick(() => { void addLink(); }));
    menu.addItem((item: any) => item.setTitle('Add external link').setIcon('external-link').onClick(() => { void addExternalLink(); }));
    menu.addSeparator();
    menu.addItem((item: any) => item.setTitle(searchTitle).setIcon('search').onClick(() => { searchSelection(); }));
    menu.addItem((item: any) => item.setTitle('Extract current selection...').setIcon('scissors').onClick(() => { extractSelection(); }));
    menu.addSeparator();

    // Submenus for Format, Paragraph, Insert
    let formatItem: any;
    menu.addItem((item: any) => {
      item.setTitle('Format').setIcon('type');
      formatItem = item;
    });
    const formatSubmenu = formatItem.setSubmenu();
    formatSubmenu.addItem((subItem: any) => subItem.setTitle('Bold').setIcon('bold').onClick(() => toggleInlineFormat('**')));
    formatSubmenu.addItem((subItem: any) => subItem.setTitle('Italic').setIcon('italic').onClick(() => toggleInlineFormat('*')));
    formatSubmenu.addItem((subItem: any) => subItem.setTitle('Strikethrough').setIcon('strikethrough').onClick(() => toggleInlineFormat('~~')));
    formatSubmenu.addItem((subItem: any) => subItem.setTitle('Code').setIcon('code').onClick(() => toggleInlineFormat('`')));
    formatSubmenu.addItem((subItem: any) => subItem.setTitle('Highlighter').setIcon('pen-tool').onClick(() => toggleInlineFormat('==')));

    let paragraphItem: any;
    menu.addItem((item: any) => {
      item.setTitle('Paragraph').setIcon('align-left');
      paragraphItem = item;
    });
    const paragraphSubmenu = paragraphItem.setSubmenu();
    paragraphSubmenu.addItem((subItem: any) => subItem.setTitle('Heading 1').setIcon('heading').onClick(() => toggleBlockFormat('# ')));
    paragraphSubmenu.addItem((subItem: any) => subItem.setTitle('Heading 2').setIcon('heading').onClick(() => toggleBlockFormat('## ')));
    paragraphSubmenu.addItem((subItem: any) => subItem.setTitle('Heading 3').setIcon('heading').onClick(() => toggleBlockFormat('### ')));
    paragraphSubmenu.addItem((subItem: any) => subItem.setTitle('Heading 4').setIcon('heading').onClick(() => toggleBlockFormat('#### ')));
    paragraphSubmenu.addSeparator();
    paragraphSubmenu.addItem((subItem: any) => subItem.setTitle('Bullet list').setIcon('list').onClick(() => toggleBlockFormat('- ')));
    paragraphSubmenu.addItem((subItem: any) => subItem.setTitle('Numbered list').setIcon('list-ordered').onClick(() => toggleBlockFormat('1. ')));
    paragraphSubmenu.addItem((subItem: any) => subItem.setTitle('Todo list').setIcon('check-square').onClick(() => toggleBlockFormat('- [ ] ')));
    paragraphSubmenu.addSeparator();
    paragraphSubmenu.addItem((subItem: any) => subItem.setTitle('Blockquote').setIcon('quote').onClick(() => toggleBlockFormat('> ')));

    let insertItem: any;
    menu.addItem((item: any) => {
      item.setTitle('Insert').setIcon('plus-circle');
      insertItem = item;
    });
    const insertSubmenu = insertItem.setSubmenu();
    insertSubmenu.addItem((subItem: any) => subItem.setTitle('Callout').setIcon('info').onClick(() => insertContent('> [!NOTE]\n> ', 10)));
    insertSubmenu.addItem((subItem: any) => subItem.setTitle('Code block').setIcon('terminal').onClick(() => insertContent('\n```\n\n```\n', 5)));
    insertSubmenu.addItem((subItem: any) => subItem.setTitle('Table').setIcon('table').onClick(() => insertContent('\n| Header | Header |\n| --- | --- |\n| Cell | Cell |\n', 3)));
    insertSubmenu.addItem((subItem: any) => subItem.setTitle('Math block').setIcon('percent').onClick(() => insertContent('\n$$\n\n$$\n', 4)));
    insertSubmenu.addItem((subItem: any) => subItem.setTitle('Horizontal rule').setIcon('minus').onClick(() => insertContent('\n---\n', 5)));
    insertSubmenu.addItem((subItem: any) => {
      subItem.setTitle('Date / Time').setIcon('clock').onClick(() => {
        const now = new Date();
        const dateStr = now.toISOString().slice(0, 16).replace('T', ' '); // YYYY-MM-DD HH:mm
        insertContent(dateStr, dateStr.length);
      });
    });

    menu.addSeparator();

    menu.addItem((item: any) => item.setTitle('Cut').setIcon('scissors').onClick(() => { document.execCommand('cut'); }));
    menu.addItem((item: any) => item.setTitle('Copy').setIcon('copy').onClick(() => { document.execCommand('copy'); }));
    menu.addItem((item: any) => item.setTitle('Paste').setIcon('clipboard').onClick(async () => {
      try {
        if (navigator.clipboard?.read) {
          const clipboardItems = await navigator.clipboard.read();
          for (const item of clipboardItems) {
            const imageType = item.types.find((t) => t.startsWith("image/"));
            if (imageType) {
              const blob = await item.getType(imageType);
              const file = new File([blob], "image.png", { type: imageType });
              let imagePath: string | null = null;
              if (onImagePaste) {
                try {
                  imagePath = await onImagePaste(file);
                } catch {}
              }
              if (!onImagePaste) {
                imagePath = await new Promise<string>((resolve) => {
                  const reader = new FileReader();
                  reader.onload = () => resolve(reader.result as string);
                  reader.readAsDataURL(blob);
                });
              }
              if (imagePath) {
                const imageMarkdown = `![image](${imagePath})\n`;
                if (viewMode === "preview") {
                  onContentChange(content + `\n\n${imageMarkdown}`, true, activePathRef.current || undefined);
                } else if (viewRef.current) {
                  const main = viewRef.current.state.selection.main;
                  viewRef.current.dispatch({
                    changes: { from: main.from, to: main.to, insert: imageMarkdown },
                    selection: { anchor: main.from + imageMarkdown.length },
                  });
                }
                return;
              }
            }
          }
        }
        const text = await navigator.clipboard.readText();
        if (viewRef.current && text) {
          const main = viewRef.current.state.selection.main;
          viewRef.current.dispatch({ changes: { from: main.from, to: main.to, insert: text }, selection: { anchor: main.from + text.length } });
        } else if (viewMode === "preview" && text) {
          onContentChange(content + `\n${text}`, true, activePathRef.current || undefined);
        }
      } catch (err) { }
    }));
    menu.addItem((item: any) => item.setTitle('Paste as plain text').setIcon('clipboard-type').onClick(async () => {
      try {
        const text = await navigator.clipboard.readText();
        if (viewRef.current && text) {
          const main = viewRef.current.state.selection.main;
          viewRef.current.dispatch({ changes: { from: main.from, to: main.to, insert: text }, selection: { anchor: main.from + text.length } });
        } else if (viewMode === "preview" && text) {
          onContentChange(content + `\n${text}`, true, activePathRef.current || undefined);
        }
      } catch (err) { }
    }));
    menu.addSeparator();
    menu.addItem((item: any) => item.setTitle('Select all').setIcon('check-square').onClick(() => {
      if (viewRef.current) {
        viewRef.current.dispatch({ selection: { anchor: 0, head: viewRef.current.state.doc.length } });
      }
    }));

    // Sync real editor state to the API mock before triggering event
    try {
      const app = (window as any).__oo_app;
      const activeLeaf = app?.workspace?.activeLeaf;
      if (activeLeaf?.view?.getViewType?.() === 'markdown' && viewRef.current) {
        // Ensure this leaf is considered the active one during the event trigger
        if (activeLeaf.view) {
          const view = activeLeaf.view;
          let editorDescriptor: PropertyDescriptor | undefined;
          for (let target: any = view; target && !editorDescriptor; target = Object.getPrototypeOf(target)) {
            editorDescriptor = Object.getOwnPropertyDescriptor(target, 'editor');
          }
          // Excalidraw subclasses the Markdown-compatible view surface but
          // exposes a getter-only editor property. Its own editor bridge must
          // remain untouched by the host Markdown context-menu bridge.
          if (editorDescriptor && !editorDescriptor.writable && !editorDescriptor.set) {
            menu.showAtMouseEvent(mouseEvt);
            return;
          }
          const currentCmView = viewRef.current;
          const state = currentCmView.state;

          // Sync the file info
          const activeTab = tabs.find(t => t.id === activeTabId);
          if (activeTab) {
            setWritableViewProperty(activeLeaf.view, 'file', new TFile(activeTab.path));
          }

          // Initialize editor mocks if needed
          const editor = view.editor || {};
          view.editor = editor;

          // Update the mock methods with real data from CodeMirror 6
          editor.getValue = () => state.doc.toString();
          editor.getSelection = () => state.sliceDoc(state.selection.main.from, state.selection.main.to);
          editor.somethingSelected = () => !state.selection.main.empty;
          editor.getCursor = () => {
            const pos = state.selection.main.head;
            const line = state.doc.lineAt(pos);
            return { line: line.number - 1, ch: pos - line.from };
          };
          editor.replaceSelection = (text: string) => {
            const main = state.selection.main;
            currentCmView.dispatch({
              changes: { from: main.from, to: main.to, insert: text },
              selection: { anchor: main.from + text.length }
            });
          };

          // Add more standard Obsidian editor methods for compatibility
          editor.getLine = (n: number) => state.doc.line(n + 1).text;
          editor.lineCount = () => state.doc.lines;
          editor.getDoc = () => editor;
          editor.cm = editor;

          // Ensure sourceMode shim is present as expected by many plugins
          try {
            if (view.sourceMode) {
              view.sourceMode.cmEditor = editor;
            }
          } catch { }

          console.log(`[Editor] Triggering editor-menu for ${activeTab?.path}. Selection: "${editor.getSelection()}"`);
          if (typeof app?.workspace?.trigger === 'function') {
            app.workspace.trigger('editor-menu', menu, editor, view);
          }
        }
      }
    } catch (err) {
      console.warn('[Editor] Failed to sync editor mock for plugins:', err);
    }

    menu.showAtMouseEvent(mouseEvt);
  }, [activeTabId, tabs, handleStartAddComment, viewMode, selectionRange]);

  handleContextMenuRef.current = handleContextMenu;

  const getClampedToolbarCoords = () => {
    if (!selectionRange) return { top: 0, left: 0 };
    const pane = containerRef.current?.getBoundingClientRect();
    const position = positionSelectionPopover(selectionRange.rect, {
      left: Math.max(0, pane?.left || 0), right: Math.min(window.innerWidth, pane?.right || window.innerWidth),
      top: Math.max(51, pane?.top || 51), bottom: Math.min(window.innerHeight - 60, pane?.bottom || window.innerHeight - 60),
    }, 236, readOnly ? 46 : 86);
    return { left: position.left + window.scrollX, top: position.top + window.scrollY };
  };

  const getClampedLoadingCoords = () => {
    if (!selectionRange) return { top: 0, left: 0 };
    const toolbarHeight = 40;
    const toolbarWidth = 200;

    const y = selectionRange.rect.top < 70
      ? selectionRange.rect.bottom + 8
      : selectionRange.rect.top - 46;

    const minY = 50;
    const maxY = Math.max(minY, window.innerHeight - toolbarHeight - 40);
    const clampedY = Math.max(minY, Math.min(maxY, y));

    const x = selectionRange.rect.left + (selectionRange.rect.width / 2) - (toolbarWidth / 2);
    const minX = 10;
    const maxX = Math.max(minX, window.innerWidth - toolbarWidth - 10);
    const clampedX = Math.max(minX, Math.min(maxX, x));

    return {
      top: clampedY + window.scrollY,
      left: clampedX + window.scrollX
    };
  };

  const selectionHeading = (() => {
    const view = viewRef.current;
    if (!selectionRange || !view || (selectionRange.from === 0 && selectionRange.to === 0)) return null;
    const offset = Math.max(0, Math.min(selectionRange.from, view.state.doc.length));
    return atxLevel(view.state, offset);
  })();

  return (
    <>
      {!disableInlineAI && pendingInlineEdit && createPortal(
        <div className={`${inlineAiDecisionFooterClass} ${pendingInlineEdit.before.includes("\n") || pendingInlineEdit.after.includes("\n") ? "flex-col items-stretch w-[680px] max-w-[95vw]" : ""}`}>
          {(pendingInlineEdit.before.includes("\n") || pendingInlineEdit.after.includes("\n")) && (
            <div aria-label="Inline AI changes" className="max-h-[45vh] overflow-auto text-xs">
              <div className="mb-2 font-semibold text-[var(--text-secondary)]">Preview</div>
              <div className="rounded border border-[var(--border-subtle)] bg-[var(--bg-primary)] p-3">
                <MarkdownPreview content={pendingInlineEdit.after} onLinkClick={onLinkClick} constrainWidth={false} />
              </div>
              <details className="mt-2 text-[var(--text-secondary)]">
                <summary className="cursor-pointer">Show source changes</summary>
                <div className="mt-2 grid grid-cols-2 gap-3">
              {(["before", "after"] as const).map((side) => (
                <div key={side} className="min-w-0">
                  <div className="mb-1 font-semibold text-[var(--text-secondary)]">{side === "before" ? "Original" : "Proposed"}</div>
                  <div className="whitespace-pre-wrap break-words rounded border border-[var(--border-subtle)] bg-[var(--bg-primary)] p-2 text-[var(--text-primary)]">
                    {getInlineAIReviewSegments(pendingInlineEdit.before, pendingInlineEdit.after, side).map((segment, index) => (
                      <span key={index} className={segment.changed ? side === "before" ? "bg-red-500/25 line-through" : "bg-green-500/25" : ""}>{segment.text}</span>
                    ))}
                  </div>
                </div>
              ))}
                </div>
              </details>
            </div>
          )}
          <div className="flex justify-end gap-2">
            <button className={inlineAiDecisionButtonClass} onClick={discardPendingInlineEdit}>
              Deny
            </button>
            <button className={`${inlineAiDecisionButtonClass} ${inlineAiDecisionAcceptClass}`} onClick={applyPendingInlineEdit}>
              Accept
            </button>
          </div>
        </div>,
        containerRef.current || document.body
      )}

      {isFocusedRef.current && !searchRequest && !isSelecting && selectionRange && !pendingInlineEdit && !isInlineQuerying && !explanation && !pendingComment && createPortal(
        <div
          role="toolbar"
          aria-label="Selection tools"
          data-placement={getClampedToolbarCoords().top < selectionRange.rect.top ? "above" : "below"}
          data-selection-top={selectionRange.rect.top}
          data-selection-bottom={selectionRange.rect.bottom}
          onKeyDown={event => { if (event.key === "Escape") { setSelectionRange(null); viewRef.current?.focus(); } }}
          className="studio-selection-toolbar"
          style={{
            position: "absolute",
            ...getClampedToolbarCoords(),
            zIndex: 5000,
            maxWidth: Math.max(180, Math.min(236, (containerRef.current?.getBoundingClientRect().width || window.innerWidth) - 16)),
          }}
          onContextMenu={handleContextMenu}
          onMouseDown={(e) => {
            const target = e.target as HTMLElement;
            if (
              target.tagName === "INPUT" ||
              target.tagName === "TEXTAREA" ||
              target.classList.contains("inline-ai-prompt-input") ||
              target.closest(".inline-ai-prompt-input") ||
              target.classList.contains("inline-ai-prompt-submit") ||
              target.closest(".inline-ai-prompt-submit")
            ) {
              return;
            }
            e.preventDefault();
          }}
        >
          {!readOnly && <FormattingToolbar compact selectionHeading={selectionHeading} multiline={selectionRange.text.includes("\n")} />}
          {!disableInlineAI && <details className="studio-ask-menu" onToggle={event => {
            if (!event.currentTarget.open) { setAskMenuPosition(null); return; }
            const card = event.currentTarget.closest<HTMLElement>(".studio-selection-toolbar");
            const submenu = event.currentTarget.querySelector<HTMLElement>(":scope > div");
            if (!card || !submenu) return;
            setAskMenuPosition(positionAdjacentPopover(
              card.getBoundingClientRect(),
              { left: 0, top: 51, right: window.innerWidth, bottom: window.innerHeight - 60 },
              submenu.getBoundingClientRect().width,
              submenu.getBoundingClientRect().height,
            ));
          }}><summary>Ask Onyx</summary>
          <div className={`${inlineAiButtonsRowClass}${showPromptInput ? ` ${inlineAiButtonsRowPromptClass}` : ""}`} style={{ position: "fixed", left: askMenuPosition?.left ?? -1000, top: askMenuPosition?.top ?? -1000, right: "auto", bottom: "auto", visibility: askMenuPosition ? "visible" : "hidden" }}>
            <button className={inlineAiButtonClass} onClick={() => document.dispatchEvent(new CustomEvent("studio:open-ask"))}>Open Ask Onyx</button>
            <button className={inlineAiButtonClass} onClick={() => handleInlineAction("rewrite")}>
              Rewrite
            </button>
            <button className={inlineAiButtonClass} onClick={() => handleInlineAction("expand")}>
              Expand
            </button>
            <button className={inlineAiButtonClass} onClick={() => handleInlineAction("simplify")}>
              Simplify
            </button>
            <button className={inlineAiButtonClass} onClick={() => handleInlineAction("explain")}>
              Explain
            </button>
            <button
              className={`${inlineAiButtonClass}${showPromptInput ? ` ${inlineAiButtonActiveClass}` : ""}`}
              onClick={() => setShowPromptInput(!showPromptInput)}
            >
              Prompt
            </button>
          </div>
          </details>}
          {showPromptInput && !disableInlineAI && (
            <div className={inlineAiPromptRowClass}>
              <input
                type="text"
                className={inlineAiPromptInputClass}
                placeholder="Tell AI exactly what to do..."
                value={customPromptText}
                onChange={(e) => setCustomPromptText(e.target.value)}
                onFocus={() => setIsInputFocused(true)}
                onBlur={() => setIsInputFocused(false)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && customPromptText.trim()) {
                    handleInlineAction("custom", customPromptText);
                  } else if (e.key === "Escape") {
                    window.getSelection()?.removeAllRanges();
                    setSelectionRange(null);
                    setShowPromptInput(false);
                    setCustomPromptText("");
                  }
                }}
                autoFocus
              />
              <button
                className={inlineAiPromptSubmitClass}
                onClick={() => handleInlineAction("custom", customPromptText)}
                disabled={!customPromptText.trim()}
              >
                Submit
              </button>
            </div>
          )}
        </div>,
        document.body
      )}

      {!disableInlineAI && isInlineQuerying && selectionRange && !explanation && createPortal(
        <div
          className={inlineAiLoadingClass}
          style={{
            position: "absolute",
            ...getClampedLoadingCoords(),
            zIndex: 5000,
          }}
        >
          <div className="mr-2 inline-block h-3 w-3 animate-spin rounded-full border-[1.5px] border-[var(--border-subtle)] border-t-[var(--text-muted)]" />
          <span>Processing selection...</span>
        </div>,
        document.body
      )}

      {!disableInlineAI && (explanation || inlineError) && createPortal(
        <div
          className={`${inlineAiExplanationClass} studio-inline-response`}
          role={inlineError ? "alert" : "region"}
          aria-label="Ask Onyx response"
        >
          <div className={inlineAiExplanationHeaderClass}>
            <span>Ask Onyx</span>
            <button className={inlineAiExplanationCloseClass} aria-label="Close response" onClick={() => { setExplanation(null); setInlineError(null); }}>
              <X size={12} />
            </button>
          </div>
          <div className={inlineAiExplanationBodyClass}>
            {selectionRange?.text && <div className="studio-selection-context"><span title={selectionRange.text}>Selected text · {selectionRange.text}</span></div>}
            {inlineError || explanation}
          </div>
        </div>,
        document.body
      )}

      {/* Inline annotation content */}
      {isInsightVisible && (
        <div className={editorAnnotationClass}>
          <div className={editorAnnotationHeaderClass}>
            <span className={editorAnnotationTitleClass}>
              <Lightbulb size={14} className="mr-1.5" />
              Note Insight
            </span>
            <div className={editorAnnotationActionsClass}>
              {annotation && !isGeneratingInsight && (
                <button
                  className={editorAnnotationIconBtnClass}
                  onClick={onGenerateInsight}
                  title="Regenerate Insight"
                >
                  <RefreshCw size={14} />
                </button>
              )}
              <button className={editorAnnotationIconBtnClass} onClick={() => toggleInsight(false)} title="Close Insight">
                <X size={14} />
              </button>
            </div>
          </div>
          <div className={editorAnnotationTextClass}>
            {isGeneratingInsight ? (
              <span className={editorAnnotationLoadingClass}>
                <RefreshCw size={14} className="animate-spin" /> Generating insight...
              </span>
            ) : annotation ? (
              annotation
            ) : (
              <div className={editorAnnotationEmptyClass}>
                <span className={editorAnnotationEmptyTextClass}>No insight generated yet for this note.</span>
                <button
                  onClick={onGenerateInsight}
                  className={editorAnnotationGenerateClass}
                >
                  <Sparkles size={12} /> Generate Insight
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {activePath && availableNotes && !isSpecialTab && settings?.corePagePreview !== false &&
        <LinkPreview
          key={activePath}
          host={containerRef}
          notes={availableNotes}
          path={activePath}
          vaultName={vaultName}
          reading={settings?.pagePreviewReading !== false}
          editing={settings?.pagePreviewEditing !== false}
          requireCtrl={settings?.pagePreviewRequireCtrl}
          onOpen={onLinkClick}
        />}

      {/* Editor & Preview Container */}
      <div
        className={editorContainerClass}
        ref={containerRef}
      >
        {isSpecialTab ? (
          <div
            style={{
              flex: 1,
              height: "100%",
              minHeight: 0,
              overflow: "hidden",
            }}
          >
            {specialContent}
          </div>
        ) : (
          <>
            {searchRequest && focusedLeaf !== false && (
              <SearchReplace
                view={viewMode === "preview" ? null : viewRef.current}
                preview={viewMode === "preview" ? previewEl : null}
                readOnly={readOnly}
                request={searchRequest}
                onClose={() => setSearchRequest(null)}
              />
            )}

            {(viewMode === "editor" || viewMode === "split") && (
              <EditorCommentsLayer
                view={viewRef.current}
                sourceText={content}
                comments={anchoredComments}
                pendingComment={pendingCommentSurface === "editor" ? pendingComment : null}
                activeCommentId={activeCommentId}
                onSaveComment={handleSaveComment}
                onCancelPending={handleCancelPendingComment}
                onSelectComment={handleSelectComment}
                onResolveComment={handleResolveComment}
                onDeleteComment={handleDeleteComment}
                onEditComment={handleEditComment}
                onReplyComment={handleReplyComment}
                containerEl={viewRef.current?.scrollDOM || null}
                isReadMode={false}
              />
            )}

            {(viewMode === "preview" || viewMode === "split") && (
              <EditorCommentsLayer
                view={viewRef.current}
                sourceText={content}
                comments={anchoredComments}
                pendingComment={pendingCommentSurface === "preview" ? pendingComment : null}
                activeCommentId={activeCommentId}
                onSaveComment={handleSaveComment}
                onCancelPending={handleCancelPendingComment}
                onSelectComment={handleSelectComment}
                onResolveComment={handleResolveComment}
                onDeleteComment={handleDeleteComment}
                onEditComment={handleEditComment}
                onReplyComment={handleReplyComment}
                containerEl={previewEl || previewRef.current}
                isReadMode
              />
            )}

            {/* The scroll host is outside CodeMirror's editable document. The
                existing mount tick also updates this portal for cached tabs. */}
            {needsEditorView && liveNote && viewRef.current && viewRef.current.dom.dataset.notePath === activePath &&
              createPortal(breadcrumb, viewRef.current.scrollDOM)}
            {propertyHost && createPortal(properties, propertyHost)}
            {referencePath && onOpenNote && referenceHost && referenceView &&
              createPortal(<NoteReferences key={referencePath} path={referencePath} onOpen={onOpenNote} view={referenceView} />, referenceHost)}
            <div
              ref={editorRef}
              data-studio-note={liveNote ? "edit" : undefined}
              data-default-size={(settings?.editorFontSize ?? settings?.fontSize ?? 17) === 17 || undefined}
              onContextMenu={handleContextMenu}
              style={{
                flex: viewMode === "split" ? `0 0 ${editorWidth}%` : 1,
                minWidth: 0,
                height: "100%",
                overflow: "hidden",
                display:
                  viewMode === "editor" || viewMode === "split"
                    ? "block"
                    : "none",
                ...(settings?.backgroundImage ? {} : { backgroundColor: "var(--bg-primary)" }),
              }}
            />

            {viewMode === "split" && (
              <div className={resizerClass} onMouseDown={startDrag} />
            )}

            {viewMode === "preview" && location && activePath && previewEl && (
              <>
                <ReadingAppearance key={activePath + "-appearance"} scroller={previewEl} />
                <ReadingGuide key={activePath} scroller={previewEl} content={content}
                  positionKey={JSON.stringify([vaultGeneration,activePath])}
                  initial={getViewStateRef.current?.(activePath)?.scroll} onLinkClick={onLinkClick} />
              </>
            )}
            {(viewMode === "preview" || viewMode === "split") && (
              <div
                className="editor-preview-scroller"
                data-studio-note={location ? "read" : undefined}
                data-default-size={(settings?.previewFontSize ?? settings?.fontSize ?? 17) === 17 || undefined}
                ref={attachPreview}
                onContextMenu={handleContextMenu}
                style={{
                  position: "relative",
                  flex:
                    viewMode === "split"
                      ? `0 0 calc(${100 - editorWidth}% - 4px)`
                      : 1,
                  minWidth: 0,
                  overflow: "auto",
                  height: "100%",
                  ...(settings?.backgroundImage ? {} : { backgroundColor: "var(--bg-primary)" }),
                }}
              >

                {breadcrumb}
                <PreviewErrorBoundary documentKey={activePath || activeTabId} onEdit={() => onViewModeChange("editor")}>
                <MarkdownPreview
                  properties={properties}
                  content={viewMode === "split" ? deferredContent : content}
                  documentId={activePath}
                  onLinkClick={onLinkClick}
                  onCheckboxToggle={handleCheckboxToggle}
                  onEmbed={onGetNoteContent}
                  onImageClick={handleOpenImageLightbox}
                  theme={theme}
                  settings={settings}
                  comments={anchoredComments}
                  pendingComment={pendingComment}
                  activeCommentId={activeCommentId}
                  onCommentClick={handleSelectComment}
                  onContentChange={(nextContent) => onContentChange(nextContent, true, activePathRef.current || undefined)}
                />
                </PreviewErrorBoundary>
                {referencePath && onOpenNote &&
                  <NoteReferences key={referencePath} path={referencePath} onOpen={onOpenNote} />}
              </div>
            )}
          </>
        )}
      </div>

      {!isSpecialTab && activePath && (
        <CodeWorkspace key={"code-" + activePath} host={containerRef} editor={viewRef} content={contentRef}
          path={activePath} generation={vaultGeneration} readOnly={readOnly}
          onChange={next => onContentChange(next, true, activePath)} />
      )}
      {!isSpecialTab && activePath && (
        <TableWorkspace key={activePath} host={containerRef} editor={viewRef} content={contentRef}
          path={activePath} generation={vaultGeneration} readOnly={readOnly}
          onChange={next => onContentChange(next, true, activePath)} />
      )}
      {!isSpecialTab && activePath && (
        <MediaInspector key={"media-" + vaultGeneration + ":" + activePath} host={containerRef}
          onOpen={onOpenOriginal} onOpenPdf={onOpenNote} onReveal={onRevealMedia} onError={onMediaError} />
      )}
      {imageLightbox && (
        <ImageViewer gallery={imageLightbox} onClose={() => setImageLightbox(null)} />
      )}
    </>
  );
});
