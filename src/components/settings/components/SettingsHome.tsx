import React from "react";
import { ArrowUpRight } from "lucide-react";
import type { AppSettings } from "../SettingsPage";
import { THEME_PRESETS } from "../../../styles/themePresets";

interface SettingsHomeProps {
  settings: AppSettings;
  onUpdateSetting: <K extends keyof AppSettings>(
    keyOrUpdates: K | Partial<AppSettings>,
    value?: AppSettings[K],
  ) => void;
  onNavigate: (category: string) => void;
}

export function SettingsHome({ settings, onUpdateSetting, onNavigate }: SettingsHomeProps) {
  return (
    <section className="settings-home">
      <h1>Make it yours</h1>
      <div className="settings-sample" aria-label="Live note preview" role="region"
        style={{ fontFamily: settings.fontFamily, fontSize: settings.fontSize, lineHeight: settings.lineHeight }}>
        <small>Journal / Fieldwork</small>
        <h2>At low water</h2>
        <p>For forty minutes each morning, the sea gives us a road to the island.
          The old chart in <span>North Sound</span> marks the crossing.</p>
      </div>
      <h2>Theme</h2>
      <div className="settings-swatches" role="group" aria-label="Theme">
        {THEME_PRESETS.map(({ id, label, bg, text, accent }) => (
          <button type="button" key={id} aria-pressed={settings.theme === id}
            onClick={() => onUpdateSetting("theme", id)}>
            <span aria-hidden style={{ background: bg, color: text }}>
              <i style={{ background: accent ?? text }} />
            </span>
            {label}
          </button>
        ))}
      </div>
      <div className="settings-size">
        <label htmlFor="settings-reading-size">Font size</label>
        <input id="settings-reading-size" type="range" min={12} max={24}
          value={settings.fontSize} aria-valuetext={settings.fontSize + " pixels"}
          onChange={event => {
            const size = event.currentTarget.valueAsNumber;
            onUpdateSetting({ fontSize: size, editorFontSize: size, previewFontSize: size });
          }} />
        <output htmlFor="settings-reading-size">{settings.fontSize}px</output>
      </div>
      <div className="settings-more">
        {[
          ["editor", "Editor and typography"],
          ["appearance", "Appearance and zoom"],
          ["hotkeys", "Keyboard shortcuts"],
        ].map(([tab, label]) => <button key={tab} type="button" onClick={() => onNavigate(tab)}>
          {label}<ArrowUpRight size={15} aria-hidden />
        </button>)}
      </div>
    </section>
  );
}
