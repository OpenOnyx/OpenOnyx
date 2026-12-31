// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { it, expect, vi } from "vitest";
import { ReadingGuide, readingSection } from "../src/components/editor/ReadingGuide";

vi.mock("../src/components/editor/MarkdownPreview", () => ({MarkdownPreview: () => null}));
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

it("includes nested headings, ignores fenced examples and stops at the next sibling", () => {
  const text = "Map\r\n===\r\n## Cove\r\n### Bay\r\n~~~\r\n# Tide\r\n~~~\r\n## Shore\r\nend";
  expect(readingSection(text,1)).toBe("## Cove\n### Bay\n~~~\n# Tide\n~~~");
  expect(readingSection(text,3)).toBe("## Shore\nend");
  expect(readingSection(text,4)).toBe("");
});

it("keeps the previous position for the focused reader and remembers it in the same vault", async () => {
  const host = document.createElement("div");
  const scroller = document.createElement("div");
  scroller.innerHTML = '<div class="markdown-preview"><h1>Heading</h1></div>';
  document.body.append(host,scroller);
  const root = createRoot(host);
  const render = async (positionKey: string, focused = true) => {
    await act(async () => root.render(React.createElement(ReadingGuide, {
      key: positionKey, positionKey, focused, content: "# Heading", scroller, onLinkClick: vi.fn()
    })));
  };
  try {
    await render("a",false);
    await act(async () => { document.dispatchEvent(new CustomEvent("editor:goto-line")); });
    expect(host.querySelector(".read-back")).toBeNull();
    await render("a");
    await new Promise(requestAnimationFrame);
    scroller.scrollTop = 525;
    scroller.dispatchEvent(new Event("scroll"));
    await new Promise(requestAnimationFrame);
    expect(host.querySelector(".read-marker")?.getAttribute("data-heading")).toBe("Heading");
    expect(host.querySelector(".read-progress, [role=progressbar]")).toBeNull();
    await act(async () => { document.dispatchEvent(new CustomEvent("editor:goto-line")); });
    scroller.scrollTop = 1405;
    await act(async () => host.querySelector<HTMLButtonElement>(".read-back")!.click());
    expect(scroller.scrollTop).toBe(525);
    scroller.scrollTop = 0;
    await render("b");
    await new Promise(requestAnimationFrame);
    expect(scroller.scrollTop).toBe(0);
    scroller.scrollTop = 183;
    await render("a");
    await new Promise(requestAnimationFrame);
    expect(scroller.scrollTop).toBe(525);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    scroller.remove();
  }
});
