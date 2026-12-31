export const timerModes = ["off", "pomodoro", "forest", "countdown", "stopwatch"] as const;

export const focusLayouts = ["deep", "reading", "writing"] as const;
export type DurationKey = "work" | "shortBreak" | "longBreak" | "rounds" | "minutes";

export interface FocusPreferences {
  layout: typeof focusLayouts[number];
  autoAdvance: boolean;
  summary: boolean;
  mode: typeof timerModes[number];
  minutes: number;
  work: number;
  shortBreak: number;
  longBreak: number;
  rounds: number;
}

export const defaultFocus: FocusPreferences = {
  layout: "deep", autoAdvance: true, summary: true,
  mode: "off", minutes: 30, work: 25, shortBreak: 5, longBreak: 15, rounds: 4,
};

// Settings can predate focus mode or come from an older synced profile.
export function focusPreferences(saved?: Partial<FocusPreferences>): FocusPreferences {
  function number(key: DurationKey, max = 180) {
    const n = saved?.[key];
    return typeof n === "number" && Number.isFinite(n)
      ? Math.max(1, Math.min(max, Math.round(n))) : defaultFocus[key];
  }
  return {
    layout: saved?.layout && focusLayouts.includes(saved.layout) ? saved.layout : defaultFocus.layout,
    autoAdvance: saved?.autoAdvance !== false,
    summary: saved?.summary !== false,
    mode: saved?.mode && timerModes.includes(saved.mode) ? saved.mode : defaultFocus.mode,
    minutes: number("minutes"), work: number("work"), shortBreak: number("shortBreak"),
    longBreak: number("longBreak"), rounds: number("rounds", 12),
  };
}

export function clockText(seconds: number) {
  const pad = (n: number) => String(n).padStart(2, "0");
  const hours = Math.floor(seconds / 3600);
  return (hours ? hours + ":" : "") + pad(Math.floor(seconds / 60) % 60) + ":" + pad(seconds % 60);
}

// Project wall time onto a finite session. No drift from background tabs, sleep
// or delayed callbacks. Rounds are numbered from one, with a final long break.
export function focusPhase(config: FocusPreferences, elapsedMs: number) {
  const elapsed = Math.max(0, elapsedMs) / 1000;
  if (config.mode === "off" || config.mode === "stopwatch") {
    return { label: config.mode === "off" ? "Focus" : "Stopwatch",
      seconds: Math.floor(elapsed), progress: 0, done: false };
  }
  if (config.mode === "pomodoro") {
    const work = config.work * 60;
    const cycle = work + config.shortBreak * 60;
    const round = Math.min(config.rounds, Math.floor(elapsed / cycle) + 1);
    const current = elapsed - (round - 1) * cycle;
    const last = round === config.rounds;
    const resting = current >= work;
    const length = resting ? (last ? config.longBreak : config.shortBreak) * 60 : work;
    const spent = resting ? current - work : current;
    const done = spent >= length;
    return {
      label: done ? "Cycle complete" : resting ? (last ? "Long break" : "Short break")
        : "Focus " + round + " / " + config.rounds,
      resting, seconds: Math.max(0, Math.ceil(length - spent)),
      progress: Math.min(1, spent / length), done,
    };
  }
  const duration = config.minutes * 60;
  const done = elapsed >= duration;
  return {
    label: config.mode === "forest" ? (done ? "Tree grown" : "Forest") : (done ? "Time’s up" : "Countdown"),
    seconds: Math.max(0, Math.ceil(duration - elapsed)), progress: Math.min(1, elapsed / duration), done,
  };
}

// In manual Pomodoro, even a late wake-up can finish only the interval
// the user started. elapsed is the session position at the last start.
export function nextFocusBoundary(config: FocusPreferences, elapsed: number) {
  if (config.mode !== "pomodoro" || config.autoAdvance) return Infinity;
  const cycle = (config.work + config.shortBreak) * 60_000;
  const index = Math.min(config.rounds - 1, Math.floor(elapsed / cycle));
  const workEnd = index * cycle + config.work * 60_000;
  return elapsed < workEnd ? workEnd : workEnd +
    (index === config.rounds - 1 ? config.longBreak : config.shortBreak) * 60_000;
}

export function focusedSeconds(config: FocusPreferences, elapsed: number) {
  const seconds = Math.floor(elapsed / 1000);
  if (config.mode === "stopwatch") return seconds;
  if (config.mode !== "pomodoro") return Math.min(seconds, config.minutes * 60);
  const cycle = (config.work + config.shortBreak) * 60;
  const work = config.work * 60;
  return Math.min(config.rounds * work, Math.floor(seconds / cycle) * work + Math.min(work, seconds % cycle));
}
