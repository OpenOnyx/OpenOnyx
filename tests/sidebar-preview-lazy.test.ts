// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { Sidebar } from "../src/components/layout/Sidebar";
import { getAPI } from "../src/utils/api";
import type { FileEntry } from "../src/types";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("Sidebar lazy note previews", () => {
  it("does not leak inline visibility: visible on folder chevrons or read files while closed", async () => {
    const api = getAPI();
    const readSpy = vi.spyOn(api, "readFile").mockResolvedValue("# Note\nBody content");
    const fileTree: FileEntry[] = [
      {
        name: "Folder",
        path: "Folder",
        isDirectory: true,
        children: [
          { name: "Sub", path: "Folder/Sub", isDirectory: true, children: [] },
        ],
      },
      { name: "Alpha.md", path: "Alpha.md", isDirectory: false, extension: ".md", modifiedAt: Date.now() },
      { name: "Beta.md", path: "Beta.md", isDirectory: false, extension: ".md", modifiedAt: Date.now() },
    ];

    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    try {
      localStorage.setItem("openonyx.studio.library-view", JSON.stringify("cards"));
      await act(async () => {
        root.render(
          React.createElement(Sidebar, {
            visible: true,
            isOpen: false,
            fileTree,
            activeFilePath: null,
            starredNotes: [],
            onFileSelect: vi.fn(),
            onNewNote: vi.fn(),
            onNewFolder: vi.fn(),
            onDeleteFile: vi.fn(),
            onRenameFile: vi.fn(),
            onMoveFile: vi.fn(),
            onRefresh: vi.fn(),
            onToggleStar: vi.fn(),
            onCollapse: vi.fn(),
          }),
        );
      });
      expect(readSpy).not.toHaveBeenCalled();
      const visibleOverrides = Array.from(host.querySelectorAll<HTMLElement>("*"))
        .filter((el) => el.style.visibility === "visible");
      expect(visibleOverrides).toHaveLength(0);

      await act(async () => {
        root.render(
          React.createElement(Sidebar, {
            visible: true,
            isOpen: true,
            fileTree,
            activeFilePath: null,
            starredNotes: [],
            onFileSelect: vi.fn(),
            onNewNote: vi.fn(),
            onNewFolder: vi.fn(),
            onDeleteFile: vi.fn(),
            onRenameFile: vi.fn(),
            onMoveFile: vi.fn(),
            onRefresh: vi.fn(),
            onToggleStar: vi.fn(),
            onCollapse: vi.fn(),
          }),
        );
      });
      // Still showing the folder view initially, so card snippets should not be fetched yet.
      expect(readSpy).not.toHaveBeenCalled();

      const rootBtn = host.querySelector<HTMLButtonElement>('[data-sidebar-folder-path=""]');
      expect(rootBtn).not.toBeNull();
      await act(async () => {
        rootBtn!.click();
      });
      expect(readSpy).toHaveBeenCalledTimes(2);
    } finally {
      localStorage.removeItem("openonyx.studio.library-view");
      readSpy.mockRestore();
      act(() => root.unmount());
      host.remove();
    }
  });
});
