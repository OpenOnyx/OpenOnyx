// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import type { EditorView } from "@codemirror/view";
import { expect, it, vi } from "vitest";
import { Editor } from "../src/components/editor/Editor";
import { _resetSettingsCache } from "../src/utils/ai-settings";
import { writeData } from "../src/utils/disk-store";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect(100, 100, 240, 20);

it("offers an inline edit for selected Read view text instead of copying it", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const content = "## Quick Sort\n\nPrinciple: Divide and Conquer.";
  const onViewModeChange = vi.fn();
  const onContentChange = vi.fn();
  const alertSpy = vi.spyOn(window, "alert").mockImplementation(() => {});
  const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
    new Response(JSON.stringify({ choices: [{ message: { content: "<openonyx_final>Principle: Divide the problem.</openonyx_final>" } }] }), { status: 200 }),
  );
  let view: EditorView | null = null;
  await writeData("ai-settings.json", { apiKey: "", modelId: "llama3.2", webGrounding: false, provider: "ollama", customBaseUrl: "" });
  _resetSettingsCache();
  const props = {
    tabs: [{ id: "quick", path: "quick.md", name: "Quick Sort", isModified: false }],
    activeTabId: "quick", documentPath: "quick.md", content, isFocused: true,
    onAdjustFontSize: vi.fn(), onTabSelect: vi.fn(), onTabClose: vi.fn(),
    onContentChange, onViewModeChange, onLinkClick: vi.fn(),
    onEditorViewReady: (current: EditorView | null) => { view = current; },
  };

  try {
    await act(async () => root.render(React.createElement(Editor, { ...props, viewMode: "preview" })));
    const paragraph = host.querySelector<HTMLElement>(".markdown-preview p")!;
    const textNode = paragraph.firstChild as Text;
    const range = document.createRange();
    range.setStart(textNode, 0);
    range.setEnd(textNode, textNode.length);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);
    await act(async () => document.dispatchEvent(new Event("selectionchange")));

    const rewrite = Array.from(document.querySelectorAll<HTMLButtonElement>("button"))
      .find((button) => button.textContent?.trim() === "Rewrite");
    expect(rewrite).toBeDefined();
    await act(async () => rewrite!.click());

    expect(onViewModeChange).toHaveBeenCalledWith("editor");
    expect(alertSpy).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("Accept");

    await act(async () => root.render(React.createElement(Editor, { ...props, viewMode: "editor" })));
    const accept = Array.from(document.querySelectorAll<HTMLButtonElement>("button"))
      .find((button) => button.textContent?.trim() === "Accept");
    await act(async () => accept!.click());
    expect(view!.state.doc.toString()).toBe("## Quick Sort\n\nPrinciple: Divide the problem.");
    expect(onContentChange).toHaveBeenCalled();
  } finally {
    window.getSelection()?.removeAllRanges();
    await act(async () => root.unmount());
    fetchSpy.mockRestore();
    alertSpy.mockRestore();
    host.remove();
  }
});
