import React, { useId, useLayoutEffect, useMemo, useState } from "react";
import { EditorState } from "@codemirror/state";
import { isolateHistory } from "@codemirror/commands";
import type { EditorView } from "@codemirror/view";
import { Check, ChevronRight, Link2, Plus, X } from "lucide-react";
import { sourceDocument, sourceString } from "../../utils/sourceFormat";
import { findWriter } from "./workspaceWriter";
import { addProperty, noteProperties, propertyChanges, propertyHeader, type NoteProperty } from "./notePropertySource";
import "./inlineNoteProperties.css";

interface Props {
  source: string;
  host: React.RefObject<HTMLDivElement | null>;
  editor: React.RefObject<EditorView | null>;
  content: React.RefObject<string>;
  path: string;
  generation: number;
  readOnly: boolean;
  notes?: { name: string; path: string }[];
  onOpen?: (path: string) => void;
  onChange: (next: string) => void;
}
interface Edit {
  field?: NoteProperty;
  source: string;
  writer: EditorView | null;
  name: string;
  value: string;
}

const statuses = ["Not started", "In progress", "On hold", "Done"];
const label = (text: string) => text.replace(/^\[\[|\]\]$/g, "");

export function InlineNoteProperties(props: Props) {
  const { editor, readOnly, notes = [], onOpen } = props;
  // The editor publishes its content on a debounce. Keep quick toggles and
  // immediate undo in sync with the writer while that prop catches up.
  const [local, setLocal] = useState<string>();
  const source = local ?? props.source;
  useLayoutEffect(() => {
    setLocal(undefined);
    const writer = findWriter(props);
    if (!writer) return;
    const refresh = () => setLocal(sourceString(writer.state));
    writer.dom.addEventListener("studio:properties-changed", refresh);
    return () => writer.dom.removeEventListener("studio:properties-changed", refresh);
  }, [props.path, props.generation, props.source, editor]);
  const [open, setOpen] = useState(false);
  const [edit, setEdit] = useState<Edit>();
  const [error, setError] = useState("");
  const id = useId();
  const raw = propertyHeader(source)?.raw;
  const fields = useMemo(() => raw ? noteProperties(raw).fields : [], [raw]);

  useLayoutEffect(() => { editor.current?.requestMeasure(); }, [open, edit, error, fields, editor]);
  if (!raw) return null;

  function start(field?: NoteProperty): Edit {
    return { field, source, writer: findWriter(props), name: field?.key ?? "",
      value: field?.tokens.map(t => t.value).join(", ") ?? "" };
  }
  function cancel() {
    setEdit(undefined);
    setError("");
  }
  function commit(change: Edit) {
    try {
      const writer = findWriter(props);
      if (readOnly || writer !== change.writer || writer?.state.readOnly || !props.host.current?.isConnected ||
        source !== change.source || !raw || (writer ? sourceString(writer.state) : props.content.current) !== source) {
        throw new Error("This note changed. Cancel and reopen the property to edit it.");
      }
      const changes = change.field ? propertyChanges(raw, change.field, change.value)
        : addProperty(raw, change.name.trim(), change.value);
      if (changes.length && writer) {
        writer.dispatch({ changes, annotations: isolateHistory.of("full"), userEvent: "input.property" });
      } else if (changes.length) {
        const { doc, extension } = sourceDocument(source);
        const state = EditorState.create({ doc, extensions: [extension] });
        const next = sourceString(state.update({ changes }).state);
        props.content.current = next;
        setLocal(next);
        props.onChange(next);
      }
      cancel();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not change this property.");
    }
  }

  function form(draft: Edit) {
    const kind = draft.field?.kind;
    const list = kind === "related" || kind === "status" ? id + "-options" : undefined;
    return <form className="inline-property-form" onSubmit={event => {
      event.preventDefault();
      commit(draft);
    }} onKeyDown={event => {
      if (!event.nativeEvent.isComposing && event.key === "Escape") {
        event.preventDefault();
        cancel();
      }
    }}>
      {!draft.field && <input aria-label="Property name" placeholder="Name" autoFocus required
        value={draft.name} onChange={event => setEdit({ ...draft, name: event.target.value })} />}
      <input type={kind === "date" ? "date" : "text"} autoFocus={!!draft.field}
        aria-label={draft.field?.key ?? "Property value"}
        placeholder={kind === "tags" || kind === "related" ? "Separate with commas" : "Value"}
        list={list} value={draft.value}
        onChange={event => setEdit({ ...draft, value: event.target.value })} />
      {list && <datalist id={list}>{kind === "related" ?
        notes.filter(note => note.path.endsWith(".md") && note.path !== props.path &&
          note.path.toLowerCase().includes(label(draft.value).toLowerCase())).slice(0, 25)
          .map(note => <option key={note.path} value={note.path.replace(/\.md$/i, "")}/>)
        : statuses.map(value => <option value={value} key={value}/>)}</datalist>}
      <button type="submit" aria-label="Save property" title="Save property"><Check size={16}/></button>
      <button type="button" aria-label="Cancel property edit" title="Cancel" onClick={cancel}><X size={16}/></button>
    </form>;
  }

  function control(field: NoteProperty) {
    const { key, kind, tokens } = field;
    const current = tokens[0]?.value ?? "";
    if (kind === "source") return <small>Edit in Source</small>;
    if (kind === "checkbox") return <input type="checkbox" aria-label={key} disabled={readOnly || !!edit}
      checked={current.toLowerCase() === "true"} onChange={event => commit({ ...start(field), value: String(event.target.checked) })}/>;
    if (kind === "status" && !readOnly) return <select aria-label={key} value={current} disabled={!!edit}
      onChange={event => {
        const change = start(field);
        if (event.target.value === "__custom__") setEdit(change);
        else commit({ ...change, value: event.target.value });
      }}>
      {Array.from(new Set([current, ...statuses])).map(value => <option key={value} value={value}>{value || "None"}</option>)}
      <option value="__custom__">Custom…</option>
    </select>;
    const chips = kind === "related" || kind === "tags";
    return <>
      <button type="button" className="inline-property-value" aria-label={"Edit " + key}
        disabled={readOnly || !!edit} onClick={() => { setError(""); setEdit(start(field)); }}>
        {chips ? tokens.map(({ value }, i) => <span key={i}>{label(value)}</span>) : current}
        {!tokens.length || (!chips && !current) ? "Empty" : null}
      </button>
      {kind === "related" && onOpen && tokens.map(({ value }, i) => {
        const target = label(value).split(/[|#]/)[0];
        const matching = notes.filter(note => note.path === target + ".md" || note.name === target);
        if (matching.length !== 1) return null;
        const title = "Open " + target;
        return <button type="button" key={i} title={title} aria-label={title}
          onClick={() => onOpen(matching[0].path)}><Link2 size={15}/></button>;
      })}
    </>;
  }

  return <section aria-label="Note properties" className="inline-properties" contentEditable={false}
    onKeyDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()}>
    <button type="button" className="inline-property-toggle" aria-expanded={open}
      onClick={() => { cancel(); setOpen(!open); }}>
      <ChevronRight size={15}/> Properties <small>{fields.length}</small>
    </button>
    {open && <div className="inline-property-fields">
      {fields.map((field, index) => <div className="inline-property-row" key={index}>
        <span>{field.key}</span><div>
          {edit?.field?.key === field.key ? form(edit) : control(field)}
        </div>
      </div>)}
      {edit && !edit.field && form(edit)}
      {edit && edit.source !== source && !fields.some(field => field.key === edit.field?.key) && edit.field &&
        <button type="button" onClick={cancel}>Dismiss stale edit</button>}
      {!readOnly && !edit && <button type="button" onClick={() => { setError(""); setEdit(start()); }}>
        <Plus size={14}/> Add property
      </button>}
      {error && <p role="alert">{error}</p>}
    </div>}
  </section>;
}
