import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { PanelTop, PanelTopClose, Pause, Play, RotateCcw, Settings2, Square, Timer, X } from "lucide-react";
import { clockText, focusedSeconds, focusPhase, focusPreferences, nextFocusBoundary, type FocusPreferences } from "../../utils/focusTimer";
import { watchFocusEdits } from "./focusActivity";
import { FocusTree } from "./FocusTree";
import "./focus.css";

interface Session {
  config: FocusPreferences;
  elapsed: number;
  started: number | null;
}

function elapsedTime(session: Session, at: number) {
  return Math.min(nextFocusBoundary(session.config, session.elapsed),
    session.elapsed + (session.started === null ? 0 : Math.max(0, at - session.started)));
}

interface Activity { edits: number; characters: number }

function FocusClock({ preferences }: { preferences?: FocusPreferences }) {
  const [session, setSession] = useState<Session | null>(null);
  const [now, setNow] = useState(Date.now);
  const activity = useRef<Activity>({ edits: 0, characters: 0 });
  const [summary, setSummary] = useState<(Activity & { seconds: number }) | null>(null);
  const config = session?.config ?? focusPreferences(preferences);
  const elapsed = session ? elapsedTime(session, now) : 0;
  const phase = focusPhase(config, elapsed);
  const waiting = !!session && elapsed >= nextFocusBoundary(config, session.elapsed) && !phase.done;
  const running = !!session && session.started !== null && !phase.done && !waiting;
  const working = running && !phase.resting && config.summary;

  useEffect(() => {
    if (!working) return;
    return watchFocusEdits(delta => {
      activity.current.edits++;
      activity.current.characters += delta;
    });
  }, [working]);

  useEffect(() => {
    if (session && phase.done && config.summary) {
      setSummary({ ...activity.current, seconds: focusedSeconds(config, elapsed) });
    }
  }, [session, phase.done, config, elapsed]);

  // Keep clock updates local to the small timer, never the editor or pane tree.
  useEffect(() => {
    if (!running) return;
    const tick = () => setNow(Date.now());
    const handle = window.setInterval(tick, 1000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(handle);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [running]);

  if (config.mode === "off") return <span className="focus-phase">Focus mode</span>;

  const toggle = () => {
    const at = Date.now();
    setNow(at);
    if (!session || phase.done) {
      activity.current = { edits: 0, characters: 0 };
      setSummary(null);
      const next = focusPreferences(preferences);
      setSession(next.mode === "off" ? null : { config: next, started: at, elapsed: 0 });
    } else {
      setSession({ config, started: running ? null : at, elapsed: elapsedTime(session, at) });
    }
  };
  const stop = () => {
    if (session && !phase.done && config.summary) {
      setSummary({ ...activity.current, seconds: focusedSeconds(config, elapsedTime(session, Date.now())) });
    }
    setSession(null);
  };
  const label = phase.done ? "Restart timer" : running ? "Pause timer" :
    waiting ? (phase.resting ? "Start break" : "Start next round") : session ? "Resume timer" : "Start timer";
  const Action = phase.done ? RotateCcw : running ? Pause : Play;
  const paused = session && !phase.done && !running && !waiting;
  return <>
    {config.mode === "forest" ? <FocusTree progress={phase.progress}/> :
      <svg className="focus-progress" viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2">
        <circle cx="10" cy="10" r="8" opacity=".25"/>
        <circle cx="10" cy="10" r="8" pathLength="100" strokeDasharray={phase.progress * 100 + " 100"}
          transform="rotate(-90 10 10)"/>
      </svg>}
    <span className="focus-phase" role="status">{phase.label}{paused && " · Paused"}{waiting && " · Ready"}</span>
    <time role="timer" aria-label={phase.label} title={phase.label}>{clockText(phase.seconds)}</time>
    <button type="button" aria-label={label} title={label} onClick={toggle}><Action size={18}/></button>
    {session && <button type="button" aria-label="Stop timer" title="Stop timer" onClick={stop}>
      <Square size={14}/>
    </button>}
    {summary && <div className="focus-summary" role="status">
      <span><strong>{clockText(summary.seconds)} focused</strong>
        {summary.edits ? summary.edits + (summary.edits === 1 ? " edit" : " edits") + " · " +
          (summary.characters > 0 ? "+" : "") + summary.characters + " characters" : "No edits"}
      </span>
      <button type="button" aria-label="Dismiss session summary" onClick={() => {
        setSummary(null);
        focusWritingArea();
      }}><X size={15}/></button>
    </div>}
  </>;
}

function focusWritingArea() {
  const editor = document.querySelector<HTMLElement>("[data-focused-leaf] .editor-container .cm-content");
  const fallback = document.querySelector<HTMLElement>(".focus-session button, .studio-dock-button[aria-label='More tools']");
  (editor ?? fallback)?.focus({ preventScroll: true });
}

interface Props {
  preferences?: FocusPreferences;
  panels: string;
  onExit: () => void;
  onSettings: () => void;
}

export function FocusSession({ preferences, panels, onExit, onSettings }: Props) {
  const [revealed, setRevealed] = useState(false);
  const previousPanels = useRef(panels);
  useLayoutEffect(() => {
    // The dock is a body portal. Keep it mounted to preserve pinned tools,
    // sidebar state and the user's workspace when leaving focus mode.
    document.body.dataset.writingFocus = revealed ? "tools" : "quiet";
    document.body.dataset.focusLayout = preferences?.layout ?? "deep";
    return () => {
      delete document.body.dataset.writingFocus;
      delete document.body.dataset.focusLayout;
    };
  }, [revealed, preferences?.layout]);

  useLayoutEffect(() => {
    if (previousPanels.current !== panels) setRevealed(true);
    previousPanels.current = panels;
  }, [panels]);

  useEffect(() => {
    if (!document.activeElement?.closest(".cm-content")) focusWritingArea();
    const revealAtEdge = (event: PointerEvent) => {
      if (event.buttons || (event.clientY > 10 && event.clientY < window.innerHeight - 8)) return;
      if (event.target instanceof Element && event.target.closest(".focus-session, .motion-dialog-backdrop")) return;
      setRevealed(true);
    };
    const handleShortcut = (event: KeyboardEvent) => {
      if (event.isComposing || !event.shiftKey || event.altKey) return;
      if (event.target instanceof Element && event.target.closest(".motion-dialog-backdrop, [aria-modal=true]")) return;
      if (event.key === "F8" && !event.ctrlKey && !event.metaKey && !event.defaultPrevented) {
        event.preventDefault();
        document.querySelector<HTMLButtonElement>(".focus-session button")?.focus({ preventScroll: true });
      } else if ((event.ctrlKey || event.metaKey) && ["b", "f"].includes(event.key.toLowerCase())) {
        setRevealed(true);
      }
    };
    const quiet = (event: Event) => {
      if (event.target instanceof Element && event.target.closest("[data-studio-note], .editor-container .cm-content, .editor-preview-scroller")) setRevealed(false);
    };
    window.addEventListener("pointermove", revealAtEdge, { passive: true });
    window.addEventListener("keydown", handleShortcut);
    document.addEventListener("beforeinput", quiet, true);
    document.addEventListener("click", quiet, true);
    return () => {
      window.removeEventListener("pointermove", revealAtEdge);
      window.removeEventListener("keydown", handleShortcut);
      document.removeEventListener("beforeinput", quiet, true);
      document.removeEventListener("click", quiet, true);
    };
  }, []);

  const exit = () => {
    onExit();
    requestAnimationFrame(focusWritingArea);
  };
  const revealLabel = revealed ? "Hide workspace tools" : "Show workspace tools";
  const PanelIcon = revealed ? PanelTopClose : PanelTop;
  const SettingsIcon = preferences?.mode && preferences.mode !== "off" ? Settings2 : Timer;
  return <div className="focus-session" role="group" aria-label="Focus mode controls" aria-keyshortcuts="Shift+F8"
    onMouseDown={event => {
      if (event.button === 0 && document.activeElement?.closest(".cm-content")) event.preventDefault();
    }}
    onKeyDown={event => {
      if (event.key === "Escape") {
        event.stopPropagation();
        exit();
      }
    }}>
    <FocusClock preferences={preferences}/>
    <button type="button" aria-label="Focus timer settings" title="Focus timer settings" onClick={onSettings}>
      <SettingsIcon size={18}/>
    </button>
    <button type="button" aria-label={revealLabel} title={revealLabel} onClick={() => setRevealed(!revealed)}>
      <PanelIcon size={18}/>
    </button>
    <button type="button" aria-keyshortcuts="F8" aria-label="Exit focus mode" title="Exit focus mode (F8)" onClick={exit}>
      <X size={18}/>
    </button>
  </div>;
}
