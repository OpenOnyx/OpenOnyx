import { isolateHistory } from "@codemirror/commands";
import type { DraftStatus } from "../context/DraftStatus";
import type { FileEntry } from "../types";
import type { DesktopAPI } from "../types/desktop";
import type { EditorState } from "@codemirror/state";
import { sourceString } from "./sourceFormat";

export interface GalleryItem {
  path: string;
  name: string;
  category: string;
}

function validPart(value: string) {
  return !!value.trim() && !value.trim().startsWith(".") && !/[\\/:*?"<>|\u0000-\u001f]/.test(value);
}

export function templateCatalog(entries: FileEntry[], configured: string) {
  const requested = configured.trim().replace(/^\/+|\/+$/g, "") || "templates";
  let root = "";
  const categories: string[] = [];
  const items: GalleryItem[] = [];
  if (requested.startsWith("__") || !requested.split("/").every(validPart)) {
    return { folder: "", categories, items };
  }
  // Resolve the configured directory component by component, preserving the
  // actual casing on disk. Only its descendants may become templates.
  let files = entries;
  for (const part of requested.split("/")) {
    const folder: FileEntry | undefined = files.find(f => f.isDirectory && f.name === part)
      ?? files.find(f => f.isDirectory && f.name.toLowerCase() === part.toLowerCase());
    root += (root ? "/" : "") + (folder?.name ?? part);
    files = folder?.children ?? [];
  }
  function collect(children: FileEntry[], category: string) {
    for (const file of children) {
      const relative = (category ? category + "/" : "") + file.name;
      if (!validPart(file.name) || file.path !== root + "/" + relative) continue;
      if (file.isDirectory) {
        categories.push(relative);
        collect(file.children ?? [], relative);
      } else if (/\.md$/i.test(file.name) && !/\.excalidraw\.md$/i.test(file.name)) {
        items.push({ path: file.path, name: file.name.slice(0, -3), category });
      }
    }
  }
  collect(files, "");
  return { folder: root, categories: categories.sort(), items: items.sort((a, b) => a.path.localeCompare(b.path)) };
}

// CodeMirror offsets count CRLF as one character and exclude the BOM.
export function templateSource(state: EditorState) {
  const note = sourceString(state);
  const { from, to } = state.selection.main;
  if (from === to) return { note, selection: "" };
  const offset = (position: number) => {
    let extra = note.startsWith("\uFEFF") ? 1 : 0;
    for (const match of note.matchAll(/\r\n/g)) {
      if (match.index! >= position + extra) break;
      extra++;
    }
    return position + extra;
  };
  return { note, selection: note.slice(offset(from), offset(to)) };
}

// Append via the active writer so undo and autosave see one ordinary edit.
export function insertTemplate(drafts: DraftStatus, path: string | undefined, content: string) {
  const pane = drafts.focusedPane();
  const view = pane?.view();
  if (!path || !pane || pane.path !== path || !view || !pane.editing || pane.busy() ||
      view.state.readOnly || view.composing || drafts.panesAt(path).filter(p => p.editing).length !== 1) {
    throw new Error("Open the note in one editable pane to insert this template.");
  }
  const from = view.state.doc.length;
  const insert = (from ? "\n" : "") + content.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  view.dispatch({
    changes: { from, insert },
    selection: { anchor: from + insert.length },
    scrollIntoView: true,
    annotations: isolateHistory.of("full"),
    userEvent: "input.template",
  });
}

export async function saveTemplate(
  api: Pick<DesktopAPI, "fileExists" | "createFile" | "readFile">,
  catalog: ReturnType<typeof templateCatalog>, name: string, category: string, source: string,
  current: () => boolean,
) {
  const title = name.trim().replace(/\.md$/i, "").trim();
  const group = category.trim();
  const valid = (entry: string) => validPart(entry) && entry === entry.trim() && !entry.endsWith(".");
  if (!catalog.folder || !valid(title) || /\.excalidraw$/i.test(title) ||
      (group && !group.split("/").every(valid))) {
    throw new Error("Use a template name and category inside your templates folder.");
  }
  if (!source.trim()) throw new Error("Choose a nonempty selection or note.");
  const path = [catalog.folder, group, title + ".md"].filter(Boolean).join("/");
  const conflict = () => new Error("That template already exists. Choose a different name.");
  function check() {
    if (!current()) throw new Error("The active note changed. Reopen Templates.");
  }
  check();
  if (catalog.items.some(item => item.path.toLowerCase() === path.toLowerCase()) ||
      await api.fileExists(path)) throw conflict();
  check();
  // Native create uses create_new and treats AlreadyExists as success.
  // Never fall back to writeFile, even if a concurrent creator won.
  await api.createFile(path, source);
  check();
  if (await api.readFile(path) !== source) throw conflict();
  check();
  return path;
}
