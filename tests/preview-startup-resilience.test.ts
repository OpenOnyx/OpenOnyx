// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { marked } from "marked";
import { expect, it, vi } from "vitest";
import { extractInlinePreviewImages, MarkdownPreview } from "../src/components/editor/MarkdownPreview";
import { PreviewErrorBoundary } from "../src/components/editor/PreviewErrorBoundary";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("extracts a multi-megabyte embedded image without a large regular expression match", () => {
  const image = `data:image/png;base64,${"A".repeat(6_000_000)}`;
  const content = `# Note\n\n![image](${image})\n\nAfter image`;
  const extracted = extractInlinePreviewImages(content);
  expect(extracted.sources).toEqual([image]);
  expect(extracted.text).toBe("# Note\n\n![image](https://openonyx-inline-image.invalid/0)\n\nAfter image");
});

it("renders notes even when another consumer has repeatedly extended the shared Markdown parser", async () => {
  for (let i = 0; i < 15000; i++) marked.use({ renderer: { paragraph: () => false } });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(React.createElement(MarkdownPreview, { content: "Ordinary note text", onLinkClick: vi.fn() })));
    expect(host.textContent).toContain("Ordinary note text");
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it("reads literal HTML tag examples in table cells without dropping alignment or inline formatting", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const tags = ["<h1>", "<p>", "<a>", "<img>", "<button>", "</div>", "<br/>"];
  const content = ["| HTML | Meaning |", "| :---: | --- |",
    ...tags.map(tag => "| " + tag + " | **Example** |"),
    "| <u>Underlined</u> | <https://example.org> |"].join("\n");
  try {
    await act(async () => root.render(React.createElement(MarkdownPreview, { content, onLinkClick: vi.fn() })));
    const first = Array.from(host.querySelectorAll("tbody td:first-child"));
    expect(first.map(cell => cell.textContent)).toEqual([...tags, "Underlined"]);
    expect(first[0].getAttribute("align")).toBe("center");
    expect(host.querySelectorAll("tbody strong")).toHaveLength(tags.length);
    expect(host.querySelector("tbody u")?.textContent).toBe("Underlined");
    expect(host.querySelector("tbody a")?.textContent).toBe("https://example.org");
    expect(host.querySelector("tbody img, tbody button, tbody h1")).toBeNull();
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it("updates task state without replacing the focused checkbox or surrounding note", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const toggle = vi.fn();
  const idle: Array<() => void> = [];
  vi.stubGlobal("requestIdleCallback", (callback: () => void) => idle.push(callback));
  const render = (content: string) => act(async () => root.render(React.createElement(MarkdownPreview, {
    documentId: "tasks.md", content, onLinkClick: vi.fn(), onCheckboxToggle: toggle,
  })));
  try {
    await render("# Tasks\n\n- [ ] First\n- [x] Second");
    const [first, second] = host.querySelectorAll<HTMLInputElement>("input.task-checkbox");
    const heading = host.querySelector("h1");
    expect(first.checked).toBe(false);
    expect(second.checked).toBe(true);
    act(() => { first.focus(); first.click(); });
    expect(toggle).toHaveBeenCalledWith(0, true);
    // Force the click to precede initial fold setup on every run.
    expect(host.querySelector(".heading-fold-content")).toBeNull();
    vi.unstubAllGlobals();
    act(() => idle.forEach(run => run()));
    expect(host.querySelector(".heading-fold-content")?.contains(first)).toBe(true);
    expect(document.activeElement).toBe(first);
    await render("# Tasks\n\n- [x] First\n- [ ] Second");
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(second.checked).toBe(false);
    });
    expect(document.activeElement).toBe(first);
    expect(first.defaultChecked).toBe(true);
    expect(host.querySelector("h1")).toBe(heading);
    expect(host.querySelectorAll(".heading-fold-content")).toHaveLength(1);
  } finally {
    vi.unstubAllGlobals();
    await act(async () => root.unmount());
    host.remove();
  }
});

it("keeps a failed preview local and offers Edit view", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const onEdit = vi.fn();
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const Broken = () => { throw new RangeError("Maximum call stack size exceeded"); };
  try {
    await act(async () => root.render(React.createElement(PreviewErrorBoundary, { documentKey: "a.md", onEdit }, React.createElement(Broken))));
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("Could not render this note");
    await act(async () => host.querySelector("button")!.click());
    expect(onEdit).toHaveBeenCalledOnce();
    await act(async () => root.render(React.createElement(PreviewErrorBoundary, { documentKey: "b.md", onEdit }, React.createElement("span", null, "Another note"))));
    expect(host.textContent).toContain("Another note");
  } finally {
    await act(async () => root.unmount());
    log.mockRestore();
    host.remove();
  }
});

it("enhances math on demand while preserving the note source", async () => {
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(React.createElement(MarkdownPreview, { content: "Plain **note** text", onLinkClick: vi.fn() })));
    expect(host.querySelector("strong")?.textContent).toBe("note");
    const source = "Formula: $x^2 + 1$";
    await act(async () => root.render(React.createElement(MarkdownPreview, { documentId: "math.md", content: source, onLinkClick: vi.fn() })));
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(host.querySelector(".katex")).not.toBeNull();
    });
    expect(host.querySelector('annotation[encoding="application/x-tex"]')?.textContent).toBe("x^2 + 1");
  } finally { await act(async () => root.unmount()); host.remove(); }
});

it("renders the latest long split note during continuous typing without waiting for a pause", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  vi.useFakeTimers();
  const render = (word: string) => act(async () => root.render(React.createElement(MarkdownPreview, {
    documentId: "long.md", content: "# " + word + "\n\n" + "details ".repeat(1100), onLinkClick: vi.fn(),
  })));
  try {
    await render("Original");
    await render("First");
    await act(async () => vi.advanceTimersByTimeAsync(50));
    await render("Second");
    await act(async () => vi.advanceTimersByTimeAsync(50));
    expect(host.querySelector("h1")?.textContent).toContain("Second");
  } finally {
    await act(async () => root.unmount());
    vi.useRealTimers();
  }
});
