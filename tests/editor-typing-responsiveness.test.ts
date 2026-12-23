// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import type { EditorView } from "@codemirror/view";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Editor } from "../src/components/editor/Editor";
import { StatusBar } from "../src/components/layout/StatusBar";
import type { EnrichedSuggestion } from "../src/utils/suggestion-enrichment";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 120, 18);

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

it("keeps rapid typing intact and avoids suggestion scans while typing in a large formatted image note", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  let view: EditorView | null = null;
  let latestContent = "";

  const baseLines = [
    "# Engineering Notes",
    "",
    `![diagram](data:image/png;base64,${"A".repeat(40_000)})`,
    "",
    "## Checklist",
    ...Array.from({ length: 120 }, (_, i) => `- [ ] Step ${i} with **bold** and [[Target Note]] #tag${i % 5}`),
    "",
    "Target paragraph: ",
  ];
  const initialContent = baseLines.join("\n");
  latestContent = initialContent;

  const suggestions: EnrichedSuggestion[] = Array.from({ length: 12 }, (_, i) => ({
    path: `notes/related-${i}.md`,
    title: `Related Note ${i}`,
    similarity: 0.72,
    type: "related",
    typeLabel: "Related",
    typeSymbol: "<->",
    reason: "Shared concepts",
    isLinked: false,
    group: "broader",
    sharedConcepts: ["architecture", "testing", "performance"],
  }));

  const onContentChange = vi.fn((next: string) => {
    latestContent = next;
  });

  const shared = {
    tabs: [{ id: "big", path: "big.md", name: "Big", isModified: true }],
    activeTabId: "big",
    documentPath: "big.md",
    viewMode: "editor" as const,
    isFocused: true,
    suggestions,
    nextStepSuggestions: suggestions,
    onAdjustFontSize: vi.fn(),
    onTabSelect: vi.fn(),
    onTabClose: vi.fn(),
    onContentChange,
    onViewModeChange: vi.fn(),
    onLinkClick: vi.fn(),
    onEditorViewReady: (current: EditorView | null) => {
      view = current;
    },
  };

  try {
    await act(async () => {
      root.render(React.createElement(Editor, { ...shared, content: initialContent }));
    });
    expect(view).not.toBeNull();

    const startOffset = initialContent.indexOf("Target paragraph: ") + "Target paragraph: ".length;
    await act(async () => {
      view!.dispatch({ selection: { anchor: startOffset } });
    });

    const typed = "smooth rapid typing without freezes or cursor jumps!";
    const startMs = performance.now();
    await act(async () => {
      for (const ch of typed) {
        const head = view!.state.selection.main.head;
        view!.dispatch({
          changes: { from: head, to: head, insert: ch },
          selection: { anchor: head + 1 },
          userEvent: "input.type",
        });
      }
    });
    const elapsedMs = performance.now() - startMs;

    // Cursor and typed text must remain in place immediately and across debounce/idle timers
    expect(view!.state.selection.main.head).toBe(startOffset + typed.length);
    expect(view!.state.doc.toString()).toContain(`Target paragraph: ${typed}`);
    expect(latestContent).toContain(`Target paragraph: ${typed}`);
    expect(elapsedMs).toBeLessThan(1500);

    await act(async () => {
      vi.advanceTimersByTime(2500);
      root.render(React.createElement(Editor, { ...shared, content: initialContent }));
    });

    expect(view!.state.doc.toString()).toContain(`Target paragraph: ${typed}`);
    expect(view!.state.selection.main.head).toBe(startOffset + typed.length);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it("updates StatusBar word count from openonyx:note-content-changed without re-rendering parent props", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const tab = { id: "tab-1", path: "notes/live.md", name: "Live", isModified: true };

  try {
    await act(async () => {
      root.render(
        React.createElement(StatusBar, {
          activeTab: tab,
          content: "one two",
          theme: "dark",
          viewMode: "editor",
        }),
      );
    });
    expect(host.textContent).toContain("2 words");

    await act(async () => {
      window.dispatchEvent(
        new CustomEvent("openonyx:note-content-changed", {
          detail: { path: "notes/live.md", content: "one two three four five" },
        }),
      );
    });
    expect(host.textContent).toContain("5 words");
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it("keeps the caret and scroll during immediate input and Backspace before the restore frame", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const content = "Introduction\n\nPlain words\n\n[[Next]] #tag";
  const start = content.indexOf("words") + 3;
  let view: EditorView | null = null;
  const changed = vi.fn();
  try {
    await act(async () => root.render(React.createElement(Editor, {
      tabs: [{ id: "a", path: "a.md", name: "A", isModified: false }],
      activeTabId: "a", documentPath: "a.md", content, viewMode: "editor", isFocused: true,
      getViewState: () => ({ cursor: start, scroll: 175 }),
      onAdjustFontSize: vi.fn(), onTabSelect: vi.fn(), onTabClose: vi.fn(),
      onContentChange: changed, onViewModeChange: vi.fn(), onLinkClick: vi.fn(),
      onEditorViewReady: (current: EditorView | null) => { view = current; },
    })));
    const editor = view! as EditorView;
    expect(editor.dom.querySelector(".cm-cursorLayer")).not.toBeNull();
    act(() => {
      editor.focus();
      editor.scrollDOM.scrollTop = 320;
      editor.dispatch({ ...editor.state.replaceSelection("abc"), userEvent: "input.type" });
      editor.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", bubbles: true, cancelable: true }));
      vi.advanceTimersByTime(50);
    });
    expect(editor.state.doc.toString()).toBe(content.slice(0, start) + "ab" + content.slice(start));
    expect(editor.state.selection.main.head).toBe(start + 2);
    expect(editor.scrollDOM.scrollTop).toBe(320);
    expect(editor.hasFocus).toBe(true);
    expect(changed).toHaveBeenCalledTimes(2);
    expect(editor.contentDOM.querySelector(".cm-tag-mark")?.textContent).toBe("#tag");
    act(() => {
      editor.dispatch({ ...editor.state.replaceSelection(" **bold**"), userEvent: "input.type" });
      editor.dispatch({ selection: { anchor: 0 } });
    });
    expect(editor.contentDOM.textContent).toContain("bold");
    expect(editor.contentDOM.textContent).not.toContain("**bold**");
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
