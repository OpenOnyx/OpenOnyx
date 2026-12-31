import { isolateHistory } from "@codemirror/commands";
import type { DraftStatus } from "../context/DraftStatus";
import type { FileEntry, Tab } from "../types";
import type { DesktopAPI } from "../types/desktop";
import type { AppSettings } from "../types/settings";
import { dailyNoteDetails } from "./dailyNote";
import { sourceString } from "./sourceFormat";

export interface CaptureDraft {
  mode: "new" | "append" | "daily";
  text: string;
  tags: string;
  title: string;
  folder: string;
  path: string;
}

export interface CaptureContext {
  api: Pick<DesktopAPI, "createFile" | "writeFile" | "fileExists" | "readFile">;
  drafts: DraftStatus;
  settings: AppSettings;
  tabs: () => readonly Pick<Tab, "id" | "path" | "isModified">[];
  ownsVault: () => boolean;
}

const safePath = (path: string) => !path.startsWith("__") &&
  !/[\\:\u0000-\u001f]/.test(path) && path.split("/").every(part => part && !part.startsWith("."));
const isNote = (path: string) => safePath(path) && /\.md$/i.test(path) && !/\.excalidraw\.md$/i.test(path);

export function captureFiles(tree: FileEntry[]) {
  const notes: string[] = [], folders = [""];
  function collect(entries: FileEntry[]) {
    for (const file of entries) {
      if (file.isDirectory && safePath(file.path)) {
        folders.push(file.path);
        collect(file.children ?? []);
      } else if (!file.isDirectory && isNote(file.path)) notes.push(file.path);
    }
  }
  collect(tree);
  return { notes: notes.sort(), folders: folders.sort() };
}

function captureBody(draft: CaptureDraft) {
  if (!draft.text.trim()) throw new Error("Write something to capture.");
  const tags = new Set(draft.tags.split(/[,\s]+/).filter(Boolean).map(word => word.replace(/^#/, "")));
  if (Array.from(tags).some(tag => !/^[\p{L}\p{M}\p{N}_/-]+$/u.test(tag))) {
    throw new Error("Separate tags with spaces or commas. Use letters, numbers, /, - or _.");
  }
  const body = draft.text.replace(/\r\n?/g, "\n");
  return tags.size ? body.replace(/\n+$/, "") + "\n\n#" + Array.from(tags).join(" #") : body;
}

// Preserve the destination byte-for-byte, including its BOM and mixed endings.
function suffix(source: string, body: string) {
  const eol = source.match(/\r\n?|\n/)?.[0] ?? "\n";
  const gap = !source || source === "\uFEFF" || /[\r\n]{2}$/.test(source.slice(-4).replace(/\r\n/g, "\n"))
    ? "" : /[\r\n]$/.test(source) ? "\n" : "\n\n";
  return (gap + body + (body.endsWith("\n") ? "" : "\n")).replace(/\n/g, eol);
}

export type CaptureResult = { path: string; content?: string; templateMissing?: boolean };

export async function saveCapture(
  draft: CaptureDraft, files: ReturnType<typeof captureFiles>, context: CaptureContext,
): Promise<CaptureResult> {
  const { api, drafts, settings, tabs, ownsVault } = context;
  function check() {
    if (!ownsVault()) throw new Error("The vault changed. Reopen Quick capture.");
  }
  const openTabs = (path: string) => tabs().filter(tab => tab.path === path);
  const busy = () => new Error("This note has another edit in progress. Finish saving it and try again.");
  const body = captureBody(draft);
  check();
  async function create(path: string, content: string, templateMissing = false) {
    check();
    if (!isNote(path) || openTabs(path).length) throw busy();
    await api.createFile(path, content);
    check();
    // Native create is exclusive but also reports success for an existing file.
    if (await api.readFile(path) !== content) throw new Error("This name is already taken. Try again.");
    return { path, content, templateMissing };
  }

  if (draft.mode === "new") {
    if (!files.folders.includes(draft.folder)) throw new Error("Choose a folder in this vault.");
    const title = draft.title.trim().replace(/\.md$/i, "");
    if (draft.title.trim() && (!title || /[\\/:*?"<>|\u0000-\u001f]/.test(title) || !isNote(title + ".md"))) {
      throw new Error("Use a note title without a path or special characters.");
    }
    const suggested = draft.text.trim().split(/\r?\n/, 1)[0].replace(/^[#\s._]+/, "")
      .replace(/[\\/:*?"<>|]/g, " ").replace(/\s+/g, " ").trim();
    const name = title || Array.from(suggested).slice(0, 48).join("") || "Quick capture";
    const base = (draft.folder ? draft.folder + "/" : "") + name;
    for (let n = 1; n <= 1000; n++) {
      const path = base + (n === 1 ? "" : " " + n) + ".md";
      if (!isNote(path)) throw new Error("Choose a different title.");
      if (files.notes.includes(path) || openTabs(path).length) continue;
      const exists = await api.fileExists(path);
      check();
      if (!exists) return create(path, suffix("", body));
    }
    throw new Error("Choose a different title.");
  }

  const daily = draft.mode === "daily" ? dailyNoteDetails(settings) : null;
  const path = daily?.path ?? draft.path;
  if (!isNote(path) || (daily ? settings.coreDailyNotes === false : !files.notes.includes(path))) {
    throw new Error("Choose a Markdown note in this vault.");
  }
  const exists = await api.fileExists(path);
  check();
  if (!exists) {
    if (!daily || files.notes.includes(path)) throw new Error("This note is no longer available.");
    let initial = daily.initial, missing = false;
    if (daily.templatePath) {
      if (!isNote(daily.templatePath)) throw new Error("Choose a daily note template inside this vault.");
      try {
        initial = (await api.readFile(daily.templatePath)) || initial;
      } catch { missing = true; }
    }
    return create(path, initial + suffix(initial, body), missing);
  }

  const writers = drafts.panesAt(path).filter(pane => pane.editing);
  if (writers.length > 1 || writers.some(pane => pane.busy())) throw busy();
  const writer = writers[0]?.view();
  if (writers.length && (!writer || writer.state.readOnly || writer.composing)) throw busy();
  const disk = await api.readFile(path);
  check();
  if (writer) {
    const panes = drafts.panesAt(path).filter(pane => pane.editing);
    if (panes.length !== 1 || panes[0].busy() || panes[0].view() !== writer ||
        writer.state.readOnly || writer.composing) throw busy();
    const source = sourceString(writer.state);
    const snapshots = openTabs(path).flatMap(tab => drafts.get(tab.id) ?? []);
    if (snapshots.length ? snapshots.some(note => note.toString() !== source) : source !== disk) throw busy();
    writer.dispatch({
      changes: { from: writer.state.doc.length, insert: suffix(source, body) },
      selection: writer.state.selection,
      annotations: isolateHistory.of("full"),
      userEvent: "input.capture",
      scrollIntoView: false,
    });
    return { path };
  }

  function assertClean() {
    check();
    if (openTabs(path).some(tab => tab.isModified || drafts.get(tab.id)) ||
        drafts.panesAt(path).some(pane => pane.editing || pane.busy())) throw busy();
  }
  assertClean();
  const content = disk + suffix(disk, body);
  if (await api.readFile(path) !== disk) throw busy();
  assertClean();
  await api.writeFile(path, content);
  if (ownsVault()) drafts.panesAt(path).forEach(pane => pane.refreshReader(content));
  return { path, content };
}
