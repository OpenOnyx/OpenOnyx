import type { PaneNode } from '../types';

export interface StartupWorkspace {
  paneTree: PaneNode;
  activeTabId: string | null;
  focusedLeafId: string;
}

/** Restore visible notes before requesting a vault-wide tree/index scan. */
export async function readStartupWorkspace(options: {
  getVaultPath: () => Promise<string | null>;
  readWorkspace: () => Promise<StartupWorkspace | null>;
  readNote: (path: string) => Promise<string>;
  activePaths: (tree: PaneNode) => string[];
  restoreNotes: boolean;
  isCurrent: (vault: string) => boolean;
}) {
  const vault = await options.getVaultPath();
  if (!vault || !options.isCurrent(vault)) return null;
  let workspace: StartupWorkspace | null = null;
  let paths: string[] = [];
  if (options.restoreNotes) {
    try {
      workspace = await options.readWorkspace();
      if (workspace?.paneTree) paths = options.activePaths(workspace.paneTree);
    } catch {
      // A damaged layout must not prevent opening the vault itself.
      workspace = null;
    }
  }
  if (!options.isCurrent(vault)) return null;
  const contents = new Map<string, string>();
  if (workspace?.paneTree) {
    await Promise.all([...new Set(paths)].map(async path => {
      try { contents.set(path, await options.readNote(path)); }
      catch { /* The visible leaf handles missing or unreadable files as usual. */ }
    }));
  }
  return options.isCurrent(vault) ? { vault, workspace, contents } : null;
}
