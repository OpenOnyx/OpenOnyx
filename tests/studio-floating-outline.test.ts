// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { clampPanelGeometry, useFloatingPanel } from "../src/hooks/useFloatingPanel";
import { OutlinePane } from "../src/components/panels/OutlinePane";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("floating panel geometry", () => {
  it("keeps restored panels usable after the window shrinks", () => {
    expect(clampPanelGeometry({ x: 1450, y: 810, width: 410, height: 460 }, 760, 680)).toEqual({ x: 338, y: 160, width: 410, height: 460 });
    const tiny = clampPanelGeometry({ x: -10, y: -10, width: 600, height: 600 }, 320, 300);
    expect(tiny).toEqual({ x: 12, y: 62, width: 296, height: 178 });
  });
});

describe("automatic note outline", () => {
  it("updates with headings, excludes fenced examples, and follows the reading position", () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const go = vi.fn();
    act(() => root.render(React.createElement(OutlinePane, { compact: true, visible: true, documentPath: "one.md", content: "# Note\n## First\n### Detail\n```md\n## Fake\n```\n## Second", onHeadingClick: go })));
    const buttons = [...container.querySelectorAll<HTMLButtonElement>("button")];
    expect(buttons.map(button => button.textContent)).toEqual(["Note", "First", "Detail", "Second"]);
    expect(buttons.map(button => button.dataset.depth)).toEqual(["0", "1", "2", "1"]);
    expect(buttons.every(button => !button.title && !button.style.paddingLeft)).toBe(true);
    expect(buttons.map(button => button.tabIndex)).toEqual([0, -1, -1, -1]);
    act(() => document.dispatchEvent(new CustomEvent("editor:scroll-line", { detail: { path: "one.md", line: 7 } })));
    expect(container.querySelector('[aria-current="location"]')?.textContent).toBe("Second");
    act(() => document.dispatchEvent(new CustomEvent("editor:scroll-line", { detail: { path: "other.md", line: 1 } })));
    expect(container.querySelector('[aria-current="location"]')?.textContent).toBe("Second");
    expect(buttons.map(button => button.tabIndex)).toEqual([-1, -1, -1, 0]);
    act(() => buttons[1].click());
    expect(go).toHaveBeenCalledWith(2);
    act(() => root.render(React.createElement(OutlinePane, { compact: true, visible: true, documentPath: "one.md", content: "# Updated\n## New section", onHeadingClick: go })));
    expect([...container.querySelectorAll("button")].map(button => button.textContent)).toEqual(["Updated", "New section"]);
    act(() => root.render(React.createElement(OutlinePane, { compact: true, visible: true, documentPath: "one.md", content: "Body without headings", onHeadingClick: go })));
    expect(container.querySelector("nav")).toBeNull();
    act(() => root.unmount());
    container.remove();
  });
});

it("previews one section at a time and navigates dense outlines without jumping on focus", () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const go = vi.fn();
  const content = Array.from({ length: 140 }, (_, index) =>
    "## Section " + index + "\n\nA **short** [example](file.md) for " + index).join("\n");
  try {
    act(() => root.render(React.createElement(OutlinePane, { compact: true, visible: true, content, onHeadingClick: go })));
    const buttons = host.querySelectorAll("button");
    const card = host.querySelector<HTMLElement>(".studio-outline-preview")!;
    const press = (key: string) => act(() => {
      document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    });
    expect(buttons).toHaveLength(140);
    expect(card.hidden).toBe(true);
    act(() => buttons[0].focus());
    press("End");
    expect(document.activeElement).toBe(buttons[139]);
    expect(card.querySelector("strong")?.textContent).toBe("Section 139");
    expect(card.querySelector("span")?.textContent).toBe("A short example for 139");
    press("ArrowUp");
    expect(card.querySelector("strong")?.textContent).toBe("Section 138");
    expect(go).not.toHaveBeenCalled();
    press("Escape");
    expect(card.hidden).toBe(true);
    press("Home");
    press("ArrowDown");
    act(() => buttons[1].click());
    expect(go).toHaveBeenCalledWith(4);
    expect(card.hidden).toBe(true);
    expect(host.querySelectorAll('[tabindex="0"]')).toHaveLength(1);
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});

function DraggableFixture({ id = "fixture" }: { id?: string }) {
  const panel = useFloatingPanel(id, "left");
  return React.createElement("div", { ref: panel.attach, className: "is-floating", style: { position: "fixed", left: panel.geometry.x, top: panel.geometry.y, width: panel.geometry.width, height: panel.geometry.height } },
    React.createElement("div", { className: "header", onPointerDown: panel.start }, "Move"),
    React.createElement("div", { className: "resize", onPointerDown: (event: React.PointerEvent<HTMLElement>) => panel.start(event, "se") }, "Resize"));
}

it("moves a floating panel without changing the document layout and restores saved geometry", () => {
  localStorage.clear();
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  act(() => root.render(React.createElement(DraggableFixture)));
  const panel = container.querySelector<HTMLElement>(".is-floating")!;
  act(() => container.querySelector<HTMLElement>(".header")!.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 10, clientY: 10 })));
  act(() => window.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: 110, clientY: 50 })));
  act(() => window.dispatchEvent(new MouseEvent("pointerup", { bubbles: true })));
  expect(panel.style.left).toBe("120px");
  expect(JSON.parse(localStorage.getItem("openonyx.studio.panel.fixture") || "null").x).toBe(120);
  act(() => root.unmount());
  const restored = createRoot(container);
  act(() => restored.render(React.createElement(DraggableFixture)));
  expect(container.querySelector<HTMLElement>(".is-floating")!.style.left).toBe("120px");
  act(() => restored.unmount());
  container.remove();
});

it("resizes a floating panel and clamps persisted geometry after a window resize", () => {
  localStorage.clear();
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  act(() => root.render(React.createElement(DraggableFixture)));
  const panel = container.querySelector<HTMLElement>(".is-floating")!;
  act(() => container.querySelector<HTMLElement>(".header")!.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 0, clientY: 100 })));
  act(() => window.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: 0, clientY: 0 })));
  act(() => window.dispatchEvent(new MouseEvent("pointerup", { bubbles: true })));
  act(() => container.querySelector<HTMLElement>(".resize")!.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 0, clientY: 0 })));
  act(() => window.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: 120, clientY: 80 })));
  act(() => window.dispatchEvent(new MouseEvent("pointerup", { bubbles: true })));
  expect(panel.style.width).toBe("460px");
  expect(panel.style.height).toBe("450px");
  const originalWidth = window.innerWidth;
  const originalHeight = window.innerHeight;
  try {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 360 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 400 });
    act(() => window.dispatchEvent(new Event("resize")));
    expect(panel.style.width).toBe("336px");
    expect(panel.style.height).toBe("278px");
    expect(JSON.parse(localStorage.getItem("openonyx.studio.panel.fixture") || "null").width).toBe(336);
  } finally {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: originalWidth });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: originalHeight });
    act(() => root.unmount());
    container.remove();
  }
});

it('coalesces pointer updates onto animation frames using GPU transforms and ends dragging on blur', () => {
  const frames = new Map<number, FrameRequestCallback>(); let next = 0;
  const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => { frames.set(++next, callback); return next; });
  const cancel = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(id => { frames.delete(id); });
  localStorage.clear();
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    act(() => root.render(React.createElement(DraggableFixture)));
    const panel = host.querySelector<HTMLElement>('.is-floating')!;
    act(() => host.querySelector('.header')!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 10, clientY: 10 })));
    expect(panel.classList.contains('is-dragging')).toBe(true);
    expect(document.documentElement.getAttribute('data-floating-panel-dragging')).toBe('true');
    act(() => {
      for (let i = 1; i <= 20; i++) window.dispatchEvent(new MouseEvent('pointermove', { clientX: 10 + i, clientY: 10 }));
    });
    expect(panel.style.left).toBe('20px');
    expect(frames.size).toBe(1);
    act(() => { for (const [id, callback] of [...frames]) { frames.delete(id); callback(7); } });
    // Moving keeps left/top untouched mid-drag and translates via GPU compositor transform.
    expect(panel.style.left).toBe('20px');
    expect(panel.style.transform).toBe('translate3d(20px, 0px, 0)');
    act(() => window.dispatchEvent(new MouseEvent('pointermove', { clientX: 50, clientY: 10 })));
    act(() => window.dispatchEvent(new Event('blur')));
    expect(panel.style.transform).toBe('');
    expect(panel.style.left).toBe('60px');
    expect(panel.classList.contains('is-dragging')).toBe(false);
    expect(document.documentElement.hasAttribute('data-floating-panel-dragging')).toBe(false);
    expect(frames.size).toBe(0);
    act(() => window.dispatchEvent(new MouseEvent('pointermove', { clientX: 200, clientY: 10 })));
    expect(panel.style.left).toBe('60px');
  } finally { act(() => root.unmount()); host.remove(); raf.mockRestore(); cancel.mockRestore(); }
});

it('keeps panels entirely inside a viewport smaller than their normal chrome margins', () => {
  for (const [width, height] of [[100, 80], [200, 150], [20, 20]]) {
    const panel = clampPanelGeometry({ x: 1000, y: 1000, width: 600, height: 600 }, width, height);
    expect(panel.x).toBeGreaterThanOrEqual(0); expect(panel.y).toBeGreaterThanOrEqual(0);
    expect(panel.x + panel.width).toBeLessThanOrEqual(width);
    expect(panel.y + panel.height).toBeLessThanOrEqual(height);
  }
});

it('does not rerender the outline when scrolling within or across headings', () => {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host); const commit = vi.fn();
  try {
    act(() => root.render(React.createElement(React.Profiler, { id: 'outline', onRender: commit },
      React.createElement(OutlinePane, { visible: true, compact: true, documentPath: 'note.md', content: '# First\n' + 'paragraph\n'.repeat(50) + '## Second\nbody', onHeadingClick: vi.fn() }))));
    const initialCommits = commit.mock.calls.length;
    for (let line = 2; line < 40; line++) act(() => document.dispatchEvent(new CustomEvent('editor:scroll-line', { detail: { path: 'note.md', line } })));
    expect(commit).toHaveBeenCalledTimes(initialCommits);
    act(() => document.dispatchEvent(new CustomEvent('editor:scroll-line', { detail: { path: 'note.md', line: 53 } })));
    expect(commit).toHaveBeenCalledTimes(initialCommits);
    expect(host.querySelectorAll('[aria-current="location"]')).toHaveLength(1);
    expect(host.querySelector('[aria-current="location"]')?.textContent).toBe('Second');
  } finally { act(() => root.unmount()); host.remove(); }
});

it("restores the latest headings and reading position when the outline fits again", () => {
  let resize!: (entries: { contentRect: { width: number } }[]) => void;
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: typeof resize) { resize = callback; }
    observe() {}
    disconnect() {}
  });
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    act(() => root.render(React.createElement(OutlinePane, {
      compact: true, visible: true, documentPath: "one.md", content: "# Original", onHeadingClick: vi.fn(),
    })));
    act(() => resize([{ contentRect: { width: 1 } }]));
    expect(container.textContent).toBe("Original");
    act(() => resize([{ contentRect: { width: 0 } }]));
    act(() => {
      window.dispatchEvent(new CustomEvent("openonyx:note-content-changed", { detail: { path: "one.md", content: "# New\n## Second" } }));
      document.dispatchEvent(new CustomEvent("editor:scroll-line", { detail: { path: "one.md", line: 2 } }));
    });
    expect(container.querySelector("nav")).toBeNull();
    act(() => resize([{ contentRect: { width: 1 } }]));
    const current = container.querySelector<HTMLElement>("[aria-current]")!;
    expect(current.textContent).toBe("Second");
    const nav = container.querySelector("nav")!;
    Object.defineProperty(nav, "clientHeight", { value: 80 });
    Object.defineProperties(current, { offsetTop: { value: 115 }, offsetHeight: { value: 15 } });
    act(() => resize([{ contentRect: { width: 1 } }]));
    expect(nav.scrollTop).toBe(50);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it.each([["library", 312], ["fixture", 340]] as const)("uses and persists the default width for a new %s panel", (id, width) => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const preference = "openonyx.studio.panel." + id;
  localStorage.removeItem(preference);
  try {
    act(() => root.render(React.createElement(DraggableFixture, { id })));
    expect(container.querySelector<HTMLElement>(".is-floating")!.style.width).toBe(width + "px");
    expect(JSON.parse(localStorage.getItem(preference) || "null").width).toBe(width);
  } finally {
    act(() => root.unmount());
    localStorage.removeItem(preference);
  }
});

it("keeps a restored floating Library above the dock across compact and wide layouts", () => {
  const original = window.innerWidth;
  const container = document.createElement("div");
  const root = createRoot(container);
  const preference = "openonyx.studio.panel.library";
  try {
    localStorage.setItem(preference, JSON.stringify({ x: 20, y: 900, width: 340, height: 370 }));
    Object.defineProperty(window, "innerWidth", { value: 1440, configurable: true });
    act(() => root.render(React.createElement(DraggableFixture, { id: "library" })));
    const panel = container.querySelector<HTMLElement>(".is-floating")!;
    expect(panel.style.width).toBe("340px");
    const bottom = () => parseFloat(panel.style.top) + parseFloat(panel.style.height);
    expect(bottom()).toBe(window.innerHeight - 78);
    Object.defineProperty(window, "innerWidth", { value: 800, configurable: true });
    act(() => { window.dispatchEvent(new Event("resize")); });
    expect(bottom()).toBe(window.innerHeight - 106);
  } finally {
    act(() => root.unmount());
    Object.defineProperty(window, "innerWidth", { value: original, configurable: true });
    localStorage.removeItem(preference);
  }
});
