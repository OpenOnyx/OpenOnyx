export const timerModes = ["off", "pomodoro", "forest", "countdown", "stopwatch"] as const;

export interface FocusPreferences {
  mode: typeof timerModes[number];
  minutes: number;
  work: number;
  shortBreak: number;
  longBreak: number;
  rounds: number;
}

export const defaultFocus: FocusPreferences = {
  mode: "off", minutes: 30, work: 25, shortBreak: 5, longBreak: 15, rounds: 4,
};

// Settings can predate focus mode or come from an older synced profile.
export function focusPreferences(saved?: Partial<FocusPreferences>): FocusPreferences {
  function number(key: Exclude<keyof FocusPreferences, "mode">, max = 180) {
    const n = saved?.[key];
    return typeof n === "number" && Number.isFinite(n)
      ? Math.max(1, Math.min(max, Math.round(n))) : defaultFocus[key];
  }
  return {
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
      seconds: Math.max(0, Math.ceil(length - spent)),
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
