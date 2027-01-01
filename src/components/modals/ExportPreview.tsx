import React, { useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, FileDown, X } from "lucide-react";
import type { FileEntry } from "../../types";
import { getAPI } from "../../utils/api";
import { buildMarkdownPdfHtml, getPdfDefaultPath } from "../../utils/pdfExport";
import { initialStyle, sheetGeometry, stylePages, type ExportStyle } from "../../utils/exportPages";
import "./ExportPreview.css";

export interface ExportRequest { notePath: string; title: string; markdown: string }
interface Props extends ExportRequest {
  vaultPath: string; vaultFiles: FileEntry[]; close(): void; saved(): void;
}
export function ExportPreview({ title, markdown, notePath, vaultPath, vaultFiles, close, saved }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const page = useRef<HTMLIFrameElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [settings, setSettings] = useState(initialStyle);
  const [count, setCount] = useState(1);
  const [number, setNumber] = useState(1);
  const [scale, setScale] = useState(.55);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const { width, height, column } = sheetGeometry(settings);
  const html = useMemo(() => {
    try { return buildMarkdownPdfHtml({title, markdown, notePath, vaultPath, vaultFiles}); }
    catch { return ""; }
  }, [title, markdown, notePath, vaultPath, vaultFiles]);
  const srcDoc = useMemo(() => stylePages(html,settings,true), [html, settings]);
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([{contentRect:r}]) => {
      setScale(Math.min(1, r.width/width, r.height/height));
    });
    observer.observe(stage.current!);
    return () => observer.disconnect();
  }, [width,height]);
  function select(n: number) {
    const main = page.current?.contentDocument?.querySelector("main");
    if (main) main.scrollLeft = (n-1)*column;
    setNumber(n);
  }
  function measure() {
    const main = page.current?.contentDocument?.querySelector("main");
    if (!main) return;
    setCount(Math.max(1,Math.round(main.scrollWidth / column))); select(1);
  }
  function change(patch: Partial<ExportStyle>) {
    setSettings(current => ({...current,...patch}));
  }
  async function save() {
    if (busy || !html) return;
    setBusy(true); setError("");
    try {
      const result = await getAPI().exportMarkdownPdf({
        html:stylePages(html,settings,false), defaultPath:getPdfDefaultPath(vaultPath,notePath), paperSize:settings.paper,
      });
      if (!result.canceled && result.filePath && dialog.current?.open) { close(); saved(); }
    } catch { setError("Could not export this PDF. Native PDF export requires Linux WebKitGTK."); }
    finally { setBusy(false); }
  }
  return <dialog className="oo-export motion-dialog" ref={dialog} aria-label="Export to PDF"
    onKeyDown={event => event.stopPropagation()} onCancel={event => {event.preventDefault(); if (!busy) close();}}>
    <header><FileDown size={19}/><strong>Export to PDF</strong><span>{title}</span>
      <button type="button" aria-label="Close export" disabled={busy} onClick={close}><X size={18}/></button>
    </header>
    <div className="export-workspace">
      <div className="export-display">
        <div className="export-stage" ref={stage}>
          <div style={{width:width*scale, height:height*scale}}>
            <iframe title="Page preview" tabIndex={-1} sandbox="allow-same-origin" ref={page} srcDoc={srcDoc}
              onLoad={measure} style={{ width, height, transform:"scale(" + scale + ")" }} />
          </div>
        </div>
        <nav aria-label="Preview pages">
          <button disabled={number <= 1} aria-label="Previous page" onClick={() => select(number-1)}><ChevronLeft size={17}/></button>
          <span aria-live="polite">{number} / {count}</span>
          <button disabled={number >= count} aria-label="Next page" onClick={() => select(number+1)}><ChevronRight size={17}/></button>
        </nav>
      </div>
      <form onSubmit={e => {e.preventDefault(); void save();}}>
        <label>Paper size<select value={settings.paper} onChange={e => change({paper:e.target.value as ExportStyle["paper"]})}>
          <option>Letter</option><option>A4</option></select></label>
        <label>Margins<select value={settings.margin} onChange={e => change({margin:+e.target.value})}>
          {[10,18,25].map(m => <option value={m} key={m}>{m} mm</option>)}</select></label>
        <label>Typeface<select value={settings.serif ? "Serif" : "Sans serif"} onChange={e => change({serif:e.target.value==="Serif"})}>
          <option>Sans serif</option><option>Serif</option></select></label>
        <label>Text size<select value={settings.size} onChange={e => change({size:+e.target.value})}>
          {[10,11,12,13,14,16].map(s => <option key={s} value={s}>{s} pt</option>)}</select></label>
        <label>Theme<select value={settings.tone} onChange={e => change({tone:e.target.value as ExportStyle["tone"]})}>
          <option>Paper</option><option>Warm</option><option>Onyx</option></select></label>
        <label className="export-chapters"><input type="checkbox" checked={settings.chapters} onChange={e => change({chapters:e.target.checked})}/>
          Start level 2 headings on a new page</label>
        {(!html || error) && <p role="alert">{error || "Could not prepare this note for export."}</p>}
        <button className="export-save" type="submit" disabled={!html || busy}>{busy ? "Exporting…" : "Export PDF"}</button>
      </form>
    </div>
  </dialog>;
}
