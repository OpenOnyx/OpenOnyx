// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { TitleBar } from "../src/components/layout/TitleBar";

vi.mock("../src/components/layout/TabPreviewCard", () => ({ TabPreviewCard: () => null }));
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const tabs = [
  { id: "fri", path: "Fieldwork/2026-09-18.md", name: "2026-09-18", isModified: false },
  { id: "thu", path: "Fieldwork/2026-09-17.md", name: "2026-09-17", isModified: false },
  { id: "field", path: "Fieldwork/Logbook.md", name: "Logbook", isModified: true },
  { id: "proof", path: "Studio/Logbook.md", name: "Logbook", isModified: false, groupId: "prints" },
];
const group = {
  id: "prints", name: "Prints", vault_path: "/Tides", color: "#188038",
  created_at: "", updated_at: "", auto_save_enabled: false, layout_state: null,
};
let root: Root;
let host: HTMLDivElement;
const options = () => [...document.querySelectorAll<HTMLElement>('[role="option"]')];

function mount() {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const onTabSelect = vi.fn();
  const onCloseTabs = vi.fn();
  const onReopenTab = vi.fn();
  const onToggleGroupCollapse = vi.fn();
  act(() => root.render(React.createElement(TitleBar, {
    theme: "onyx", tabs, activeTabId: "fri", groups: [group], collapsedGroupIds: new Set([group.id]),
    onTabSelect, onToggleGroupCollapse, onCloseTabs, onReopenTab,
  })));
  const button = host.querySelector<HTMLButtonElement>('[aria-label="Find an open tab, 4 open"]')!;
  function open() {
    act(() => button.click());
    return document.querySelector<HTMLInputElement>('[role="combobox"]')!;
  }
  return { button, open, onTabSelect, onToggleGroupCollapse, onCloseTabs, onReopenTab };
}

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function search(input: HTMLInputElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function press(input: HTMLInputElement, key: string) {
  act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
}

it("shortens dates in the strip and moves the weekday on activation while retaining accessible paths", () => {
  const { onTabSelect } = mount();
  const fri = host.querySelector<HTMLElement>('[data-tab-id="fri"]')!;
  const thu = host.querySelector<HTMLElement>('[data-tab-id="thu"]')!;
  const title = (tab: HTMLElement) => tab.querySelector(".studio-tab-title")!.textContent;
  expect(title(fri)).toBe("Fri, Sep 18");
  expect(title(thu)).toBe("Sep 17");
  expect(fri.getAttribute("aria-label")).toContain("Fieldwork/2026-09-18.md");
  act(() => thu.click());
  expect(onTabSelect.mock.calls).toEqual([["thu"]]);
  expect(title(thu)).toBe("Thu, Sep 17");
  expect(title(fri)).toBe("Sep 18");
});

it("filters dates, wraps the highlighted option without switching and opens it once on Enter", () => {
  const { button, open, onTabSelect } = mount();
  const input = open();
  expect(button.getAttribute("aria-expanded")).toBe("true");
  expect(document.activeElement).toBe(input);
  expect(document.getElementById(input.getAttribute("aria-controls")!)?.getAttribute("role")).toBe("listbox");
  search(input, "SEP fieldwork");
  const [first, second] = options();
  expect(options()).toHaveLength(2);
  expect(input.getAttribute("aria-activedescendant")).toBe(first.id);
  press(input, "ArrowUp");
  expect(input.getAttribute("aria-activedescendant")).toBe(second.id);
  expect(second.getAttribute("aria-selected")).toBe("true");
  press(input, "ArrowDown");
  expect(input.getAttribute("aria-activedescendant")).toBe(first.id);
  expect(onTabSelect).not.toHaveBeenCalled();
  search(input, "2026-09-17");
  expect(options()).toHaveLength(1);
  press(input, "Enter");
  expect(onTabSelect.mock.calls).toEqual([["thu"]]);
  expect(button.getAttribute("aria-expanded")).toBe("false");
});

it("includes collapsed tabs in the total and expands only the requested duplicate on activation", () => {
  const { open, onTabSelect, onToggleGroupCollapse } = mount();
  expect(host.querySelector('[data-tab-id="proof"]')).toBeNull();
  const input = open();
  expect(options()).toHaveLength(4);
  search(input, "Logbook");
  expect(options()).toHaveLength(2);
  search(input, "Studio/Logbook.md");
  expect(options()).toHaveLength(1);
  expect(onToggleGroupCollapse).not.toHaveBeenCalled();
  act(() => options()[0].click());
  expect(onToggleGroupCollapse.mock.calls).toEqual([[group.id]]);
  expect(onTabSelect.mock.calls).toEqual([["proof"]]);
});

it("ignores Enter with no matches, restores focus on Escape and dismisses on outside pointerdown", () => {
  const { button, open, onTabSelect } = mount();
  const input = open();
  search(input, "missing");
  expect(options()).toHaveLength(0);
  expect(input.hasAttribute("aria-activedescendant")).toBe(false);
  press(input, "Enter");
  expect(document.activeElement).toBe(input);
  press(input, "Escape");
  expect(document.activeElement).toBe(button);
  expect(open().value).toBe("");
  act(() => { document.body.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })); });
  expect(button.getAttribute("aria-expanded")).toBe("false");
  expect(onTabSelect).not.toHaveBeenCalled();
});

it("reveals and focuses the current result without reopening it or stealing focus on a later resize", () => {
  let resize!: () => void;
  vi.stubGlobal("ResizeObserver", class {
    constructor(listener: () => void) { resize = listener; }
    observe() {}
    disconnect() {}
  });
  const { button, open, onTabSelect } = mount();
  const rail = host.querySelector<HTMLElement>('[role="tablist"]')!;
  const active = host.querySelector<HTMLElement>('[data-tab-id="fri"]')!;
  Object.defineProperty(rail, "clientWidth", { value: 400 });
  rail.scrollLeft = 650;
  press(open(), "Enter");
  expect(rail.scrollLeft).toBe(0);
  expect(document.activeElement).toBe(active);
  expect(onTabSelect).not.toHaveBeenCalled();
  button.focus();
  rail.scrollLeft = 80;
  resize();
  expect(rail.scrollLeft).toBe(0);
  expect(document.activeElement).toBe(button);
});

it("keeps the optional vertical list open across selection and editor clicks until dismissed", () => {
  const { open, button, onTabSelect } = mount();
  const input = open();
  const pin = host.querySelector<HTMLButtonElement>('[aria-label="Keep tab list open"]')!;
  act(() => pin.click());
  expect(pin.getAttribute("aria-pressed")).toBe("true");
  search(input, "Logbook");
  expect(options().map(option => option.querySelector("span > span")?.textContent)).toEqual(
    expect.arrayContaining(["Studio / Logbook", "Fieldwork / Logbook"]),
  );
  search(input, "2026-09-17");
  press(input, "Enter");
  expect(onTabSelect.mock.calls).toEqual([["thu"]]);
  expect(options()).toHaveLength(4);
  act(() => { document.body.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })); });
  expect(button.getAttribute("aria-expanded")).toBe("true");
  act(() => host.querySelector<HTMLButtonElement>('[aria-label="Close tab list"]')!.click());
  expect(button.getAttribute("aria-expanded")).toBe("false");
  expect(document.activeElement).toBe(button);
});

it("moves a pin to the front and preserves pinned, hidden and unsaved tabs during batch actions", () => {
  const { onCloseTabs, onReopenTab } = mount();
  const tab = (id: string) => host.querySelector<HTMLElement>('[data-tab-id="' + id + '"]')!;
  const menu = (id: string) => {
    act(() => { tab(id).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
  };
  const item = (text: string) => [...host.querySelectorAll<HTMLButtonElement>(".studio-tab-menu button")]
    .find(button => button.textContent?.trim().startsWith(text))!;
  expect(tab("field").querySelector(".studio-tab-icon .studio-tab-unsaved")).toBeTruthy();
  expect(tab("field").getAttribute("aria-description")).toContain("Unsaved");
  menu("thu");
  act(() => item("Pin tab").click());
  expect(host.querySelector('[role="tab"]')).toBe(tab("thu"));
  menu("fri");
  expect(item("Close others").disabled).toBe(true);
  expect(item("Close to the right").disabled).toBe(true);
  act(() => item("Reopen closed tab").click());
  expect(onReopenTab).toHaveBeenCalledOnce();
  menu("thu");
  act(() => item("Close to the right").click());
  expect(onCloseTabs.mock.calls).toEqual([[["fri"], "thu"]]);
  menu("thu");
  act(() => item("Unpin tab").click());
  menu("field");
  act(() => item("Close others").click());
  expect(onCloseTabs.mock.calls[1]).toEqual([["fri", "thu"], "field"]);
});

it("offers tab actions through Shift+F10 and returns keyboard focus on Escape", () => {
  mount();
  const active = host.querySelector<HTMLElement>('[data-tab-id="fri"]')!;
  act(() => {
    active.dispatchEvent(new KeyboardEvent("keydown", { key: "F10", shiftKey: true, bubbles: true, cancelable: true }));
  });
  expect(document.activeElement?.textContent).toContain("Pin tab");
  act(() => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(document.activeElement).toBe(active);
  expect(host.querySelector(".studio-tab-menu")).toBeNull();
});
