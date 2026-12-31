import React, { useEffect, useLayoutEffect, useState } from "react";
import { StateField } from "@codemirror/state";
import { Decoration, EditorView, WidgetType } from "@codemirror/view";
import { ArrowUpRight, ChevronRight, Link2 } from "lucide-react";
import { getAPI } from "../../utils/api";
import { getNoteName } from "../../utils/helpers";
import "./noteReferences.css";

// A block widget participates in CodeMirror's height map, without adding a
// source line. Retain its portal across edits and cached-view reactivation.
class ReferenceSlot extends WidgetType {
  readonly host = document.createElement("div");
  toDOM() { return this.host; }
  atEnd(length: number) {
    return Decoration.set([Decoration.widget({ widget: this, block: true, side: 2 }).range(length)]);
  }
}

export const noteReferencesField = StateField.define<{
  slot: ReferenceSlot;
  decorations: ReturnType<ReferenceSlot["atEnd"]>;
}>({
  create(state) {
    const slot = new ReferenceSlot();
    return { slot, decorations: slot.atEnd(state.doc.length) };
  },
  update(value, transaction) {
    if (!transaction.docChanged) return value;
    return { slot: value.slot, decorations: value.slot.atEnd(transaction.newDoc.length) };
  },
  provide: field => EditorView.decorations.from(field, value => value.decorations),
});

export function linkedContext(text: string, targetPath: string) {
  const target = getNoteName(targetPath).toLowerCase();
  const links = /\[\[([^#|\]\r\n]+)(?:#[^|\]\r\n]*)?(?:\|([^\]\r\n]*))?\]\]/g;
  let match;
  while ((match = links.exec(text))) {
    if (getNoteName(match[1].trim()).toLowerCase() !== target) continue;
    const from = text.slice(Math.max(0, match.index - 90), match.index).split("\n").pop()!;
    const to = text.slice(links.lastIndex, links.lastIndex + 140).split("\n")[0];
    return { before: from.replace(/^\s*(?:#{1,6}|[-*+])\s+/, ""), link: match[2] || match[1], after: to };
  }
  return null;
}

const PAGE = 5;
type Mention = { path: string; context: ReturnType<typeof linkedContext>; unavailable?: boolean };

function MentionPage({ paths, path, onOpen, view }: {
  paths: string[];
  path: string;
  onOpen: (source: string) => void;
  view?: EditorView;
}) {
  const [rows, setRows] = useState<Mention[]>();
  useEffect(() => {
    let current = true;
    const load = async () => {
      const mentions: Mention[] = [];
      for (const source of paths) {
        try {
          const content = await getAPI().readFile(source);
          if (!current) return;
          mentions.push({ path: source, context: linkedContext(content, path) });
        } catch {
          if (!current) return;
          mentions.push({ path: source, context: null, unavailable: true });
        }
      }
      setRows(mentions);
    };
    void load();
    return () => { current = false; };
  }, [path, paths]);
  useLayoutEffect(() => { view?.requestMeasure(); }, [rows, view]);

  if (!rows) return <p role="status">Loading mentions…</p>;
  return rows.map(({ path: source, context, unavailable }) => (
    <button className="note-reference-row" type="button" key={source} onClick={event => {
      // Keep the source pane's click handler from reselecting its old tab.
      event.stopPropagation();
      onOpen(source);
    }}>
      <span>
        <strong>{getNoteName(source)}</strong>
        <small>{source.split("/").slice(0, -1).join(" / ")}</small>
        <ArrowUpRight size={15} aria-hidden />
      </span>
      {context
        ? <span>{context.before}<mark>{context.link}</mark>{context.after}</span>
        : unavailable && <span>Preview unavailable</span>}
    </button>
  ));
}

export function NoteReferences({ path, onOpen, view }: {
  path: string;
  onOpen: (source: string) => void;
  view?: EditorView;
}) {
  const [expanded, setExpanded] = useState(false);
  const [paths, setPaths] = useState<string[] | null>();
  const [start, setStart] = useState(0);
  const page = React.useMemo(() => paths?.slice(start, start + PAGE), [paths, start]);

  // Fetch only on explicit expansion. Use the existing backlink index, never
  // walk the tree or read source notes from other pages.
  useEffect(() => {
    if (!expanded) return;
    let current = true;
    getAPI().getBacklinks(path).then(
      result => { if (current) setPaths(result); },
      () => { if (current) setPaths(null); },
    );
    return () => { current = false; };
  }, [expanded, path]);
  useLayoutEffect(() => { view?.requestMeasure(); }, [expanded, page, view]);

  return (
    <section className="note-references" aria-label="Note references" contentEditable={false}>
      <button type="button" className="note-references-toggle" aria-expanded={expanded}
        onClick={() => { setPaths(undefined); setStart(0); setExpanded(!expanded); }}>
        <Link2 size={16} aria-hidden /> Backlinks
        {paths && <small>{paths.length}</small>}
        <ChevronRight size={15} aria-hidden />
      </button>
      {expanded && (
        paths === null ? <p role="status">Couldn’t load backlinks. Close and reopen to try again.</p>
        : paths === undefined ? <p role="status">Finding backlinks…</p>
        : paths.length === 0 ? <p role="status">No other notes link here yet.</p>
        : <>
          {page && <MentionPage key={start} paths={page} path={path} onOpen={onOpen} view={view} />}
          {paths.length > PAGE && <div className="note-references-pages">
            <button type="button" disabled={!start} onClick={() => setStart(start - PAGE)}>Previous</button>
            <span aria-live="polite">{start + 1}–{Math.min(paths.length, start + PAGE)} of {paths.length}</span>
            <button type="button" disabled={start + PAGE >= paths.length} onClick={() => setStart(start + PAGE)}>Next</button>
          </div>}
        </>
      )}
    </section>
  );
}
