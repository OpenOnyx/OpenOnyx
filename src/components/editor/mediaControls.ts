import { ArrowUpRight, File, FileText, FolderSearch, SlidersHorizontal, createElement } from "lucide";
import { assetKind, assetPath, type ImageAlignment, type MediaEdit } from "./mediaSource";
import "./mediaControls.css";

export interface MediaRequest {
  operation: "open" | "reveal" | "edit";
  source: string;
  opener: HTMLButtonElement;
  caption?: string;
  alignment?: ImageAlignment;
  commit?: (changes: MediaEdit) => boolean;
}

export function requestMedia(request: MediaRequest) {
  request.opener.dispatchEvent(new CustomEvent("studio:media-action", { bubbles: true, detail: request }));
}

function button(label: string, icon: typeof File, action: string) {
  const control = document.createElement("button");
  control.type = "button";
  control.title = label;
  control.dataset.action = action;
  control.setAttribute("aria-label", label);
  control.append(createElement(icon, { width: 16, height: 16, "aria-hidden": "true" }));
  return control;
}

export function mediaActions(source: string, edit?: (button: HTMLButtonElement) => void) {
  const actions = document.createElement("span");
  actions.className = "note-media-actions";
  if (edit) {
    const options = button("Image options", SlidersHorizontal, "media-options");
    options.setAttribute("aria-haspopup", "dialog");
    options.onclick = () => edit(options);
    actions.append(options);
  }
  if (assetPath(source)) {
    const open = button("Open original", ArrowUpRight, "media-open");
    const reveal = button("Reveal in Library", FolderSearch, "media-reveal");
    open.onclick = () => requestMedia({ operation: "open", source, opener: open });
    reveal.onclick = () => requestMedia({ operation: "reveal", source, opener: reveal });
    actions.append(open, reveal);
  }
  actions.addEventListener("keydown", e => e.stopPropagation());
  return actions;
}

export function attachmentCard(path: string, title: string) {
  const card = document.createElement("span");
  card.className = "note-attachment";
  card.setAttribute("role", "group");
  const pdf = assetKind(path) === "pdf";
  card.dataset.kind = pdf ? "pdf" : "file";
  const icon = createElement(pdf ? FileText : File, { width: 20, height: 20, "aria-hidden": "true" });
  const text = document.createElement("span");
  const name = document.createElement("strong");
  const detail = document.createElement("small");
  const filename = path.split("/").pop()!;
  const extension = filename.split(".").pop()!.toUpperCase();
  name.textContent = title || filename;
  detail.textContent = title && title !== filename ? extension + " · " + filename : extension + " attachment";
  text.append(name, detail);
  card.append(icon, text, mediaActions(path));
  return card;
}

// Every attribute is encoded before it enters Markdown/HTML and decoded into
// text nodes after sanitization. The original files aren't embedded or fetched.
export function previewAttachment(path: string, label: string) {
  return '<span data-media-file="' + encodeURIComponent(path) + '" data-media-label="' +
    encodeURIComponent(label) + '"></span>';
}

function decode(value?: string) {
  try { return decodeURIComponent(value || ""); } catch { return ""; }
}

export function enhancePreviewMedia(root: HTMLElement) {
  for (const item of root.querySelectorAll<HTMLElement>("span[data-media-label][data-media-file]")) {
    const path = assetPath(decode(item.dataset.mediaFile));
    if (path && assetKind(path) !== "image") {
      const card = attachmentCard(path, decode(item.dataset.mediaLabel));
      if (!root.closest(".editor-preview-scroller")) card.querySelector(".note-media-actions")?.remove();
      item.replaceWith(card);
    }
  }
  for (const image of root.querySelectorAll<HTMLImageElement>("img[data-media-align]")) {
    if (image.closest("a,button,.note-media-figure,table,.embed-container")) continue;
    const path = assetPath(decode(image.dataset.mediaFile));
    if (!path && !image.dataset.mediaCaption && image.dataset.mediaAlign === "left") continue;
    const frame = document.createElement("span");
    frame.className = "note-media-figure";
    frame.dataset.align = image.dataset.mediaAlign;
    image.replaceWith(frame);
    frame.append(image);
    if (path && root.closest(".editor-preview-scroller")) frame.append(mediaActions(path));
    if (image.dataset.mediaCaption) frame.append(captionElement(decode(image.dataset.mediaCaption)));
  }
}

export function captionElement(value: string) {
  const caption = document.createElement("span");
  caption.className = "note-media-caption";
  caption.textContent = value;
  return caption;
}
