import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CopyPlus, History, X } from "lucide-react";
import { getAPI } from "../../utils/api";
import { computeLineDiff } from "../../utils/diff";
import { diffIsSmall, historyKey, revisions, type Revision } from "../../utils/noteHistory";
import "./NoteHistory.css";

interface Props {
  vault: string; path: string; text: string;
  close(): void; open(path: string): void;
}

export function NoteHistory({ vault, path, text, close, open }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const key = historyKey(vault, path);
  const [rows, setRows] = useState<Revision[]>([]);
  const [selected, select] = useState(0);
  const [busy, setBusy] = useState(true);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState("");
  const row = rows[selected];
  const lines = useMemo(() => row && row.text !== text && diffIsSmall(row.text, text) ? computeLineDiff(row.text,text) : null, [row,text]);
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useEffect(() => {
    let stopped = false;
    revisions(key,"read").then(list => {
      if (!stopped) { setRows(list); select(list.length > 1 && list[0].text === text ? 1 : 0); }
    }).catch(() => setError("Could not load local history.")).finally(() => setBusy(false));
    return () => { stopped = true; };
  },[key]);
  async function update(remove: boolean) {
    setBusy(true); setError("");
    try {
      if (!remove) localStorage.setItem(key, "on");
      const list = await revisions(key, remove ? "forget" : "track", text);
      if (remove) localStorage.removeItem(key);
      setRows(list); select(0); setConfirm(false);
    } catch (e) { setError(e instanceof Error ? e.message : "History unavailable."); }
    finally { setBusy(false); }
  }
  async function copy() {
    if (!row || busy) return;
    setBusy(true); setError("");
    const api = getAPI();
    const stamp = new Date().toISOString().slice(0,19).replace("T", " ").replace(/:/g, "-");
    const name = path.replace(/\.md$/i, "") + " (restored " + stamp + ").md";
    const current = async () => await api.getVaultPath() === vault && !!dialog.current?.open;
    try {
      if (!await current() || await api.fileExists(name) || !await current()) throw new Error();
      await api.createFile(name,row.text);
      if (!await current() || await api.readFile(name) !== row.text || !await current()) throw new Error();
      close(); open(name);
    } catch { setError("Could not verify the restored copy. Your original is unchanged."); }
    finally { setBusy(false); }
  }
  return <dialog ref={dialog} aria-label="Note history" className="oo-history motion-dialog" onCancel={e => {
    e.preventDefault(); if (!busy) close();
  }} onKeyDown={e => e.stopPropagation()}>
    <header><History size={18}/><strong>Note history</strong><span>{path}</span>
      <button disabled={busy} onClick={close} aria-label="Close history"><X size={18}/></button></header>
    {error && <p role="alert">{error}</p>}
    {!row ? <section>
      <h2>{busy ? "Loading…" : "Keep versions on this device"}</h2>
      <p>Save up to 25 recent versions of this note at its current path. Local copies stay on this device until you clear them.</p>
      <button disabled={busy} className="history-primary" onClick={() => void update(false)}>Start history</button>
    </section> : <>
      <main>
        <nav aria-label="Saved versions">{rows.map((r,i) =>
          <button key={r.at + "-" + i} aria-pressed={selected === i} onClick={() => select(i)}>
            {new Date(r.at).toLocaleString(undefined,{day:"numeric", month:"short",year:"numeric",hour:"2-digit", minute:"2-digit",second:"2-digit"})}
          </button>)}</nav>
        <article key={row.at}>
          <p>{row.text === text ? "Same as current note" : lines ? "Changes since this version" : "Saved version · large note"}</p>
          {lines ? lines.map((l,i) =>
            <div key={i} className={l.type}>{l.type === "removed" ? "− " : l.type === "added" ? "+ " : ""}
              {l.words ? l.words.map((w,j) => <span key={j} className={w.type}>{w.content}</span>) : l.content}</div>
          ) : row.text}
        </article>
      </main>
      <footer>
        {confirm ? <>
          <span>Delete all local versions?</span><button onClick={() => setConfirm(false)}>Cancel</button>
          <button disabled={busy} onClick={() => void update(true)}>Delete history</button>
        </> : <>
          <button onClick={() => setConfirm(true)}>Stop and clear…</button>
          <button className="history-primary" disabled={busy} onClick={() => void copy()}><CopyPlus size={16}/>Restore as copy</button>
        </>}
      </footer>
    </>}
  </dialog>;
}
