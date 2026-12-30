// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { FileEntry } from "../src/types";
import { Sidebar } from "../src/components/layout/Sidebar";

const apiMock = vi.hoisted(() => ({ startFileDrag: vi.fn(), showItemInFolder: vi.fn(async () => {}) }));
vi.mock("../src/utils/api", () => ({ getAPI: () => ({ readFile: () => Promise.resolve("# Binary and Data Representation"), ...apiMock }) }));
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const notePath = "Engineers/Foundations/Binary and Data Representation.md";
const entry = (name: string, path: string, isDirectory: boolean, children?: FileEntry[]): FileEntry => ({
  name, path, absolutePath: path, isDirectory, extension: isDirectory ? "" : ".md", children, modifiedAt: 0, size: 0,
});
const fileTree = [entry("Engineers", "Engineers", true, [
  entry("Foundations", "Engineers/Foundations", true, [entry("Binary and Data Representation.md", notePath, false)]),
])];

it("reveals the active note inside its folder and keeps Library actions discoverable", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const dragHeading = vi.fn();
  const heading = document.createElement("span");
  document.body.append(heading);
  const root = createRoot(container);
  const reveal = vi.fn();
  const upload = vi.fn();
  const handled = vi.fn();
  const frames: FrameRequestCallback[] = [];
  const oldFrame = window.requestAnimationFrame;
  const oldCancel = window.cancelAnimationFrame;
  const oldScroll = HTMLElement.prototype.scrollIntoView;
  const scrolled = vi.fn();
  window.requestAnimationFrame = callback => { frames.push(callback); return frames.length; };
  window.cancelAnimationFrame = vi.fn();
  HTMLElement.prototype.scrollIntoView = scrolled;
  const props = {
    headingRef: { current: heading }, onHeadingPointerDown: dragHeading, visible: true,
    fileTree,
    activeFilePath: notePath,
    starredNotes: [],
    onFileSelect: vi.fn(), onNewNote: vi.fn(), onNewFolder: vi.fn(),
    onDeleteFile: vi.fn(), onRenameFile: vi.fn(), onMoveFile: vi.fn(),
    onRefresh: vi.fn(), onToggleStar: vi.fn(), onCollapse: vi.fn(),
    vaultPath: "/vault/Engineers", onRevealCurrentNote: reveal, onUploadFiles: upload,
    onRevealFolderHandled: handled,
  };
  try {
    localStorage.setItem("openonyx.studio.library-view", JSON.stringify("folders"));
    await act(async () => root.render(React.createElement(Sidebar, props)));
    expect(heading.textContent).toBe("Library");
    expect(heading.querySelector('[aria-label="Show file tree"]')).not.toBeNull();
    expect(container.querySelector('[aria-label="Reveal current note in Library"]')).toBeNull();
    act(() => container.querySelector<HTMLButtonElement>('[aria-label="Library options"]')!.click());
    const revealButton = container.querySelector<HTMLButtonElement>('[aria-label="Reveal current note in Library"]')!;
    expect(revealButton.title).toContain(notePath);
    expect(revealButton.getAttribute("role")).toBe("menuitem");
    act(() => revealButton.click());
    expect(reveal).toHaveBeenCalledWith(notePath);
    const uploadButton = container.querySelector<HTMLButtonElement>('[aria-label="Upload files"]')!;
    expect(uploadButton.previousElementSibling?.getAttribute("aria-label")).toBe("New folder");
    expect(uploadButton.nextElementSibling?.getAttribute("aria-label")).toBe("Library options");
    act(() => uploadButton.click());
    expect(upload).toHaveBeenCalledWith("Engineers/Foundations");
    expect(container.querySelector('[aria-label="New note"]')).not.toBeNull();
    expect(container.querySelector('[aria-label="New folder"]')).not.toBeNull();
    act(() => container.querySelector<HTMLButtonElement>('[aria-label="Library options"]')!.click());
    expect(Array.from(container.querySelectorAll('[role="menuitem"]'), item => item.textContent)).toContain("Refresh Library");
    expect(document.activeElement?.getAttribute("role")).toBe("menuitemradio");
    act(() => document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
    expect(document.activeElement?.textContent).toContain("File name (Z to A)");
    act(() => document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(container.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Library options");

    await act(async () => root.render(React.createElement(Sidebar, { ...props, revealFolderRequest: { path: "Engineers/Foundations", filePath: notePath, nonce: 1 } })));
    const card = container.querySelector<HTMLElement>(`[data-sidebar-note-path="${notePath}"]`);
    expect(card?.classList.contains("active")).toBe(true);
    act(() => card?.querySelector<HTMLButtonElement>(".studio-file-drag-handle")?.dispatchEvent(new Event("dragstart", { bubbles: true, cancelable: true })));
    expect(apiMock.startFileDrag).toHaveBeenCalledWith(notePath);
    act(() => frames.shift()?.(0));
    expect(scrolled).toHaveBeenCalled();
    expect(handled).toHaveBeenCalledTimes(1);
    expect(heading.textContent).toBe("Foundations");
    expect(heading.querySelector("span[title]")?.getAttribute("title")).toBe("Engineers/Foundations");
    expect(card?.querySelector('button[aria-current="page"]')?.getAttribute("title")).toBe("Binary and Data Representation");
    const back = () => heading.querySelector<HTMLButtonElement>('[aria-label="Back to folders"]')!;
    expect(back().title).toBe("Back to folders");
    expect(container.querySelector(".nn-compact-header")).toBeNull();
    back().dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    expect(dragHeading).not.toHaveBeenCalled();
    heading.querySelector("span[title]")!.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    expect(dragHeading).toHaveBeenCalledTimes(1);
    act(() => back().click());
    expect(heading.textContent).toBe("Library");
    expect(back()).toBeNull();
    act(() => container.querySelector<HTMLButtonElement>('[data-sidebar-folder-path=""]')!.click());
    expect(heading.textContent).toBe("Library");
    expect(back().title).toBe("Back to folders");
    expect(document.activeElement).toBe(back());
    expect(container.querySelector(".onyx-quick-search button")).toBeNull();
    act(() => back().click());
    expect(container.querySelector(".nn-folders-pane")).not.toBeNull();
    expect(document.activeElement).toBe(container.querySelector('[data-sidebar-folder-path=""]'));
  } finally {
    localStorage.removeItem("openonyx.studio.library-view");
    act(() => root.unmount());
    container.remove();
    heading.remove();
    window.requestAnimationFrame = oldFrame;
    window.cancelAnimationFrame = oldCancel;
    HTMLElement.prototype.scrollIntoView = oldScroll;
  }
});
