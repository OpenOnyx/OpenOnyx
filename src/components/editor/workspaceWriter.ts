import type React from "react";
import { EditorView } from "@codemirror/view";

export interface WorkspaceProps {
  host: React.RefObject<HTMLDivElement | null>;
  editor: React.RefObject<EditorView | null>;
  content: React.RefObject<string>;
  path: string;
  generation: number;
  readOnly?: boolean;
  onChange: (content: string) => void;
}

// A reading pane beside its editor must apply changes to that exact editor's
// undo history. Never send a whole-file reader snapshot over a newer draft.
export function findWriter({ host, editor, path, generation }: Pick<WorkspaceProps, "host" | "editor" | "path" | "generation">) {
  if (editor.current?.dom.dataset.notePath === path && editor.current.dom.dataset.vaultGeneration === String(generation) && editor.current.dom.isConnected) return editor.current;
  const app = host.current?.closest(".studio-app");
  const peer = Array.from(app?.querySelectorAll<HTMLElement>(".leaf-editor-host .cm-editor") ?? [])
    .find(el => el.dataset.notePath === path && el.dataset.vaultGeneration === String(generation) &&
      el.style.display !== "none" && el.parentElement?.style.display !== "none");
  return peer ? EditorView.findFromDOM(peer) : null;
}
