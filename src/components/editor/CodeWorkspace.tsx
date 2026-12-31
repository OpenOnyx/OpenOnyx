import React, { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { EditorView } from "@codemirror/view";
import { isolateHistory } from "@codemirror/commands";
import { EditorState } from "@codemirror/state";
import { Check, Copy, ListOrdered, Search, WrapText, X } from "lucide-react";
import { getAPI } from "../../utils/api";
import { sourceDocument, sourceString } from "../../utils/sourceFormat";
import { languageRange, type CodeRequest } from "./codeFence";
import { codeLanguages, languageEntry, languageLabel } from "./codeLanguages";
import { highlightSnippet } from "./codeTools";
import { findWriter, type WorkspaceProps } from "./workspaceWriter";

interface Session {
  request: CodeRequest;
  apply?: (key: string, props: WorkspaceProps) => boolean;
}

function prepare(request: CodeRequest, props: WorkspaceProps): Session {
  if (request.action === "expand" || props.readOnly) return { request };
  const writer = findWriter(props);
  if (writer && (writer.state.readOnly || !writer.state.facet(EditorView.editable))) return { request };
  if (request.line !== undefined && !writer) return { request };
  const source = request.line && writer ? sourceString(writer.state) : props.content.current;
  const { doc, extension } = sourceDocument(source);
  const range = languageRange(doc, request);
  if (!range) return { request };

  return { request, apply(key, current) {
    if (current.readOnly || !request.opener.isConnected || findWriter(current) !== writer) return false;
    if (!codeLanguages.some(item => item.key === key)) return false;
    if (languageEntry(request.info)?.key === key) return true;
    const changes = { ...range, insert: key };
    if (writer) {
      if (writer.state.readOnly || !writer.state.facet(EditorView.editable) || sourceString(writer.state) !== source) return false;
      writer.dispatch({ changes, annotations: isolateHistory.of("full"), userEvent: "input.codeLanguage" });
    } else {
      if (current.content.current !== source) return false;
      const state = EditorState.create({ doc, extensions: extension });
      current.onChange(sourceString(state.update({ changes }).state));
    }
    return true;
  } };
}

export function CodeWorkspace(props: WorkspaceProps) {
  const [session, setSession] = useState<Session | null>(null);
  const { host, path, generation, readOnly } = props;
  useEffect(() => {
    const pane = host.current;
    if (!pane) return;
    const open = (event: Event) => {
      const request = (event as CustomEvent<CodeRequest>).detail;
      if (!request?.opener || event.target !== request.opener || !pane.contains(request.opener)) return;
      setSession(prepare(request, props));
    };
    pane.addEventListener("studio:code-workspace", open);
    return () => pane.removeEventListener("studio:code-workspace", open);
  }, [host, path, generation, readOnly]);
  if (!session) return null;
  return <CodeDialog session={session} close={() => setSession(null)}
    choose={key => session.apply?.(key, props) ?? false} />;
}

function CodeDialog({ session, close, choose }: {
  session: Session;
  close: () => void;
  choose: (key: string) => boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { request } = session;
  const picker = request.action === "language";
  useLayoutEffect(() => {
    const el = dialog.current!;
    const { opener } = request;
    const scroller = opener.closest(".cm-scroller,.editor-preview-scroller");
    const top = scroller?.scrollTop;
    el.showModal();
    const position = () => {
      if (!picker) return;
      const box = opener.getBoundingClientRect();
      const y = box.bottom + el.offsetHeight + 16 <= innerHeight ? box.bottom + 6 : box.top - el.offsetHeight - 6;
      el.style.left = Math.max(8, Math.min(box.left, innerWidth - el.offsetWidth - 8)) + "px";
      el.style.top = Math.max(8, Math.min(y, innerHeight - el.offsetHeight - 8)) + "px";
    };
    position();
    window.addEventListener("resize", position);
    el.querySelector<HTMLElement>("input, [data-close]")?.focus({ preventScroll: true });
    return () => {
      window.removeEventListener("resize", position);
      el.close();
      if (opener.isConnected) opener.focus({ preventScroll: true });
      else scroller?.querySelector<HTMLElement>(".cm-content")?.focus({ preventScroll: true });
      if (scroller && top !== undefined) scroller.scrollTop = top;
    };
  }, [request, picker]);

  return <dialog ref={dialog} aria-label={picker ? "Code language" : "Expanded code"}
    className={"code-workspace " + (picker ? "code-picker" : "code-expanded")}
    onCancel={e => { e.preventDefault(); close(); }}
    onKeyDown={e => {
      e.stopPropagation();
      if (e.key === "Escape" && !e.nativeEvent.isComposing) { e.preventDefault(); close(); }
    }}
    onClick={e => {
      if (e.target !== e.currentTarget) return;
      const box = e.currentTarget.getBoundingClientRect();
      if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) close();
    }}
  >
    {picker ? <LanguagePicker info={request.info} disabled={!session.apply} choose={choose} close={close} /> :
      <ExpandedCode request={request} close={close} />}
  </dialog>;
}

function LanguagePicker({ info, disabled, choose, close }: {
  info: string;
  disabled: boolean;
  choose: (key: string) => boolean;
  close: () => void;
}) {
  const id = useId();
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(Math.max(0, codeLanguages.indexOf(languageEntry(info)!)));
  const [stale, setStale] = useState(false);
  const items = codeLanguages.filter(item => [item.key, item.name, ...item.aliases ?? []]
    .some(term => term.toLowerCase().includes(query.trim().toLowerCase())));
  useLayoutEffect(() => {
    document.getElementById(id + index)?.scrollIntoView?.({ block: "nearest" });
  }, [index, id, query]);

  function commit(key: string) {
    if (choose(key)) close();
    else setStale(true);
  }
  if (disabled || stale) {
    return <div className="code-picker-notice">
      <span role="status">{stale ? "The note changed. Reopen the language picker." :
        "Language changes are unavailable for this block."}</span>
      <button type="button" data-close onClick={close}>Close</button>
    </div>;
  }
  return <>
    <label>
      <Search size={15} aria-hidden />
      <input role="combobox" aria-label="Search languages" placeholder="Search languages…"
        autoComplete="off" spellCheck={false} value={query} aria-expanded="true"
        aria-controls={id} aria-activedescendant={items.length ? id + index : undefined}
        onChange={e => { setQuery(e.target.value); setIndex(0); }}
        onKeyDown={e => {
          if (!items.length || e.nativeEvent.isComposing) return;
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            setIndex((index + items.length + (e.key === "ArrowDown" ? 1 : -1)) % items.length);
          } else if (e.key === "Enter") {
            e.preventDefault();
            if (!e.repeat) commit(items[index].key);
          }
        }} />
    </label>
    <div role="listbox" id={id} aria-label="Languages">
      {items.map((item, i) => <button type="button" key={item.key} id={id + i} role="option"
        aria-selected={languageEntry(info) === item} tabIndex={-1} data-active={i === index}
        onMouseDown={e => e.preventDefault()} onClick={() => commit(item.key)}>
        {item.name}
        {languageEntry(info) === item && <Check size={15} aria-hidden />}
      </button>)}
      {!items.length && <p role="status">No matching language</p>}
    </div>
  </>;
}

function ExpandedCode({ request, close }: { request: CodeRequest; close: () => void }) {
  const code = useRef<HTMLElement>(null);
  const [wrap, setWrap] = useState(request.wrap);
  const [numbers, setNumbers] = useState(request.numbers);
  const [feedback, setFeedback] = useState("");
  const { info, text } = request;
  useLayoutEffect(() => {
    code.current!.textContent = text;
    highlightSnippet(code.current!, info, numbers);
  }, [text, info, numbers]);
  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(""), 1600);
    return () => window.clearTimeout(timer);
  }, [feedback]);
  async function copy() {
    try {
      await getAPI().writeClipboardText(text);
      setFeedback("Copied");
    } catch { setFeedback("Copy failed"); }
  }
  return <>
    <div className="code-expanded-header">
      <strong>{languageLabel(info)}</strong>
      <button type="button" title="Show line numbers" aria-label="Show line numbers"
        aria-pressed={numbers} onClick={() => setNumbers(!numbers)}><ListOrdered size={16} /></button>
      <button type="button" title="Wrap lines" aria-label="Wrap lines"
        aria-pressed={wrap} onClick={() => setWrap(!wrap)}><WrapText size={16} /></button>
      <button type="button" aria-live="polite" onClick={copy}>
        {feedback === "Copied" ? <Check size={16} /> : <Copy size={16} />}{feedback || "Copy code"}
      </button>
      <button type="button" data-close aria-label="Close expanded code" title="Close" onClick={close}><X size={17} /></button>
    </div>
    <pre tabIndex={0} data-wrap={wrap}><code ref={code} /></pre>
  </>;
}
