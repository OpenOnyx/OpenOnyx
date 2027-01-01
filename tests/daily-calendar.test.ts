// @vitest-environment jsdom
import React, { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { DailyCalendar } from "../src/components/modals/DailyCalendar";
import { DEFAULT_SETTINGS } from "../src/types/settings";
import { changeMonth, prepareDailyNote } from "../src/utils/dailyNote";

const day = new Date(2028, 1, 29, 12);
const settings = { ...DEFAULT_SETTINGS, dailyNoteLocation: "/Tides/Journal/",
  dailyNoteDateFormat: "DD-MM-YYYY", dailyNoteTemplate: "Templates/Day" };
const path = "Tides/Journal/29-02-2028.md";
function storage() {
  return {
    fileExists: vi.fn(async (_file: string) => false),
    readFile: vi.fn(async (_file: string) => "# Fieldwork\n"),
    createFile: vi.fn(async (_file: string, _text?: string) => {}),
  };
}
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("clamps month navigation and keeps local dates at year and leap boundaries", () => {
  expect(changeMonth(new Date(2028, 0, 31), 1)).toEqual(day);
  expect(changeMonth(new Date(2028, 0, 1), -1)).toEqual(new Date(2027, 11, 1, 12));
  expect(changeMonth(day, 12)).toEqual(new Date(2029, 1, 28, 12));
});

it("marks the configured note and keeps mouse and keyboard browsing free of writes", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  vi.setSystemTime(day);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const onClose = vi.fn();
  const onOpen = vi.fn(async (_day: Date, _create: boolean) => {});
  const button = (selector: string) => host.querySelector<HTMLButtonElement>(selector)!;
  const click = (selector: string) => act(() => button(selector).click());
  try {
    act(() => root.render(h(DailyCalendar, { notes: [{ path }], settings, onOpen, onClose })));
    expect(button("[data-has-note]").textContent).toBe("29");
    expect(button("footer button").textContent).toBe("Open note");
    expect(host.querySelector("footer span")?.textContent).toBe(path);
    click('[aria-label="Next month"]');
    click('[aria-label="Previous month"]');
    click("[data-has-note]");
    act(() => {
      button("[aria-pressed=true]").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    });
    expect(document.activeElement).toBe(button("[aria-pressed=true]"));
    expect(host.querySelector("footer span")?.textContent).toBe("Tides/Journal/01-03-2028.md");
    expect(button("footer button").textContent).toBe("Create note");
    expect(onOpen).not.toHaveBeenCalled();
    await act(async () => { button("footer button").click(); button("footer button").click(); });
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(new Date(2028, 2, 1, 12), true);
    expect(onClose).toHaveBeenCalledTimes(1);
  } finally { act(() => root.unmount()); host.remove(); }
});

it("opens existing days without even reading a template and refuses to silently recreate one", async () => {
  const api = storage();
  api.fileExists.mockResolvedValueOnce(true);
  expect(await prepareDailyNote(api, settings, day, false, () => true)).toEqual({ path });
  await expect(prepareDailyNote(api, settings, day, false, () => true)).rejects.toThrow();
  expect(api.readFile).not.toHaveBeenCalled();
  expect(api.createFile).not.toHaveBeenCalled();
});

it("uses the configured folder, date format and template only on explicit creation", async () => {
  const api = storage();
  await prepareDailyNote(api, settings, day, true, () => true);
  expect(api.readFile).toHaveBeenCalledWith("Templates/Day.md");
  expect(api.createFile).toHaveBeenCalledExactlyOnceWith(path, "# Fieldwork\n");
  api.readFile.mockRejectedValueOnce(new Error("Missing"));
  const result = await prepareDailyNote(api, settings, day, true, () => true);
  expect(result).toMatchObject({ created: "# 29-02-2028\n\n", templateMissing: true });
});

it("rejects a changed vault, disabled action, unsafe path and a conflicting create during a template read", async () => {
  const api = storage();
  let current = true;
  api.readFile.mockImplementationOnce(async () => { current = false; return "old"; });
  await expect(prepareDailyNote(api, settings, day, true, () => current)).rejects.toThrow();
  await expect(prepareDailyNote(api, { ...settings, coreDailyNotes: false }, day, true, () => true)).rejects.toThrow();
  await expect(prepareDailyNote(api, { ...settings, dailyNoteLocation: "../" }, day, true, () => true)).rejects.toThrow();
  api.fileExists.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  expect(await prepareDailyNote(api, settings, day, true, () => true)).toEqual({ path });
  expect(api.createFile).not.toHaveBeenCalled();
});
