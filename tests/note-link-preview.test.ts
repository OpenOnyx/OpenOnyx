// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { LinkPreview, previewExcerpt, previewNote } from "../src/components/panels/LinkPreview";

const readFile = vi.hoisted(() => vi.fn());
vi.mock("../src/utils/api", () => ({ getAPI: () => ({ readFile }) }));

const notes = [
  { name: "Tides", path: "Other/Tides.md" },
  { name: "Tides", path: "Bay/Tides.md" },
  { name: "Sea", path: "Sea.md" },
];

it("resolves local notes, paths and aliases without accepting arbitrary URLs or file paths", () => {
  expect(previewNote(notes, "Bay/Log.md", "Tides")).toBe(notes[1]);
  expect(previewNote(notes, "Bay/Log.md", "../Other/Tides.md")).toBe(notes[0]);
  expect(previewNote(notes, "Log.md", "Bay%2FTides")).toBe(notes[1]);
  for (const path of ["../Tides", "file:///Tides.md", "https://example.com/Sea.md", "%zz", "Absent"]) {
    expect(previewNote(notes, "Log.md", path)).toBeUndefined();
  }
  expect(previewExcerpt("---\ntags: internal\n---\n# Sea\nText [[Water|alias]]")).toBe("Text alias");
  expect(previewExcerpt("# Log\nIntro\n## Low water\n**Reef**", "Low water")).toBe("Reef");
});

it("reads only on sustained hover or link focus, and rejects stale reads across links", async () => {
  vi.useFakeTimers();
  const host = document.createElement("div");
  document.body.append(host);
  const app = document.createElement("div");
  const root = createRoot(app);
  const onOpen = vi.fn();
  const reactivateSource = vi.fn();
  host.innerHTML = '<div class="cm-content"><span class="cm-live-wikilink" data-link="Tides#Reef|A">A</span></div>' +
    '<div class="markdown-preview"><a class="wiki-link" data-link="Sea" href="#">Sea</a></div>';
  const [first, second] = [host.querySelector("span")!, host.querySelector("a")!];
  const preview = () => document.querySelector<HTMLButtonElement>(".note-link-peek");
  let complete!: (value: string) => void;
  readFile.mockImplementationOnce(() => new Promise<string>(resolve => { complete = resolve; }))
    .mockResolvedValueOnce("# Sea\nFresh <img src=x>");
  try {
    await act(async () => root.render(React.createElement("div", { onClick: reactivateSource },
      React.createElement(LinkPreview, {
        host: { current: host }, notes, path: "Bay/Log.md", editing: true, reading: true, onOpen,
      }))));
    first.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    first.dispatchEvent(new MouseEvent("mouseout", { bubbles: true }));
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    expect(readFile).not.toHaveBeenCalled();
    first.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    await act(async () => { await vi.advanceTimersByTimeAsync(400); });
    expect(readFile).toHaveBeenCalledWith("Bay/Tides.md");
    expect(preview()?.textContent).toContain("Reef");
    await act(async () => { second.focus(); await vi.advanceTimersByTimeAsync(1); });
    await act(async () => complete("Old"));
    expect(preview()?.textContent).toContain("Fresh");
    expect(preview()?.querySelector("img")).toBeNull();
    const clickAction = (text: string) => act(async () => {
      Array.from(document.querySelectorAll<HTMLButtonElement>(".note-link-actions button"))
        .find(button => button.textContent === text)!.click();
    });
    await clickAction("Pin preview");
    await act(async () => { host.dispatchEvent(new Event("scroll")); });
    expect(document.querySelector(".note-link-card.pinned")?.textContent).toContain("Fresh");
    const beside = vi.fn();
    document.addEventListener("studio:open-beside", beside, { once: true });
    await clickAction("Open beside");
    expect(beside.mock.calls[0][0].detail.path).toBe("Sea.md");
    expect(onOpen).not.toHaveBeenCalled();
    await act(async () => {
      second.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
      await vi.advanceTimersByTimeAsync(400);
    });
    await act(async () => preview()?.click());
    expect(onOpen).toHaveBeenCalledWith("Sea.md", undefined);
    expect(reactivateSource).not.toHaveBeenCalled();
    expect(preview()).toBeNull();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.useRealTimers();
  }
});
