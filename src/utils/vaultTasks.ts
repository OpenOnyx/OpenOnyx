import { markdownLanguage } from "@codemirror/lang-markdown";
import { isolateHistory } from "@codemirror/commands";
import type { CaptureContext } from "./quickCapture";
import { sourceString } from "./sourceFormat";

export type VaultTask = { line: number; original: string; column: number; label: string; done: boolean };
export type TaskContext = Pick<CaptureContext, "api" | "tabs" | "drafts" | "ownsVault"> & {
  saved(path: string, content: string): void;
};

export function noteTasks(source: string): VaultTask[] {
  if (!/\[[ xX]\]/.test(source)) return [];
  const doc = source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const found: VaultTask[] = [];
  const meta = /^---[ \t]*\n[\s\S]*?\n(?:---|\.\.\.)[ \t]*(?:\n|$)/.exec(doc)?.[0].length ?? 0;
  let start = 0, line = 1;
  markdownLanguage.parser.parse(doc).iterate({ enter(node) {
    if (node.name !== "TaskMarker" || node.from < meta) return;
    for (let end = doc.indexOf("\n", start); end >= 0 && end < node.from; end = doc.indexOf("\n", start)) {
      start = end + 1; line++;
    }
    const end = doc.indexOf("\n", start);
    const original = doc.slice(start, end < 0 ? undefined : end);
    const column = node.from - start + 1;
    found.push({ line, original, column, label: original.slice(column + 2).trim() || "Untitled task", done: original[column] !== " " });
  } });
  return found;
}

export function taskEdit(source: string, task: VaultTask) {
  const current = noteTasks(source).find(t => t.line === task.line);
  if (!current || current.original !== task.original || current.column !== task.column) throw new Error("The source changed. Refresh tasks and try again.");
  const lines = source.split(/(\r\n?|\n)/);
  const index = 2 * (task.line - 1);
  const offset = task.column + (index === 0 && source.startsWith("\uFEFF") ? 1 : 0);
  const insert = current.done ? " " : "x";
  lines[index] = lines[index].slice(0, offset) + insert + lines[index].slice(offset + 1);
  return { content: lines.join(""), insert };
}

export async function toggleTask(path: string, task: VaultTask, ctx: TaskContext) {
  const { drafts, api, ownsVault } = ctx;
  const busy = () => new Error("This note changed or is busy. Refresh tasks after it saves.");
  if (!ownsVault()) throw busy();
  const disk = await api.readFile(path);
  if (!ownsVault()) throw busy();
  const panes = () => drafts.panesAt(path);
  const tabs = () => ctx.tabs().filter(t => t.path === path);
  const writers = panes().filter(p => p.editing);
  if (writers.length) {
    const view = writers[0].view();
    if (writers.length !== 1 || writers[0].busy() || !view || view.composing || view.state.readOnly) throw busy();
    const source = sourceString(view.state);
    const pending = tabs().flatMap(t => drafts.get(t.id) ?? []);
    if (pending.length ? pending.some(d => d.toString() !== source) : disk !== source) throw busy();
    const { content, insert } = taskEdit(source, task);
    const pos = view.state.doc.line(task.line).from + task.column;
    view.dispatch({ changes: { from: pos, to: pos + 1, insert }, scrollIntoView: false,
      annotations: isolateHistory.of("full"), userEvent: "input.task" });
    return content;
  }
  const { content } = taskEdit(disk, task);
  if (await api.readFile(path) !== disk || !ownsVault() || panes().some(p => p.busy() || p.editing) ||
    tabs().some(t => t.isModified || drafts.get(t.id))) throw busy();
  await api.writeFile(path, content);
  if (ownsVault()) {
    panes().forEach(p => p.refreshReader(content));
    ctx.saved(path, content);
  }
  return content;
}
