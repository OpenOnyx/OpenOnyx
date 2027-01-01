import React, { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { RotateCcw, X } from "lucide-react";
import { readStudioPreference, writeStudioPreference } from "../../utils/studioTools";
import "./readingAppearance.css";

type Style = {
  face: "Default" | "Serif" | "Sans";
  paper: "Theme" | "Warm" | "Night";
  size?: number; spacing?: number; width?: number;
};
const defaults: Style = {face:"Default",paper:"Theme"};
const preference = "reading-appearance";
export function readingStyle(value: unknown): Style {
  if (!value || typeof value !== "object") return defaults;
  const {face,paper,size,spacing,width} = value as Style;
  const within = (n: number | undefined, min: number, max: number) =>
    typeof n === "number" && n >= min && n <= max ? n : undefined;
  return {
    face: face === "Serif" || face === "Sans" ? face : "Default",
    paper: paper === "Warm" || paper === "Night" ? paper : "Theme",
    size: within(size,14,28), spacing:within(spacing,1.25,2.25), width:within(width,480,1040),
  };
}
export function ReadingAppearance({scroller}:{ scroller: HTMLElement }) {
  const [style, setStyle] = useState(() => readingStyle(readStudioPreference(preference,defaults)));
  const [open,setOpen] = useState(false);
  const [base,setBase] = useState({size:17,spacing:1.6,width:720});
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  function update(patch:Partial<Style>) {
    const next = readingStyle({...style,...patch});
    writeStudioPreference(preference,next); setStyle(next);
  }
  function close() { setOpen(false); trigger.current?.focus({preventScroll:true}); }
  useLayoutEffect(() => {
    const el = root.current!;
    const position = () => el.classList.toggle("scrolled", scroller.scrollTop > 40);
    const near = (e: PointerEvent) => {
      const rect = el.getBoundingClientRect();
      el.classList.toggle("near",e.clientX > rect.left - 75 && e.clientY < rect.top + 72);
    };
    const exit = () => el.classList.remove("near");
    position();
    const measure = () => {
      if (scroller.clientHeight > 0) {
        el.style.setProperty("--reader-height", Math.max(65, scroller.clientHeight - 68) + "px");
      }
    };
    measure();
    const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    if (resize) resize.observe(scroller);
    else window.addEventListener("resize", measure);
    scroller.addEventListener("scroll",position,{passive:true});
    scroller.parentElement?.addEventListener("pointermove",near);
    scroller.parentElement?.addEventListener("pointerleave",exit);
    return () => {
      resize?.disconnect();
      window.removeEventListener("resize", measure);
      scroller.removeEventListener("scroll",position);
      scroller.parentElement?.removeEventListener("pointermove",near);
      scroller.parentElement?.removeEventListener("pointerleave",exit);
    };
  },[scroller]);
  useLayoutEffect(() => {
    const css = getComputedStyle(scroller);
    setBase({
      size:parseFloat(css.getPropertyValue("--note-size")) || 17,
      spacing:parseFloat(css.getPropertyValue("--editor-line-height")) || 1.6,
      width:parseFloat(css.getPropertyValue("--reading-view-width")) || 720,
    });
    const props = ["--note-size","--editor-line-height","--reading-view-width"];
    const previous = props.map(p => scroller.style.getPropertyValue(p));
    if (style.size) scroller.style.setProperty(props[0],style.size+"px");
    if (style.spacing) scroller.style.setProperty(props[1],String(style.spacing));
    if (style.width) scroller.style.setProperty(props[2],style.width+"px");
    scroller.dataset.readFace = style.face;
    scroller.dataset.readPaper = style.paper;
    return () => {
      props.forEach((p,i) => scroller.style.setProperty(p,previous[i]));
      delete scroller.dataset.readFace; delete scroller.dataset.readPaper;
    };
  },[style,scroller]);
  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown",outside,true);
    document.addEventListener("focusin",outside,true);
    return () => {
      document.removeEventListener("pointerdown",outside,true);
      document.removeEventListener("focusin",outside,true);
    };
  }, [open]);

  function slider(name: string, key: "size"|"spacing"|"width", min: number, max: number, step:number) {
    const value = style[key] ?? base[key];
    return <label>{name}<output>{key === "spacing" ? value.toFixed(2) : Math.round(value) + " px"}</output>
      <input type="range" aria-label={name} min={min} max={max} step={step} value={value} onChange={e => update({[key]:+e.target.value})}/>
    </label>;
  }
  return <div className="reader-appearance" ref={root} onKeyDown={e => {
    if (open) { e.stopPropagation(); if (e.key === "Escape") { e.preventDefault();close(); } }
  }}>
    <button className="reader-aa" type="button" ref={trigger} title="Reading appearance" aria-label="Reading appearance"
      aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}>Aa</button>
    {open && <section role="group" id={id} aria-label="Reading appearance">
      <header><strong>Reading appearance</strong>
        <button type="button" aria-label="Reset reading appearance" title="Reset to app settings" onClick={() => update(readingStyle({}))}><RotateCcw size={15}/></button>
        <button type="button" aria-label="Close reading appearance" onClick={close}><X size={16}/></button>
      </header>
      <div role="group" aria-label="Reading font">
        {(["Default","Serif","Sans"] as const).map(face =>
          <button type="button" key={face} aria-pressed={face===style.face} onClick={() => update({face})}>{face}</button>)}
      </div>
      {slider("Text size","size",14,28,1)}
      {slider("Line spacing","spacing",1.25,2.25,.05)}
      {slider("Line width","width",480,1040,10)}
      <div role="group" aria-label="Reading background">
        {(["Theme","Warm","Night"] as const).map(paper =>
          <button type="button" key={paper} aria-pressed={paper===style.paper} onClick={() => update({paper})}><i data-paper={paper}/>{paper}</button>)}
      </div>
    </section>}
  </div>;
}
