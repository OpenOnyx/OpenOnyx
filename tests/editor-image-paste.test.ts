// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { defaultKeymap, history, undo } from "@codemirror/commands";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { Editor, imageWidgetPlugin } from "../src/components/editor/Editor";
import { persistPastedImage } from "../src/utils/pastedImage";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => document.body.replaceChildren());

it("stores pasted image bytes in the vault and returns a short Markdown path", async () => {
  const file = new File([new Uint8Array([1, 2, 3])], "diagram.png", { type: "image/png" });
  const save = vi.fn(async () => ({ relativePath: "attachments/diagram.png" }));
  expect(await persistPastedImage(file, save)).toBe("attachments/diagram.png");
  expect(save).toHaveBeenCalledWith("diagram.png", "AQID");
  const unnamed = new File([new Uint8Array([1])], "image", { type: "image/jpeg" });
  await persistPastedImage(unnamed, save);
  expect(save).toHaveBeenLastCalledWith("image.jpg", "AQ==");
});

it("renders a long existing base64 image in edit mode", () => {
  const host = document.createElement("div");
  document.body.append(host);
  const doc = `![image.png](data:image/png;base64,${"A".repeat(1_000_000)})`;
  const view = new EditorView({
    parent: host,
    state: EditorState.create({ doc, extensions: [imageWidgetPlugin(() => {})] }),
  });
  expect(host.querySelector(".cm-image-widget-image")).not.toBeNull();
  view.destroy();
});

it("keeps one image widget when a transaction edits the same line twice", () => {
  const host = document.createElement("div");
  document.body.append(host);
  const view = new EditorView({
    parent: host,
    state: EditorState.create({
      doc: "prefix ![image.png](attachments/image.png) suffix",
      extensions: [imageWidgetPlugin(() => {})],
    }),
  });
  view.dispatch({ changes: [{ from: 0, insert: "A" }, { from: 3, insert: "B" }] });
  expect(host.querySelectorAll(".cm-image-widget-image")).toHaveLength(1);
  view.destroy();
});

it("fits a saved crop without rewriting the path, alt, width or other title text, and undoes it", () => {
  const doc = '![Harbour|531](<assets/west bank.png> "Map crop=cover ox=22 oy=-13")';
  const view = new EditorView({
    parent: document.body,
    state: EditorState.create({ doc, extensions: [history(), imageWidgetPlugin(() => {})] }),
  });
  try {
    const fit = () => view.dom.querySelector<HTMLButtonElement>('[data-action="fit-image"]');
    expect(fit()?.getAttribute("aria-label")).toBe("Fit image");
    const editorKey = vi.fn();
    view.contentDOM.addEventListener("keydown", editorKey);
    const handle = view.dom.querySelector<HTMLButtonElement>(".cm-image-widget-resize")!;
    for (const [button, key] of [[handle, "Tab"], [fit()!, "Enter"], [fit()!, " "]] as const) {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
      button.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    }
    expect(editorKey).not.toHaveBeenCalled();
    expect(view.state.doc.toString()).toBe(doc);
    fit()!.click();
    expect(view.state.doc.toString()).toBe('![Harbour|531](<assets/west bank.png> "Map")');
    expect(fit()).toBeNull();
    expect(view.dom.querySelector<HTMLImageElement>(".cm-image-widget-image")!.style.objectFit).toBe("contain");
    expect(undo(view)).toBe(true);
    expect(view.state.doc.toString()).toBe(doc);
    expect(fit()).not.toBeNull();
  } finally {
    view.destroy();
  }
});

it("ignores a small slip, but bounds an intentional crop during and after panning", () => {
  const doc = '![Bay](photo.jpg "w=400")';
  const view = new EditorView({ parent: document.body, doc, extensions: imageWidgetPlugin(() => {}) });
  try {
    const image = () => view.dom.querySelector<HTMLImageElement>(".cm-image-widget-image")!;
    const move = (type: string, x: number, y: number) => {
      const target = type === "mousedown" ? image() : window;
      target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y }));
    };
    image().getBoundingClientRect = () => new DOMRect(0, 0, 400, 225);
    move("mousedown", 150, 100);
    move("mousemove", 154, 97);
    move("mouseup", 154, 97);
    expect(view.state.doc.toString()).toBe(doc);
    expect(view.dom.querySelector('[data-action="fit-image"]')).toBeNull();
    move("mousedown", 150, 100);
    move("mousemove", 172, 87);
    const position = image().style.objectPosition;
    expect(position.match(/clamp\(/g)).toHaveLength(2);
    move("mouseup", 172, 87);
    expect(view.state.doc.toString()).toBe('![Bay](photo.jpg "w=400 crop=cover ox=22 oy=-13")');
    expect(image().style.objectPosition).toBe(position);
  } finally {
    view.destroy();
  }
});

it("resizes an image by dragging its right edge and persists the width", () => {
  const host = document.createElement("div");
  document.body.append(host);
  const view = new EditorView({
    parent: host,
    state: EditorState.create({
      doc: "![image.png](attachments/image.png)",
      extensions: [imageWidgetPlugin(() => {})],
    }),
  });
  try {
    const image = host.querySelector<HTMLImageElement>(".cm-image-widget-image")!;
    image.getBoundingClientRect = () => new DOMRect(0, 0, 400, 200);
    const content = host.querySelector<HTMLElement>(".cm-content")!;
    content.getBoundingClientRect = () => new DOMRect(0, 0, 700, 500);

    image.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, clientX: 398, clientY: 100 }));
    window.dispatchEvent(new MouseEvent("mousemove", { clientX: 300, clientY: 100 }));
    window.dispatchEvent(new MouseEvent("mouseup", { clientX: 300, clientY: 100 }));

    expect(view.state.doc.toString()).toContain('"w=302"');
  } finally {
    view.destroy();
    host.remove();
  }
});

it("resizes an image with its handle without opening the lightbox", () => {
  const host = document.createElement("div");
  document.body.append(host);
  const openLightbox = vi.fn();
  const view = new EditorView({
    parent: host,
    state: EditorState.create({
      doc: '![image.png](attachments/image.png "w=400")',
      extensions: [imageWidgetPlugin(openLightbox)],
    }),
  });
  try {
    const content = host.querySelector<HTMLElement>(".cm-content")!;
    content.getBoundingClientRect = () => new DOMRect(0, 0, 700, 500);
    const handle = host.querySelector<HTMLButtonElement>(".cm-image-widget-resize")!;
    const image = host.querySelector<HTMLImageElement>(".cm-image-widget-image")!;
    image.getBoundingClientRect = () => new DOMRect(0, 0, 400, 200);

    handle.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, clientX: 100, clientY: 190 }));
    window.dispatchEvent(new MouseEvent("mousemove", { clientX: 150, clientY: 190 }));
    window.dispatchEvent(new MouseEvent("mouseup", { clientX: 150, clientY: 190 }));

    expect(view.state.doc.toString()).toContain('"w=450"');
    expect(openLightbox).not.toHaveBeenCalled();
    expect(host.querySelector<HTMLButtonElement>(".cm-image-widget-resize")).not.toBeNull();
  } finally {
    view.destroy();
    host.remove();
  }
});

it("adjusts image width with arrow keys on the resize handle", () => {
  const host = document.createElement("div");
  document.body.append(host);
  const view = new EditorView({
    parent: host,
    state: EditorState.create({
      doc: '![image.png](attachments/image.png "w=400")',
      extensions: [imageWidgetPlugin(() => {}), keymap.of(defaultKeymap)],
    }),
  });
  try {
    const content = host.querySelector<HTMLElement>(".cm-content")!;
    content.getBoundingClientRect = () => new DOMRect(0, 0, 700, 500);
    const handle = host.querySelector<HTMLButtonElement>(".cm-image-widget-resize")!;
    handle.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
    expect(view.state.doc.toString()).toContain('"w=410"');
    host.querySelector<HTMLButtonElement>(".cm-image-widget-resize")!.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true }),
    );
    expect(view.state.doc.toString()).toContain('"w=400"');
  } finally {
    view.destroy();
    host.remove();
  }
});

it("renders an existing image in the full Markdown editor", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const content = `# Guide\n\n![image.png](data:image/png;base64,${"A".repeat(1_000_000)})`;
  await act(async () => root.render(React.createElement(Editor, {
    tabs: [{ id: "note", path: "Guide.md", name: "Guide", isModified: false }],
    activeTabId: "note",
    content,
    viewMode: "editor",
    onAdjustFontSize: vi.fn(),
    onTabSelect: vi.fn(),
    onTabClose: vi.fn(),
    onContentChange: vi.fn(),
    onViewModeChange: vi.fn(),
    onLinkClick: vi.fn(),
  })));
  expect(host.querySelector(".cm-image-widget-image")).not.toBeNull();
  await act(async () => root.unmount());
});

it("inserts one attachment link for one image paste", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const onImagePaste = vi.fn(async () => "attachments/image.png");
  let view: EditorView | null = null;
  await act(async () => root.render(React.createElement(Editor, {
    tabs: [{ id: "note", path: "Guide.md", name: "Guide", isModified: false }],
    activeTabId: "note",
    content: "# Guide\n",
    viewMode: "editor",
    onAdjustFontSize: vi.fn(),
    onTabSelect: vi.fn(),
    onTabClose: vi.fn(),
    onContentChange: vi.fn(),
    onViewModeChange: vi.fn(),
    onLinkClick: vi.fn(),
    onImagePaste,
    onEditorViewReady: current => { view = current; },
  })));
  const file = new File([new Uint8Array([1, 2, 3])], "image.png", { type: "image/png" });
  const paste = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(paste, "clipboardData", { value: { items: [{ type: "image/png", getAsFile: () => file }] } });
  await act(async () => {
    host.querySelector(".cm-content")?.dispatchEvent(paste);
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  expect(paste.defaultPrevented).toBe(true);
  expect(onImagePaste).toHaveBeenCalledTimes(1);
  expect((view as EditorView | null)?.state.doc.toString().match(/!\[image\.png\]\(attachments\/image\.png\)/g)).toHaveLength(1);
  expect(host.querySelector<HTMLImageElement>(".cm-image-widget-image")?.getAttribute("src")).toContain("attachments/image.png");
  await act(async () => root.unmount());
});

it("keeps image DOM stable during edits, avoids mousemove reflows, and shortens long URLs", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  let view: EditorView | null = null;
  const longUrl = "https://cdn.example.com/very/long/nested/asset/folder/name/diagram-v2.png?sig=1234567890";
  const content = `Intro\n\n![shot](attachments/my screenshot.png)\n\nSee ${longUrl}\n`;
  try {
    await act(async () => root.render(React.createElement(Editor, {
      tabs: [{ id: "img-perf", path: "img-perf.md", name: "Perf", isModified: false }],
      activeTabId: "img-perf",
      content,
      viewMode: "editor",
      onAdjustFontSize: vi.fn(),
      onTabSelect: vi.fn(),
      onTabClose: vi.fn(),
      onContentChange: vi.fn(),
      onViewModeChange: vi.fn(),
      onLinkClick: vi.fn(),
      onEditorViewReady: current => { view = current; },
    })));
    const img = host.querySelector<HTMLImageElement>(".cm-image-widget-image")!;
    expect(img).not.toBeNull();
    expect(img.getAttribute("src")).toContain("my%20screenshot.png");
    expect(host.querySelector(".cm-image-widget-src")?.getAttribute("title")).toBe("attachments/my screenshot.png");

    const rectSpy = vi.spyOn(img, "getBoundingClientRect");
    img.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: 50, clientY: 50 }));
    expect(rectSpy).not.toHaveBeenCalled();

    const shortChip = host.querySelector<HTMLElement>(".cm-live-short-url");
    expect(shortChip).not.toBeNull();
    expect(shortChip?.getAttribute("title")).toBe(longUrl);
    expect((shortChip?.textContent || "").length).toBeLessThan(longUrl.length);

    await act(async () => {
      view!.dispatch({ changes: { from: 0, to: 0, insert: "Prefix " } });
    });
    expect(host.querySelector(".cm-image-widget-image")).toBe(img);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
