// @vitest-environment jsdom
import { EditorView } from "@codemirror/view";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { imageWidgetPlugin } from "../src/components/editor/Editor";
import { MarkdownPreview } from "../src/components/editor/MarkdownPreview";
import { ImageViewer } from "../src/components/editor/ImageViewer";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const doc = "![Bay](bay.jpg)\n\n![Harbour](bay.jpg)\n\n![Beach](beach.jpg)";

it("opens the chosen occurrence from the editor keyboard with the complete gallery and leaves Markdown intact", () => {
  const open = vi.fn();
  const view = new EditorView({ parent: document.body, doc, extensions: imageWidgetPlugin(open) });
  try {
    const image = view.dom.querySelectorAll<HTMLImageElement>(".cm-image-widget-image")[1];
    image.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(open).toHaveBeenCalledOnce();
    expect(open.mock.calls[0][2].items.map((item: {alt: string}) => item.alt)).toEqual(["Bay", "Harbour", "Beach"]);
    expect(open.mock.calls[0][2].index).toBe(1);
    expect(view.state.doc.toString()).toBe(doc);
  } finally { view.destroy(); }
});

it("navigates a preview gallery, resets zoom across images, handles missing images and returns focus", async () => {
  const host = document.createElement("div");
  const overlay = document.createElement("div");
  document.body.append(host, overlay);
  const preview = createRoot(host);
  const viewer = createRoot(overlay);
  const open = vi.fn(), onClose = vi.fn();
  const key = (node: Element, key: string) => act(async () => {
    node.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });
  Object.assign(HTMLDialogElement.prototype, {
    showModal() { this.open = true; },
    close() { this.open = false; },
  });
  try {
    await act(async () => preview.render(createElement(MarkdownPreview, { content: doc, onImageClick: open, onLinkClick: vi.fn() })));
    const opener = host.querySelectorAll<HTMLImageElement>("img[data-preview-image]")[1];
    await key(opener, " ");
    const gallery = open.mock.calls[0][2];
    expect(gallery.index).toBe(1);
    await act(async () => viewer.render(createElement(ImageViewer, { gallery, onClose })));
    const dialog = overlay.querySelector("dialog")!;
    const image = () => dialog.querySelector("img")!;
    expect(image().alt).toBe("Harbour");
    await key(dialog, "+");
    expect(image().style.transform).toContain("scale(1.25)");
    await key(dialog, "ArrowRight");
    expect(image().alt).toBe("Beach");
    expect(image().style.transform).toContain("scale(1)");
    await act(async () => { image().dispatchEvent(new Event("error")); });
    expect(dialog.querySelector('[role="status"]')).toBeTruthy();
    await key(dialog, "ArrowRight");
    expect(image().alt).toBe("Bay");
    await key(dialog, "ArrowLeft");
    expect(image().alt).toBe("Beach");
    await key(dialog, "Escape");
    expect(onClose).toHaveBeenCalledOnce();
    await act(async () => viewer.render(null));
    expect(document.activeElement).toBe(opener);
  } finally {
    await act(async () => { viewer.unmount(); preview.unmount(); });
    Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
    Reflect.deleteProperty(HTMLDialogElement.prototype, "close");
    host.remove();
    overlay.remove();
  }
});
