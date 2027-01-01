import React, { useEffect, useMemo, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { captureFiles } from "../../utils/quickCapture";
import { noteTasks, toggleTask, type TaskContext, type VaultTask } from "../../utils/vaultTasks";
import type { FileEntry } from "../../types";

type Props = { tree: FileEntry[]; context: TaskContext; activePath: string | null; live: string; open(path: string, line: number): void };

export function VaultTasks({ tree, context, activePath, live, open }: Props) {
  const files = useMemo(() => captureFiles(tree), [tree]);
  const [groups, setGroups] = useState(new Map<string, VaultTask[]>());
  const [folder, setFolder] = useState("");
  const [filter, setFilter] = useState("Open");
  const [version, refresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [limit, setLimit] = useState(80);
  const latest = useRef(context);
  latest.current = context;
  useEffect(() => {
    let stopped = false;
    const ctx = latest.current;
    setLoading(true); setError("");
    async function scan() {
      const result = new Map<string, VaultTask[]>();
      let missed = 0;
      for (let i = 0; i < files.notes.length; i += 4) {
        if (stopped || !ctx.ownsVault()) return;
        await Promise.all(files.notes.slice(i, i + 4).map(async path => {
          try {
            const saved = await ctx.api.readFile(path);
            if (stopped || !ctx.ownsVault()) return;
            const tab = ctx.tabs().find(t => t.path === path && ctx.drafts.get(t.id));
            const tasks = noteTasks(tab ? ctx.drafts.get(tab.id)!.toString() : saved);
            if (tasks.length) result.set(path, tasks);
          } catch { missed++; }
        }));
        if (i % 40 === 0) await new Promise(resolve => setTimeout(resolve, 0));
      }
      if (stopped || !ctx.ownsVault()) return;
      setGroups(result); setLoading(false);
      if (missed) setError("Could not read " + missed + " notes.");
    }
    void scan();
    return () => { stopped = true; };
  }, [files, version]);

  const visible = useMemo(() => files.notes.flatMap(path => {
    if (folder && !path.startsWith(folder + "/")) return [];
    const tasks = path === activePath && live ? noteTasks(live) : groups.get(path) ?? [];
    return tasks.filter(task => filter === "All" || task.done === (filter === "Done")).map(task => ({path,task}));
  }), [groups, files, folder, filter, activePath, live]);
  async function toggle(path: string, task: VaultTask) {
    if (busy || loading) return;
    setBusy(true); setError("");
    try {
      const next = await toggleTask(path, task, context);
      setGroups(prev => new Map(prev).set(path, noteTasks(next)));
    } catch (e) { setError(e instanceof Error ? e.message : "Could not update this task."); }
    finally { setBusy(false); }
  }
  return <section className="vault-tasks" aria-label="Vault tasks">
    <div className="task-filters">
      <select aria-label="Filter by folder" value={folder} onChange={e => setFolder(e.target.value)}>
        {files.folders.map(name => <option value={name} key={name}>{name || "All folders"}</option>)}
      </select>
      <button type="button" aria-label="Refresh tasks" disabled={loading || busy} onClick={() => refresh(v => v+1)}><RefreshCw size={15}/></button>
    </div>
    <div className="task-filters task-states">
      {["Open","Done","All"].map(name => <button type="button" key={name} aria-pressed={filter === name} onClick={() => setFilter(name)}>{name}</button>)}
    </div>
    {error && <p role="alert">{error}</p>}
    {loading ? <p role="status">Finding tasks…</p> : !visible.length ? <p className="note-tools-empty">No tasks in this view.</p> :
      visible.slice(0,limit).map(({path,task},i) => <React.Fragment key={path + ":" + task.line}>
        {path !== visible[i-1]?.path && <h3 title={path}>{path.replace(/\.md$/i, "")}</h3>}
        <div className="task-line">
          <input type="checkbox" checked={task.done} disabled={busy} aria-label={task.label} onChange={() => void toggle(path,task)}/>
          <button type="button" title={path + " · Line " + task.line} onClick={() => open(path,task.line)}>{task.label}</button>
        </div>
      </React.Fragment>)}
    {visible.length > limit && <button type="button" onClick={() => setLimit(n => n+80)}>Show more tasks</button>}
  </section>;
}
