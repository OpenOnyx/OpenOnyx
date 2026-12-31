import React, { useId } from "react";
import { Check, RotateCcw } from "lucide-react";
import { ACCENT_PRESETS, THEME_PRESETS } from "../../../styles/themePresets";
import { DEFAULT_SETTINGS, FONT_FAMILY_PRESETS, normalizeFontFamily, type AppSettings } from "../../../types/settings";
import "./appearanceControls.css";

const MIN_WIDTH = 640;
const FULL_WIDTH = 1200;
const WIDTH_STEP = 20;

interface AppearanceProps {
  settings: AppSettings;
  onUpdateSetting: <K extends keyof AppSettings>(key: K | Partial<AppSettings>, value?: AppSettings[K]) => void;
}

function Reset({ label, onClick }: { label: string; onClick: () => void }) {
  const title = "Reset " + label.toLowerCase();
  return (
    <button className="appearance-reset" type="button" title={title} aria-label={title} onClick={onClick}>
      <RotateCcw size={13} aria-hidden />
    </button>
  );
}

interface ScaleProps {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  unit?: string;
  formatted?: string;
  onChange: (value: number) => void;
  onReset: () => void;
}

function Scale({ label, min, max, step, value, unit = "", formatted, onChange, onReset }: ScaleProps) {
  const id = useId();
  const display = formatted ?? value + unit;
  return (
    <div>
      <div className="appearance-label">
        <label htmlFor={id}>{label}</label>
        <output htmlFor={id}>{display}</output>
        <Reset label={label} onClick={onReset} />
      </div>
      <input type="range" id={id} min={min} max={max} step={step} value={value} aria-valuetext={display}
        onChange={event => onChange(event.currentTarget.valueAsNumber)} />
    </div>
  );
}

function NoteSample({ settings }: { settings: AppSettings }) {
  // A proportionate miniature column leaves room for text even in narrow dialogs.
  const width = settings.readableLineLength ? 70 + 30 * (settings.readingViewWidth - MIN_WIDTH) / (FULL_WIDTH - MIN_WIDTH) : 100;
  const space = settings.paragraphSpacing + "em";
  return (
    <div className="appearance-paper">
      <article aria-label="Live note preview" style={{ width: width + "%", lineHeight: settings.lineHeight,
        fontFamily: normalizeFontFamily(settings.fontFamily), fontSize: settings.fontSize }}>
        <small>Tides / Fieldwork</small>
        <h2>At low water</h2>
        <p style={{ marginBottom: space }}>Each morning, the sea gives us a road to the island.</p>
        <p>We leave <span>North Sound</span> at dawn.</p>
        <h3>Crossing times</h3>
        <table>
          <thead><tr><th>Route</th><th>Time</th></tr></thead>
          <tbody><tr><td>Out</td><td>06:40</td></tr><tr><td>Back</td><td>07:20</td></tr></tbody>
        </table>
        <code>depth + tide</code>
      </article>
    </div>
  );
}

export function AppearanceControls({ settings, onUpdateSetting }: AppearanceProps) {
  const fontId = useId();
  const font = normalizeFontFamily(settings.fontFamily);
  const setSize = (size: number) => onUpdateSetting({ fontSize: size, editorFontSize: size, previewFontSize: size });
  const defaults = DEFAULT_SETTINGS;
  return (
    <section className="appearance-controls">
      <div className="appearance-label">
        <h2>Themes and colors</h2>
        <Reset label="theme" onClick={() => onUpdateSetting("theme", defaults.theme)} />
      </div>
      <div className="appearance-cards" role="group" aria-label="Theme">
        {THEME_PRESETS.map(({ id, label, bg, text, accent }) => (
          <button type="button" key={id} aria-pressed={settings.theme === id} onClick={() => onUpdateSetting("theme", id)}>
            <span aria-hidden style={{ background: bg, color: text }}><i style={{ color: accent ?? text }} /></span>
            {label}
            {settings.theme === id && <Check size={14} aria-hidden />}
          </button>
        ))}
      </div>
      <div className="appearance-accents" role="group" aria-label="Accent color">
        <h3>Accent color</h3>
        <button type="button" className="appearance-swatch" title="Theme default" aria-label="Theme default"
          aria-pressed={settings.accentColor === defaults.accentColor}
          onClick={() => onUpdateSetting("accentColor", defaults.accentColor)}>
          <span style={{ background: "var(--studio-leaf, var(--accent-primary))" }}>
            {settings.accentColor === defaults.accentColor && <Check size={14} aria-hidden />}
          </span>
        </button>
        {ACCENT_PRESETS.map(({ label, dark, light }) => (
          <button key={label} type="button" className="appearance-swatch" title={label} aria-label={label}
            aria-pressed={settings.accentColor === dark} onClick={() => onUpdateSetting("accentColor", dark)}>
            <span style={{ background: settings.theme === "light" ? light : dark }}>
              {settings.accentColor === dark && <Check size={14} aria-hidden />}
            </span>
          </button>
        ))}
        <Reset label="accent color" onClick={() => onUpdateSetting("accentColor", defaults.accentColor)} />
      </div>
      <div className="appearance-layout">
        <div className="appearance-fields">
          <div>
            <div className="appearance-label">
              <label htmlFor={fontId}>Font family</label>
              <Reset label="font family" onClick={() => onUpdateSetting("fontFamily", defaults.fontFamily)} />
            </div>
            <select id={fontId} value={font} onChange={event => onUpdateSetting("fontFamily", event.currentTarget.value)}>
              {!FONT_FAMILY_PRESETS.some(preset => preset.value === font) && <option value={font}>{font}</option>}
              {FONT_FAMILY_PRESETS.map(({ id, value, label }) => <option key={id} value={value}>{label}</option>)}
            </select>
          </div>
          <Scale label="Font size" min={12} max={24} step={1} unit=" px" value={settings.fontSize}
            onChange={setSize} onReset={() => setSize(defaults.fontSize)} />
          <Scale label="Line height" min={1.2} max={2.2} step={0.01} value={settings.lineHeight}
            onChange={value => onUpdateSetting("lineHeight", value)}
            onReset={() => onUpdateSetting("lineHeight", defaults.lineHeight)} />
          <Scale label="Paragraph spacing" min={0.3} max={1.8} step={0.01} unit=" em" value={settings.paragraphSpacing}
            onChange={value => onUpdateSetting("paragraphSpacing", value)}
            onReset={() => onUpdateSetting("paragraphSpacing", defaults.paragraphSpacing)} />
          <Scale label="Note width" min={MIN_WIDTH} max={FULL_WIDTH} step={WIDTH_STEP} unit=" px"
            formatted={settings.readableLineLength ? undefined : "Full width"}
            value={settings.readableLineLength ? settings.readingViewWidth : FULL_WIDTH}
            onChange={value => onUpdateSetting(value === FULL_WIDTH
              ? { readableLineLength: false } : { readableLineLength: true, readingViewWidth: value })}
            onReset={() => onUpdateSetting({ readableLineLength: defaults.readableLineLength, readingViewWidth: defaults.readingViewWidth })} />
        </div>
        <NoteSample settings={settings} />
      </div>
    </section>
  );
}
