import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { isolateHistory } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { ArrowDown, ArrowUp, ArrowUpDown, PanelLeft, Search, Table2, X } from "lucide-react";
import { sourceString } from "../../utils/sourceFormat";
import { tableChanges, tableSheet, type TableRow, type TableSheet } from "./tableWorkspaceSource";
import "./tableWorkspace.css";

interface Props {
  host: React.RefObject<HTMLDivElement | null>;
  editor: React.RefObject<EditorView | null>;
  content: React.RefObject<string>;
  path: string;
  generation: number;
  readOnly?: boolean;
  onChange: (content: string) => void;
}

interface Session {
  sheet: TableSheet;
  source: string;
  opener: HTMLElement;
  table: HTMLTableElement;
  writer: EditorView | null;
}

// A reading pane beside its editor must apply changes to that exact editor's
// undo history. Never send a whole-file reader snapshot over a newer draft.
function findWriter({ host, editor, path, generation }: Props) {
  if (editor.current?.dom.dataset.notePath === path && editor.current.dom.isConnected) return editor.current;
  const app = host.current?.closest(".studio-app");
  const peer = Array.from(app?.querySelectorAll<HTMLElement>(".leaf-editor-host .cm-editor") ?? [])
    .find(el => el.dataset.notePath === path && el.dataset.vaultGeneration === String(generation) &&
      el.style.display !== "none" && el.parentElement?.style.display !== "none");
  return peer ? EditorView.findFromDOM(peer) : null;
}

export function TableWorkspace(props: Props) {
  const [session, setSession] = useState<Session | null>(null);
  const { host, content, generation, path, onChange, readOnly } = props;

  useEffect(() => {
    const pane = host.current;
    if (!pane) return;
    const open = (event: Event) => {
      if (!(event.target instanceof HTMLTableElement) || !event.target.rows.length) return;
      const { opener, line } = (event as CustomEvent).detail;
      const table = event.target;
      const writer = findWriter(props);
      const source = line && writer ? sourceString(writer.state) : content.current;
      const sheet = tableSheet(source, table, line);
      setSession({ sheet, source, table, opener, writer });
    };
    pane.addEventListener("studio:table-workspace", open);
    return () => pane.removeEventListener("studio:table-workspace", open);
  }, [host, generation, path]);

  if (!session) return null;
  const { source, sheet, writer } = session;
  const editable = sheet.mapped && !readOnly && !writer?.state.readOnly;
  function save(rows: TableRow[]) {
    const changes = tableChanges(sheet, rows);
    if (changes.length) {
      if (!editable || findWriter(props) !== writer) return false;
      if (writer) {
        if (writer.state.readOnly || sourceString(writer.state) !== source) return false;
        writer.dispatch({ changes, annotations: isolateHistory.of("full"), userEvent: "input.table" });
      } else {
        if (content.current !== source) return false;
        onChange(sourceString(sheet.state.update({ changes }).state));
      }
    }
    setSession(null);
    return true;
  }

  return <ExpandedTable session={session} editable={editable} onSave={save} onClose={() => setSession(null)} />;
}

type Sort = { column: number; ascending: boolean };
const compare = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

function ExpandedTable({ session, editable, onSave, onClose }: {
  session: Session;
  editable: boolean;
  onSave: (rows: TableRow[]) => boolean;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState(session.sheet.rows);
  const [query, setQuery] = useState("");
  const [pinned, setPinned] = useState(true);
  const [sort, setSort] = useState<Sort>();
  const [editing, setEditing] = useState<{ row: TableRow; column: number }>();
  const [error, setError] = useState(false);
  const header = rows[0];
  const changed = rows.some((row, i) => row.cells.some((v, j) => v !== session.sheet.rows[i].cells[j]));
  const visible = useMemo(() => {
    const term = query.trim().toLocaleLowerCase();
    const items = rows.slice(1).filter(row => !term || row.display.some(cell => cell.toLocaleLowerCase().includes(term)));
    if (sort) items.sort((a, b) => compare.compare(a.display[sort.column], b.display[sort.column]) * (sort.ascending ? 1 : -1));
    return items;
  }, [rows, query, sort]);

  useLayoutEffect(() => {
    const el = dialog.current!;
    const { opener, table } = session;
    const scroller = table.closest<HTMLElement>(".cm-scroller,.editor-preview-scroller");
    const top = scroller?.scrollTop ?? 0;
    const frame = table.parentElement;
    const left = frame?.scrollLeft ?? 0;
    el.showModal();
    search.current?.focus({ preventScroll: true });
    return () => {
      el.close();
      if (opener?.isConnected) opener.focus({ preventScroll: true });
      if (scroller) scroller.scrollTop = top;
      if (frame) frame.scrollLeft = left;
    };
  }, [session]);

  function commit(row: TableRow, column: number, value: string) {
    setEditing(undefined);
    if (value === row.cells[column]) return;
    const cells = row.cells.slice();
    const display = row.display.slice();
    cells[column] = value;
    display[column] = value;
    setRows(current => current.map(item => item === row ? { ...row, cells, display } : item));
  }

  function cell(row: TableRow, column: number) {
    const label = (row === header ? "Header" : "Row " + (row.line - header.line - 1)) +
      ", " + (header.display[column] || "Column " + (column + 1));
    const text = row.display[column];
    if (!editable) return <span>{text}</span>;
    if (editing?.row === row && editing.column === column) return (
      <input autoFocus aria-label={label} defaultValue={row.cells[column]}
        onFocus={e => e.target.select()}
        onBlur={e => commit(row, column, e.target.value)}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Escape" || e.key === "Enter") {
            e.stopPropagation();
            e.preventDefault();
            const parent = e.currentTarget.parentElement!;
            if (e.key === "Escape") e.currentTarget.value = row.cells[column];
            e.currentTarget.blur();
            requestAnimationFrame(() => parent.querySelector("button")?.focus({ preventScroll: true }));
          }
        }} />
    );
    return <button className="expanded-value" aria-label={"Edit " + label + (text ? ", " + text : "")}
      onClick={() => setEditing({ row, column })}>{text || "\u00a0"}</button>;
  }

  return (
    <dialog className="expanded-table" ref={dialog} aria-label="Expanded table" aria-modal="true"
      onCancel={e => { e.preventDefault(); onClose(); }}
      onKeyDown={e => {
        e.stopPropagation();
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Escape") { e.preventDefault(); onClose(); }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
          e.preventDefault();
          search.current?.select();
        }
      }}>
      <header>
        <Table2 aria-hidden="true" size={18} />
        <strong>Table</strong>
        <span role="status">{query ? visible.length + " of " : ""}{rows.length - 1} {rows.length === 2 ? "row" : "rows"}</span>
        <label>
          <Search aria-hidden="true" size={16} />
          <input ref={search} type="search" aria-label="Search table" placeholder="Search table" value={query}
            onChange={e => setQuery(e.target.value)} />
        </label>
        {header.cells.length > 1 && <button aria-label="Freeze first column" title="Freeze first column"
          aria-pressed={pinned} onClick={() => setPinned(!pinned)}><PanelLeft size={16} /></button>}
        <button aria-label="Close table" title="Close table (Esc)" onClick={onClose}><X size={18} /></button>
      </header>
      <div className="expanded-scroll" data-pinned={pinned && header.cells.length > 1 || undefined}>
        <table>
          <thead><tr>{header.display.map((name, column) => {
            const sorted = sort?.column === column;
            const Icon = !sorted ? ArrowUpDown : sort.ascending ? ArrowUp : ArrowDown;
            const label = (sorted ? sort.ascending ? "Sort descending by " : "Clear sorting by " : "Sort ascending by ") + (name || "column " + (column + 1));
            return <th scope="col" key={column} style={{ textAlign: session.sheet.alignment[column] }} aria-sort={sorted ? sort.ascending ? "ascending" : "descending" : undefined}>
              <div>{cell(header, column)}
                <button aria-label={label} title={label} onClick={() => setSort(sorted && !sort.ascending ? undefined : { column, ascending: !sorted })}><Icon size={14} /></button>
              </div>
            </th>;
          })}</tr></thead>
          <tbody>{visible.map(row => (
            <tr key={row.line}>{row.display.map((_, col) => (
              <td key={col} style={{ textAlign: session.sheet.alignment[col] }}>{cell(row, col)}</td>
            ))}</tr>
          ))}</tbody>
        </table>
        {!visible.length && <p>{query ? "No matching rows" : "No rows yet"}</p>}
      </div>
      <footer>
        {error ? <span role="alert">The note changed. Reopen the table to edit the latest version.</span>
          : <span>{!editable ? "Read only" : sort ? "Sorting only affects this view" : "Select a cell to edit"}</span>}
        {sort && <button onClick={() => setSort(undefined)}>Clear sort</button>}
        {(changed || editing) && <button onClick={onClose}>Discard</button>}
        <button className="expanded-done" onClick={() => { if (!onSave(rows)) setError(true); }}>{changed || editing ? "Save changes" : "Done"}</button>
      </footer>
    </dialog>
  );
}
