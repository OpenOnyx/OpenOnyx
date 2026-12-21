// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { EditorCommentsLayer } from "../src/components/editor/EditorCommentsLayer";
import type { NoteComment } from "../src/types/comments";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const comment: NoteComment = {
  id: "comment-one", notePath: "note.md", from: 0, to: 4,
  selectedText: "Note", content: "A comment", author: { name: "Test" }, createdAt: 0,
};

function fixture(isReadMode = true) {
  const host = document.createElement("div");
  const scroller = document.createElement("div");
  const preview = document.createElement("div");
  preview.className = "markdown-preview";
  preview.textContent = "Note content";
  scroller.append(preview);
  document.body.append(host, scroller);
  const root = createRoot(host);
  const scrollerRect = vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 600, 500));
  const previewRect = vi.spyOn(preview, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 550, 1000));
  const props = {
    view: null, containerEl: scroller, isReadMode, sourceText: "Note content",
    pendingComment: null, activeCommentId: null,
    onSaveComment: vi.fn(), onCancelPending: vi.fn(), onSelectComment: vi.fn(),
    onDeleteComment: vi.fn(), onEditComment: vi.fn(), onReplyComment: vi.fn(),
  };
  return { scroller, scrollerRect, previewRect,
    render: async (comments: NoteComment[]) => {
      await act(async () => root.render(React.createElement(EditorCommentsLayer, { ...props, comments })));
    },
    cleanup: async () => {
      await act(async () => root.unmount());
      host.remove(); scroller.remove(); vi.restoreAllMocks();
    },
  };
}

it("does no comment layout work on an empty note and detaches after the last comment disappears", async () => {
  const f = fixture();
  try {
    await f.render([]);
    expect(f.scrollerRect).not.toHaveBeenCalled();
    expect(f.previewRect).not.toHaveBeenCalled();
    await f.render([comment]);
    expect(f.scroller.querySelector(".cm-comments-layer")).not.toBeNull();
    await f.render([]);
    f.scrollerRect.mockClear(); f.previewRect.mockClear();
    await act(async () => {
      f.scroller.dispatchEvent(new Event("scroll"));
      window.dispatchEvent(new Event("resize"));
    });
    expect(f.scroller.querySelector(".cm-comments-layer")).toBeNull();
    expect(f.scrollerRect).not.toHaveBeenCalled();
    expect(f.previewRect).not.toHaveBeenCalled();
  } finally { await f.cleanup(); }
});

it("keeps read-mode comments anchored without measuring layout on scroll", async () => {
  const f = fixture();
  try {
    await f.render([comment]);
    const badge = f.scroller.querySelector<HTMLElement>(".cm-comment-badge")!;
    expect(badge).not.toBeNull();
    const position = badge.parentElement!.style.top;
    f.scrollerRect.mockClear(); f.previewRect.mockClear();
    await act(async () => {
      f.scroller.scrollTop = 100;
      for (let i = 0; i < 12; i++) f.scroller.dispatchEvent(new Event("scroll"));
    });
    expect(badge.parentElement!.style.top).toBe(position);
    expect(f.scrollerRect).not.toHaveBeenCalled();
    expect(f.previewRect).not.toHaveBeenCalled();
  } finally { await f.cleanup(); }
});

it("coalesces editor comment layout updates to animation frames", async () => {
  const f = fixture(false);
  const frames: FrameRequestCallback[] = [];
  vi.spyOn(window, "requestAnimationFrame").mockImplementation(callback => { frames.push(callback); return frames.length; });
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
  try {
    await f.render([comment]);
    f.scrollerRect.mockClear();
    await act(async () => {
      for (let i = 0; i < 12; i++) f.scroller.dispatchEvent(new Event("scroll"));
    });
    expect(frames).toHaveLength(1);
    expect(f.scrollerRect).not.toHaveBeenCalled();
    await act(async () => frames.shift()!(0));
    expect(f.scrollerRect).toHaveBeenCalledTimes(1);
  } finally { await f.cleanup(); }
});
