import { useId, useState } from "react";
import { AlarmClock, Check, CircleOff, Minus, Plus, Timer, TreeDeciduous, Watch } from "lucide-react";
import { focusPreferences, timerModes, type FocusPreferences } from "../../utils/focusTimer";
import { FocusTree } from "./FocusTree";
import "./focus.css";

const options = {
  off: { name: "No timer", icon: CircleOff },
  pomodoro: { name: "Pomodoro", icon: AlarmClock },
  forest: { name: "Forest", icon: TreeDeciduous },
  countdown: { name: "Countdown", icon: Timer },
  stopwatch: { name: "Stopwatch", icon: Watch },
};

function NumberSetting({ label, value, max, onChange }: {
  label: string; value: number; max: number; onChange: (next: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const id = useId();
  const units = max === 12 ? "rounds" : "min";
  const step = (increment: number) => {
    const decrease = increment < 0;
    const Icon = decrease ? Minus : Plus;
    return <button type="button" aria-label={(decrease ? "Decrease " : "Increase ") + label.toLowerCase()}
      disabled={decrease ? value <= 1 : value >= max}
      onClick={() => onChange(value + increment)}>
      <Icon size={16} aria-hidden />
    </button>;
  };
  return <div className="focus-field">
    <label htmlFor={id}>{label}</label>
    <div className="focus-stepper">
      {step(-1)}
      <span>
        <input id={id} type="number" inputMode="numeric" min={1} max={max} step={1}
          aria-label={label} aria-describedby={id + "-units"} value={draft ?? value}
          onChange={event => setDraft(event.target.value)}
          onBlur={event => {
            const next = event.target.valueAsNumber;
            if (Number.isFinite(next) && next !== value) onChange(next);
            setDraft(null);
          }}
          onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }}/>
        <span id={id + "-units"}>{units}</span>
      </span>
      {step(1)}
    </div>
  </div>;
}

export function FocusSettings({ value, onChange }: {
  value?: FocusPreferences; onChange: (next: FocusPreferences) => void;
}) {
  const settings = focusPreferences(value);
  const update = (patch: Partial<FocusPreferences>) => onChange(focusPreferences({ ...settings, ...patch }));
  const field = (key: Exclude<keyof FocusPreferences, "mode">, label: string) =>
    <NumberSetting key={key} label={label} value={settings[key]} max={key === "rounds" ? 12 : 180}
      onChange={n => update({ [key]: n })}/>;
  return <section className="focus-settings">
    <h2>Focus mode</h2>
    <p>Press <kbd>F8</kbd> or choose Focus mode in More tools to hide tabs, sidebars and the dock.
      Move to the top or bottom edge to bring them back. Use <kbd>Shift+F8</kbd> for timer controls and <kbd>F8</kbd> to exit.</p>
    <h3>Focus timer</h3>
    <div className="focus-options" role="group" aria-label="Focus timer">
      {timerModes.map(mode => {
        const { name, icon: Icon } = options[mode];
        return <button type="button" key={mode} autoFocus={settings.mode === mode} aria-pressed={settings.mode === mode}
          onClick={() => update({ mode })}>
          <Icon size={20} strokeWidth={1.6} aria-hidden/>{name}
          {settings.mode === mode && <Check size={14} className="focus-check" aria-hidden/>}
        </button>;
      })}
    </div>
    {settings.mode === "off" && <p>Write without a clock. You can add a timer from the focus bar at any time.</p>}
    {settings.mode === "stopwatch" && <p>Count up from zero until you stop the timer.</p>}
    {settings.mode === "pomodoro" && <>
      <p>Alternate writing and short breaks automatically. Your last round ends with a long break.</p>
      {field("work", "Focus interval")}
      {field("shortBreak", "Short break")}
      {field("longBreak", "Long break")}
      {field("rounds", "Rounds per cycle")}
    </>}
    {settings.mode === "forest" && <div className="focus-growth">
      <div aria-hidden><FocusTree progress={0}/><FocusTree progress={0.58}/><FocusTree progress={1}/></div>
      <p>Grow a tree while you write. Pausing freezes growth until you resume.</p>
    </div>}
    {settings.mode === "countdown" && <p>Choose a fixed writing interval. The timer stops at zero.</p>}
    {(settings.mode === "countdown" || settings.mode === "forest") && field("minutes", "Session length")}
    <p className="focus-footnote">Changes apply to the next timer you start. Exiting focus mode ends the session.</p>
  </section>;
}
