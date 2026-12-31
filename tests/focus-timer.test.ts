import { expect, it } from "vitest";
import { clockText, defaultFocus, focusPhase, focusPreferences } from "../src/utils/focusTimer";
import { findPreferences } from "../src/components/settings/preferenceSearch";

it("keeps timers opt-in and bounds malformed settings from a saved profile", () => {
  expect(focusPreferences()).toEqual(defaultFocus);
  expect(defaultFocus.mode).toBe("off");
  expect(focusPreferences({ work: NaN, minutes: -1, rounds: 99, shortBreak: 1.8, longBreak: 900 }))
    .toMatchObject({ work: 25, minutes: 1, rounds: 12, shortBreak: 2, longBreak: 180 });
  for (const query of ["forest", "Pomodoro", "focus mode", "countdown", "stopwatch"]) {
    expect(findPreferences(query, true)[0].slice(0, 2)).toEqual(["focus", "Focus timer"]);
  }
});

it("moves through the configured Pomodoro cycle even across a sleeping window", () => {
  const preferences = focusPreferences({ mode: "pomodoro", work: 10, shortBreak: 2, longBreak: 4, rounds: 2 });
  const at = (minutes: number) => focusPhase(preferences, minutes * 60_000);
  expect(at(0)).toMatchObject({ label: "Focus 1 / 2", seconds: 600, done: false });
  expect(at(10)).toMatchObject({ label: "Short break", seconds: 120 });
  expect(at(12)).toMatchObject({ label: "Focus 2 / 2", seconds: 600 });
  expect(at(24)).toMatchObject({ label: "Long break", seconds: 120, progress: 0.5 });
  expect(at(26)).toMatchObject({ label: "Cycle complete", seconds: 0, done: true });
  expect(at(10_000)).toEqual(at(26));
});

it("grows one tree per session and rounds the countdown up until the last millisecond", () => {
  const forest = focusPreferences({ mode: "forest", minutes: 1 });
  expect(focusPhase(forest, 30_000).progress).toBe(0.5);
  expect(focusPhase(forest, 60_000)).toMatchObject({ label: "Tree grown", progress: 1, done: true });
  const countdown = { ...forest, mode: "countdown" } as const;
  expect(focusPhase(countdown, 59_999)).toMatchObject({ seconds: 1, done: false });
  expect(focusPhase(countdown, 60_000)).toMatchObject({ seconds: 0, done: true });
  const stopwatch = focusPhase(focusPreferences({ mode: "stopwatch" }), 3_661_999);
  expect(stopwatch.done).toBe(false);
  expect(clockText(stopwatch.seconds)).toBe("1:01:01");
});
