// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FocusSession } from "../src/components/focus/FocusSession";
import { recordFocusEdit } from "../src/components/focus/focusActivity";
import { FocusSettings } from "../src/components/focus/FocusSettings";
import { focusPreferences, type FocusPreferences } from "../src/utils/focusTimer";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const onExit = vi.fn();
const onSettings = vi.fn();
const mount = (preferences?: FocusPreferences, panels = "library") => {
  act(() => root.render(React.createElement(FocusSession, { preferences, panels, onExit, onSettings })));
};
const click = (label: string) => act(() => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click());
const clock = () => host.querySelector("time")?.textContent;

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  vi.useFakeTimers();
  vi.setSystemTime(0);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.clearAllMocks();
});

it("reveals the workspace on demand and hides tools on writing, without replacing the editor", () => {
  const note = document.createElement("div");
  note.dataset.studioNote = "edit";
  document.body.append(note);
  try {
    mount();
    expect(document.body.dataset.writingFocus).toBe("quiet");
    expect(clock()).toBeUndefined();
    note.tabIndex = 0;
    note.focus();
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "F8", shiftKey: true })); });
    expect(document.activeElement).toBe(host.querySelector("button"));
    act(() => { window.dispatchEvent(new MouseEvent("pointermove", { clientY: 2 })); });
    expect(document.body.dataset.writingFocus).toBe("tools");
    act(() => { note.dispatchEvent(new Event("beforeinput", { bubbles: true })); });
    expect(document.body.dataset.writingFocus).toBe("quiet");
    mount(undefined, "search");
    expect(document.body.dataset.writingFocus).toBe("tools");
    click("Hide workspace tools");
    expect(document.body.dataset.writingFocus).toBe("quiet");
    click("Focus timer settings");
    expect(onSettings).toHaveBeenCalledOnce();
    click("Exit focus mode");
    expect(onExit).toHaveBeenCalledOnce();
    act(() => root.render(null));
    expect(document.body.dataset.writingFocus).toBeUndefined();
  } finally {
    note.remove();
  }
});

it("gives quiet notes the space reserved for hidden tabs while keeping the timer in flow", () => {
  const style = document.createElement("style");
  style.textContent = readFileSync("src/components/focus/focus.css", "utf8");
  const titlebar = document.createElement("div");
  titlebar.className = "onyx-titlebar";
  host.className = "studio-app";
  document.head.append(style);
  try {
    mount(focusPreferences({ mode: "forest" }));
    host.append(titlebar);
    const timer = host.querySelector(".focus-session")!;
    expect(getComputedStyle(titlebar).position).toBe("absolute");
    expect(getComputedStyle(timer).position).toBe("relative");
    expect(getComputedStyle(timer).marginTop).toBe("14px");
    expect(getComputedStyle(timer).marginBottom).toBe("6px");
    click("Show workspace tools");
    expect(getComputedStyle(titlebar).position).not.toBe("absolute");
    expect(getComputedStyle(titlebar).order).toBe("-1");
  } finally {
    titlebar.remove();
    style.remove();
  }
});

it("pauses, resumes and updates on wake while keeping an active session independent of settings", () => {
  mount(focusPreferences({ mode: "forest", minutes: 1 }));
  click("Start timer");
  act(() => vi.advanceTimersByTime(12_000));
  expect(clock()).toBe("00:48");
  click("Pause timer");
  act(() => vi.advanceTimersByTime(40_000));
  mount(focusPreferences({ mode: "stopwatch" }));
  expect(clock()).toBe("00:48");
  click("Resume timer");
  vi.setSystemTime(100_000);
  act(() => { document.dispatchEvent(new Event("visibilitychange")); });
  expect(host.textContent).toContain("Tree grown");
  expect(clock()).toBe("00:00");
  expect(vi.getTimerCount()).toBe(0);
  click("Stop timer");
  click("Start timer");
  act(() => vi.advanceTimersByTime(2000));
  expect(clock()).toBe("00:02");
  act(() => root.render(null));
  expect(vi.getTimerCount()).toBe(0);
});

it("offers all focus styles and persists independent Pomodoro durations", () => {
  const update = vi.fn();
  act(() => root.render(React.createElement(FocusSettings, { onChange: update })));
  const modes = [...host.querySelectorAll<HTMLButtonElement>(".focus-options button")];
  expect(modes.map(button => button.textContent)).toEqual(["No timer", "Pomodoro", "Forest", "Countdown", "Stopwatch"]);
  act(() => modes[1].click());
  const preferences = update.mock.calls[0][0];
  expect(preferences.mode).toBe("pomodoro");
  act(() => root.render(React.createElement(FocusSettings, { value: preferences, onChange: update })));
  const field = host.querySelector<HTMLInputElement>('input[aria-label="Short break"]')!;
  act(() => { field.focus(); field.value = "9"; field.blur(); });
  expect(update).toHaveBeenLastCalledWith({ ...preferences, shortBreak: 9 });
});

it("steps timer settings within their limits and keeps the number editable", () => {
  const update = vi.fn();
  const render = (minutes: number) => act(() => root.render(React.createElement(FocusSettings, {
    value: focusPreferences({ mode: "forest", minutes }), onChange: update,
  })));
  render(1);
  click("Decrease session length");
  expect(update).not.toHaveBeenCalled();
  click("Increase session length");
  expect(update).toHaveBeenLastCalledWith(expect.objectContaining({ minutes: 2 }));
  render(180);
  click("Increase session length");
  expect(update).toHaveBeenCalledTimes(1);
  click("Decrease session length");
  expect(update).toHaveBeenLastCalledWith(expect.objectContaining({ minutes: 179 }));
  const input = host.querySelector<HTMLInputElement>(".focus-stepper input")!;
  act(() => { input.focus(); input.value = "45"; input.blur(); });
  expect(update).toHaveBeenLastCalledWith(expect.objectContaining({ minutes: 45 }));
});

it("stops at each manual interval even after sleep and reports only writing activity", () => {
  mount(focusPreferences({ mode: "pomodoro", layout: "reading", work: 1, shortBreak: 1, longBreak: 2, rounds: 2, autoAdvance: false }));
  expect(document.body.dataset.focusLayout).toBe("reading");
  click("Start timer");
  recordFocusEdit(8);
  act(() => vi.advanceTimersByTime(240_000));
  expect(clock()).toBe("01:00");
  expect(host.textContent).toContain("Short break · Ready");
  expect(vi.getTimerCount()).toBe(0);
  recordFocusEdit(11);
  click("Start break");
  recordFocusEdit(7);
  act(() => vi.advanceTimersByTime(70_000));
  expect(host.textContent).toContain("Focus 2 / 2 · Ready");
  click("Start next round");
  recordFocusEdit(-3);
  act(() => vi.advanceTimersByTime(60_000));
  expect(host.textContent).toContain("Long break · Ready");
  expect(clock()).toBe("02:00");
  click("Start break");
  act(() => vi.advanceTimersByTime(120_000));
  expect(clock()).toBe("00:00");
  expect(host.querySelector(".focus-summary")?.textContent).toContain("02:00 focused");
  expect(host.querySelector(".focus-summary")?.textContent).toContain("2 edits · +5 characters");
  click("Dismiss session summary");
  expect(host.querySelector(".focus-summary")).toBeNull();
  click("Restart timer");
  click("Stop timer");
  expect(host.querySelector(".focus-summary")?.textContent).toContain("No edits");
});

it("lets workspace style change without restarting the clock and keeps summary optional", () => {
  const prefs = focusPreferences({ mode: "forest", minutes: 1, summary: false });
  mount(prefs);
  expect(host.querySelector(".focus-tree")?.getAttribute("data-stage")).toBe("sprout");
  expect(document.body.dataset.focusLayout).toBe("deep");
  click("Start timer");
  act(() => vi.advanceTimersByTime(30_000));
  mount({ ...prefs, layout: "writing" });
  expect(document.body.dataset.focusLayout).toBe("writing");
  expect(clock()).toBe("00:30");
  expect(host.querySelector(".focus-tree")?.getAttribute("data-stage")).toBe("sapling");
  act(() => vi.advanceTimersByTime(30_000));
  expect(host.querySelector(".focus-tree")?.getAttribute("data-stage")).toBe("bloom");
  expect(host.querySelector(".focus-summary")).toBeNull();
  act(() => root.render(null));
  expect(document.body.dataset.focusLayout).toBeUndefined();
});

it("changes the workspace and automatic transitions separately in settings", () => {
  const update = vi.fn();
  const value = focusPreferences({ mode: "pomodoro" });
  act(() => root.render(React.createElement(FocusSettings, { value, onChange: update })));
  act(() => host.querySelectorAll<HTMLButtonElement>(".focus-layouts button")[2].click());
  expect(update).toHaveBeenLastCalledWith({ ...value, layout: "writing" });
  act(() => host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
  expect(update).toHaveBeenLastCalledWith({ ...value, autoAdvance: false });
});
