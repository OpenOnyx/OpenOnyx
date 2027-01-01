import React from "react";
import { BookOpen, Box, Camera, Check, ChevronDown, ChevronUp, CodeXml, Eye, EyeOff, FlaskConical, Folder, GraduationCap, Music, Palette, RotateCcw } from "lucide-react";
import { ACCENT_PRESETS } from "../../styles/themePresets";
import { moveItem } from "./FolderPins";
import "./FolderDesign.css";

const icons = { Folder, Book: BookOpen, Study: GraduationCap, Code: CodeXml, Lab: FlaskConical, Photo: Camera, Music, Box };
const sections = ["Pinned", "Folders", "Notes"];
const covers = ["Plain", "Contours", "Orbit"] as const;
export type FolderDesign = {
  icon: keyof typeof icons;
  accent: string;
  cover: typeof covers[number];
  description: string;
  sections: string[];
  hidden: string[];
  compact: boolean;
};

export function parseDesign(input: unknown): FolderDesign {
  const row = input && typeof input === "object" ? input as Partial<FolderDesign> : {};
  const valid = (items: unknown): string[] => Array.isArray(items) ? items.filter(item => sections.includes(item)) : [];
  return {
    icon: row.icon && typeof row.icon === "string" && Object.prototype.hasOwnProperty.call(icons, row.icon) ? row.icon : "Folder",
    accent: ACCENT_PRESETS.find(p => p.label === row.accent)?.label ?? "",
    cover: covers.find(name => name === row.cover) ?? "Plain",
    description: typeof row.description === "string" ? row.description.slice(0, 180) : "",
    sections: [...new Set([...valid(row.sections), ...sections])],
    hidden: [...new Set(valid(row.hidden))],
    compact: row.compact === true,
  };
}

export function accentStyle(label: string): React.CSSProperties {
  const accent = ACCENT_PRESETS.find(preset => preset.label === label);
  return accent ? { "--folder-dark": accent.dark, "--folder-light": accent.light } as React.CSSProperties : {};
}

export function FolderTitle({ design, title }: { design: FolderDesign; title: string }) {
  const Icon = icons[design.icon];
  return <div className="folder-title" data-cover={design.cover}>
    {design.cover !== "Plain" && <svg viewBox="0 0 510 152" className="folder-art" preserveAspectRatio="xMaxYMid slice"
      width="510" height="152" aria-hidden="true" fill="none" stroke="currentColor">
      {design.cover === "Contours" ? Array.from({ length: 23 }, (_, i) =>
        <path key={i} d={"M -10 " + (100+i*6) + " Q 60 " + (20+i*6) + " 162 " + (72+i*4) +
          " T 359 " + (40+i*6) + " T 530 " + (-30+i*6)} />) :
        Array.from({ length: 17 }, (_, i) => <ellipse key={i} cx={320 + i*5} cy="86" rx={95 + i*10} ry={45 + i*2}
          transform={"rotate(" + (-46+i*2) + " 335 80)"}/>)}
    </svg>}
    <h1>{design.icon !== "Folder" && <Icon size={32} strokeWidth={1.65} aria-hidden="true" />}<span title={title}>{title}</span></h1>
    {design.description.trim() && <p>{design.description}</p>}
  </div>;
}

export function FolderDesigner({ design, update }: {
  design: FolderDesign; update(patch: Partial<FolderDesign>): void;
}) {
  return <section className="folder-designer" aria-label="Customize this folder">
    <div className="folder-visuals">
      <label>About this folder
        <textarea rows={2} placeholder="What belongs here?" maxLength={180} value={design.description}
          onChange={event => update({ description: event.target.value })} />
      </label>
      <div role="group" aria-label="Folder icon">
        {Object.entries(icons).map(([label, Icon]) => <button type="button" key={label} title={label}
          aria-label={label + " icon"} aria-pressed={label === design.icon} onClick={() => update({ icon: label as FolderDesign["icon"] })}>
          <Icon size={17}/></button>)}
      </div>
      <div role="group" aria-label="Accent">
        {["", ...ACCENT_PRESETS.map(accent => accent.label)].map(name =>
          <button type="button" key={name} title={name || "Use app color"} aria-label={(name || "App") + " accent"}
            aria-pressed={name === design.accent} className="folder-swatch" style={accentStyle(name)}
            onClick={() => update({ accent: name })}>
            {name ? <span>{design.accent === name && <Check size={13} strokeWidth={3}/>}</span>
              : <Palette size={18} />}
          </button>)}
      </div>
      <div role="group" aria-label="Cover">
        {covers.map(cover => <button type="button" aria-pressed={cover === design.cover}
          key={cover} onClick={() => update({ cover })}>{cover}</button>)}
      </div>
    </div>
    <div className="folder-layout">
      <strong>Sections</strong>
      {design.sections.map((name, i) => {
        const hidden = design.hidden.includes(name);
        const Visibility = hidden ? EyeOff : Eye;
        return <div className="folder-section-control" key={name}>
          <span>{name}</span>
          <button type="button" disabled={i === 0} aria-label={"Move " + name + " up"} title="Move up"
            onClick={() => update({ sections: moveItem(design.sections, i, i-1) })}><ChevronUp size={15}/></button>
          <button type="button" disabled={i === design.sections.length-1} aria-label={"Move " + name + " down"} title="Move down"
            onClick={() => update({ sections: moveItem(design.sections, i, i+1) })}><ChevronDown size={15}/></button>
          <button type="button" aria-label={(hidden ? "Show " : "Hide ") + name} title={hidden ? "Show" : "Hide"}
            onClick={() => update({ hidden: hidden ? design.hidden.filter(id => id !== name) : [...design.hidden, name] })}>
            <Visibility size={15}/></button>
        </div>;
      })}
      <label><input type="checkbox" checked={design.compact} onChange={e => update({ compact: e.target.checked })}/>Compact layout</label>
      <button type="button" onClick={() => update(parseDesign(null))}><RotateCcw size={14}/>Reset design</button>
    </div>
  </section>;
}
