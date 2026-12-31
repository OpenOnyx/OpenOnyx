// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { EditorView } from "@codemirror/view";
import { history, undo } from "@codemirror/commands";
import { DraftStatus } from "../src/context/DraftStatus";
import { NoteSnapshot } from "../src/utils/boundedTextCache";
import { sourceDocument, sourceString } from "../src/utils/sourceFormat";
import { dailyNoteDetails } from "../src/utils/dailyNote";
import { captureFiles, saveCapture, type CaptureDraft } from "../src/utils/quickCapture";
import { DEFAULT_SETTINGS } from "../src/types/settings";
import type { FileEntry } from "../src/types";

const path = "Plans/Log.md";
const files = { notes: [path], folders: ["", "Plans"] };
function setup() {
  const disk = new Map([[path, "First\r\nSecond\n"]]);
  const api = {
    fileExists: vi.fn(async (key: string) => disk.has(key)),
    createFile: vi.fn(async (key: string, body = "") => { if (!disk.has(key)) disk.set(key, body); }),
    readFile: vi.fn(async (key: string) => disk.get(key) ?? ""),
    writeFile: vi.fn(async (key: string, body: string) => { disk.set(key, body); }),
  };
  const settings = { ...DEFAULT_SETTINGS, dailyNoteDateFormat: "DD-MM-YYYY", dailyNoteLocation: "/Journal/", dailyNoteTemplate: "Template" };
  const drafts = new DraftStatus();
  const tabs = [{ path, id: "A", isModified: false }];
  const ownsVault = vi.fn(() => true);
  const save = (input: Partial<CaptureDraft> = {}) => saveCapture(
    { path, mode: "append", tags: "", title: "", text: "One\nTwo", folder: "", ...input },
    files, { settings, drafts, api, tabs: () => tabs, ownsVault },
  );
  return { save, api, disk, drafts, settings, tabs, ownsVault };
}

it("creates a new note in its folder without replacing an existing or unindexed empty file", async () => {
  const { disk, save, api } = setup();
  disk.set("Plans/Log 2.md", "");
  const result = await save({ mode: "new", title: "Log.md", folder: "Plans", tags: "#alpha, beta alpha" });
  expect(result.path).toBe("Plans/Log 3.md");
  expect(disk.get(result.path)).toBe("One\nTwo\n\n#alpha #beta\n");
  expect(disk.get("Plans/Log 2.md")).toBe("");
  expect(api.writeFile).not.toHaveBeenCalled();
  expect((await save({ mode: "new", text: "## Fold/scan: today" })).path).toBe("Fold scan today.md");
});

it("filters unsuitable files and rejects traversal, blank bodies and missing targets", async () => {
  const { save, api, disk } = setup();
  const entries = [path, "X.excalidraw.md", "P.pdf", "__fake__.md", ".trash/A.md"].map(path => ({ path }));
  expect(captureFiles(entries as FileEntry[]).notes).toEqual([path]);
  await expect(save({ text: " \n" })).rejects.toThrow();
  await expect(save({ mode: "new", title: "../rename" })).rejects.toThrow();
  await expect(save({ mode: "new", folder: "../" })).rejects.toThrow();
  await expect(save({ path: "../delete.md" })).rejects.toThrow();
  disk.delete(path);
  await expect(save()).rejects.toThrow();
  expect(api.createFile).not.toHaveBeenCalled();
  expect(api.writeFile).not.toHaveBeenCalled();
});

it("applies configured daily paths and templates once and respects the plugin switch", async () => {
  const { disk, settings, save, api } = setup();
  expect(dailyNoteDetails(settings, new Date(2030, 0, 3)).path).toBe("Journal/03-01-2030.md");
  disk.set("Template.md", "# Today\n\n");
  const daily = await save({ mode: "daily" });
  expect(daily.path).toBe(dailyNoteDetails(settings).path);
  expect(disk.get(daily.path)).toBe("# Today\n\nOne\nTwo\n");
  await save({ mode: "daily", text: "Three" });
  expect(disk.get(daily.path)).toBe("# Today\n\nOne\nTwo\n\nThree\n");
  expect(api.createFile).toHaveBeenCalledTimes(1);
  settings.coreDailyNotes = false;
  await expect(save({ mode: "daily" })).rejects.toThrow();
});

it("keeps existing mixed line endings and updates an open reader", async () => {
  const { drafts, disk, save } = setup();
  const refreshReader = vi.fn();
  drafts.mountPane("A", { path, focused: true, editing: false, view: () => null, busy: () => false, refreshReader });
  await save();
  expect(disk.get(path)).toBe("First\r\nSecond\n\r\nOne\r\nTwo\r\n");
  expect(refreshReader).toHaveBeenCalledWith(disk.get(path));
});

it("adds to the live unsaved document as a single undo step with selection and BOM intact", async () => {
  const { save, drafts, api } = setup();
  const loaded = sourceDocument("\uFEFFDirty\r\n");
  const view = new EditorView({ parent: document.body, doc: loaded.doc, extensions: [loaded.extension, history()] });
  try {
    drafts.mountPane("A", { path, focused: true, editing: true, view: () => view, busy: () => false, refreshReader() {} });
    view.dispatch({ changes: { from: view.state.doc.length, insert: "local" }, selection: { anchor: 3, head: 1 }, userEvent: "input.type" });
    drafts.edit("A", NoteSnapshot.fromState(view.state));
    await save();
    expect(sourceString(view.state)).toBe("\uFEFFDirty\r\nlocal\r\n\r\nOne\r\nTwo\r\n");
    expect(view.state.selection.main).toMatchObject({ anchor: 3, head: 1 });
    expect(undo(view)).toBe(true);
    expect(sourceString(view.state)).toBe("\uFEFFDirty\r\nlocal");
    drafts.edit("A", new NoteSnapshot("Someone else's draft"));
    await expect(save()).rejects.toThrow(/saving/);
    expect(api.writeFile).not.toHaveBeenCalled();
  } finally { view.destroy(); }
});

it("leaves stale and inactive drafts alone, even if the disk or vault changes mid-read", async () => {
  const { save, api, tabs, drafts, ownsVault } = setup();
  tabs[0].isModified = true;
  await expect(save()).rejects.toThrow(/saving/);
  tabs[0].isModified = false;
  drafts.edit("A", new NoteSnapshot("Dirty"));
  await expect(save()).rejects.toThrow(/saving/);
  drafts.saved("A", drafts.get("A"));
  api.readFile.mockResolvedValueOnce("Older revision");
  await expect(save()).rejects.toThrow(/saving/);
  api.readFile.mockImplementationOnce(async () => { ownsVault.mockReturnValue(false); return "First"; });
  await expect(save()).rejects.toThrow(/vault/);
  expect(api.writeFile).not.toHaveBeenCalled();
  expect(api.createFile).not.toHaveBeenCalled();
});

it("detects a creation race without overwriting the winner", async () => {
  const { save, api, disk } = setup();
  api.createFile.mockImplementationOnce(async key => { disk.set(key, "Other note"); });
  await expect(save({ mode: "new", title: "Already taken" })).rejects.toThrow(/taken/);
  expect(disk.get("Already taken.md")).toBe("Other note");
  expect(api.writeFile).not.toHaveBeenCalled();
});
