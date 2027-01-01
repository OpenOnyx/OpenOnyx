import { buildSearch } from './vault-search';
import { createSearchSession } from './search-session';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import type {
  DesktopAPI,
  OpenDialogOptions,
  SaveDialogOptions,
  SaveDialogReturnValue,
} from '../types/desktop';
import { createTauriCoreApi } from './tauri-core-api';
import { tauriVault, type VaultChange, type VaultEntry } from './tauri-vault';
import { createVaultDocumentIndex } from './vault-document-index';

function subscribeEvent<T>(eventName: string, handler: (payload: T) => void): () => void {
  let active = true;
  let unlisten: (() => void) | undefined;
  void listen<T>(eventName, (event) => {
    if (active) handler(event.payload);
  }).then((fn) => {
    if (active) unlisten = fn;
    else fn();
  }).catch(() => {});
  return () => {
    active = false;
    unlisten?.();
  };
}

/** Native Tauri desktop bridge implementing the complete DesktopAPI contract. */
export function createTauriPreviewApi(project = (import.meta.env.VITE_MARKDOWN_PROJECTION ?? '1') === '1'): DesktopAPI {
  const { readBacklinkPaths, ...core } = createTauriCoreApi(() => invalidate());
  const names = (tree: VaultEntry[]): string[] => tree.flatMap((entry) => entry.isDirectory ? names(entry.children ?? []) : entry.path.toLowerCase().endsWith('.md') ? [entry.path] : []);
  const basename = (path: string) => path.split('/').pop()!.replace(/\.md$/i, '');
  const paths = async () => names(await core.getFileTree());
  const index = createVaultDocumentIndex({ paths, read: core.readFile, readMetadataBatch: core.readMetadataBatch });
  const session = createSearchSession({ paths, readBinary: core.readBinary });
  let revision = 0;
  let switching = 0;
  let uncertain = false;
  let selectionTail = Promise.resolve();
  const invalidate = (path?: string) => {
    if (path && !/\.md$/i.test(path)) return;
    revision++;
    index.invalidate(path);
    session.invalidate();
  };
  // Serialize only operations which can replace the adapter's selected root.
  // Count queued switches immediately so there is no readable gap between them.
  function ordered<T>(run: () => Promise<T>): Promise<T> {
    const result = selectionTail.then(run);
    selectionTail = result.then(() => {}, () => {});
    return result;
  }
  const reconcile = async () => {
    const root = await core.getVaultPath();
    uncertain = false;
    return root;
  };
  function transition<T>(run: () => Promise<T>): Promise<T> {
    switching++;
    invalidate();
    return ordered(async () => {
      try {
        const result = await run();
        uncertain = false;
        return result;
      } catch (error) {
        // A lost reply may follow a successful backend commit.
        uncertain = true;
        try { await reconcile(); } catch { /* keep derived reads blocked */ }
        throw error;
      } finally {
        invalidate();
        switching--;
      }
    });
  }
  function acquire() {
    const owner = revision;
    const check = () => {
      if (switching || uncertain || revision !== owner) throw new Error('Vault changed during indexing');
    };
    check();
    return check;
  }
  const appWindow = getCurrentWindow();
  const menuListeners = new Map<string, Array<() => void>>();

  const api: DesktopAPI = {
    ...core,
    setVaultPath: path => transition(() => core.setVaultPath(path)),
    getVaultPath: () => ordered(reconcile),
    async writeFile(path: string, content: string) { await core.writeFile(path, content); invalidate(path); },
    async writeBinary(path, content) { await core.writeBinary(path, content); invalidate(path); },
    async createFile(path: string, content?: string) { await core.createFile(path, content); invalidate(); },
    async deleteFile(path: string) { await core.deleteFile(path); invalidate(); },
    async trashFile(path: string) { await core.trashFile(path); invalidate(); },
    async deleteDirectory(path: string) { await core.deleteDirectory(path); invalidate(); },
    async renameFile(from: string, to: string) { await core.renameFile(from, to); invalidate(); },
    onVaultFileChanges(callback: (changes: VaultChange[]) => void) {
      return core.onVaultFileChanges((changes) => {
        if (changes.some(change => change.isDirectory || change.type === 'rename' || /\.md$/i.test(change.path))) invalidate();
        callback(changes);
      });
    },
    startFileDrag: (relativePath: string) => {
      void invoke<void>('start_file_drag', { relativePath }).catch((error) => {
        console.error('[Tauri] Failed to start file drag:', error);
      });
    },
    showSaveDialog: (options: SaveDialogOptions) =>
      invoke<SaveDialogReturnValue>('show_save_dialog', { options }),
    openPath: (targetPath: string) =>
      invoke<string>('open_path', { targetPath }),
    showItemInFolder: (targetPath: string) =>
      invoke<void>('show_item_in_folder', { targetPath }),
    renamePath: (oldPath: string, newPath: string) => transition(async () => {
      const result = await invoke<{ success: true }>('rename_vault_path', { oldPath, newPath });
      await reconcile();
      return result;
    }),
    onMenuEvent: (channel: string, callback: (...args: any[]) => void) => {
      const unlisten = subscribeEvent<unknown>(channel, () => callback());
      const existing = menuListeners.get(channel) ?? [];
      existing.push(unlisten);
      menuListeners.set(channel, existing);
    },
    removeMenuListener: (channel: string) => {
      const list = menuListeners.get(channel);
      if (!list) return;
      for (const unlisten of list) unlisten();
      menuListeners.delete(channel);
    },
    minimizeWindow: () => { void appWindow.minimize(); },
    maximizeWindow: () => { void appWindow.toggleMaximize(); },
    closeWindow: () => { void appWindow.close(); },
    isMaximized: () => appWindow.isMaximized(),
    isFullScreen: () => appWindow.isFullscreen(),
    onFullScreenChange: (callback: (isFullScreen: boolean) => void) => {
      let active = true;
      let lastState: boolean | null = null;
      let unlisten: (() => void) | undefined;
      const check = async () => {
        if (!active || typeof appWindow.isFullscreen !== 'function') return;
        const current = await appWindow.isFullscreen().catch(() => null);
        if (active && current !== null && current !== lastState) {
          lastState = current;
          callback(current);
        }
      };
      if (typeof appWindow.onResized === 'function') {
        void appWindow.onResized(() => { void check(); }).then((fn) => {
          if (active) unlisten = fn;
          else fn();
        }).catch(() => {});
      }
      return () => {
        active = false;
        unlisten?.();
      };
    },
    writeClipboardText: (text: string) => invoke<void>('clipboard_write', { text }),
    readClipboardText: () => invoke<string>('clipboard_read'),
    openExternal: (url: string) => invoke<void>('open_external', { url }),
    getSystemPath: (name: string) => invoke<string>('system_path', { name }),
    dataFetch: (url: string) => invoke<string>('data_fetch', { url }),
    exportMarkdownPdf: (params: { html: string; defaultPath?: string; paperSize?: "Letter" | "A4" }) =>
      invoke<{ canceled: boolean; filePath: string | null }>('export_markdown_pdf', { params }),
    async networkRequest(params: any) {
      const res = await invoke<{
        status: number;
        headers: Record<string, string>;
        text: string;
        json: any;
        bytes: number[];
      }>('network_request', { params });
      return {
        status: res.status,
        headers: res.headers,
        text: res.text,
        json: res.json,
        arrayBuffer: new Uint8Array(res.bytes).buffer,
      };
    },
    ollamaRequest: (params: { url: string; method?: string; body?: string }) =>
      invoke<{ status: number; text: string }>('ollama_request', { params }),
    thoughtModel: {
      build: (vaultPath: string, numClusters?: number) =>
        invoke('thought_model_build', { vaultPath, numClusters }),
      status: (jobId: string) =>
        invoke('thought_model_status', { jobId }),
      themes: (jobId: string) =>
        invoke('thought_model_themes', { jobId }),
      query: (jobId: string, query: string, topK?: number) =>
        invoke('thought_model_query', { jobId, query, topK }),
      clear: (jobId: string) =>
        invoke('thought_model_clear', { jobId }),
      health: () =>
        invoke<boolean>('thought_model_health'),
    },
    async showOpenDialog(options: OpenDialogOptions) {
      if (options.properties?.includes('openDirectory')) {
        const path = await core.openVaultDialog();
        return { canceled: !path, filePaths: path ? [path] : [] };
      }
      const paths = await tauriVault.selectImportFiles();
      return { canceled: paths.length === 0, filePaths: paths };
    },
    async listFiles(dirPath?: string) {
      const check = acquire();
      const tree = await core.getFileTree();
      check();
      if (!dirPath) return tree;
      const find = (entries: VaultEntry[]): VaultEntry[] | undefined => {
        for (const entry of entries) {
          if (entry.path === dirPath && entry.isDirectory) return entry.children ?? [];
          const found = entry.children && find(entry.children);
          if (found) return found;
        }
      };
      return find(tree) ?? [];
    },
    async search(query: string) {
      if (!query.trim()) return [];
      const check = acquire();
      if (typeof Worker !== 'undefined') {
        const hits = await session.search(query);
        check();
        return hits;
      }
      const documents = await index.searchDocuments();
      check();
      const results = buildSearch(documents)(query);
      return JSON.parse(JSON.stringify(results)) as typeof results;
    },
    async rebuildIndex() {
      invalidate();
      const check = acquire();
      await index.metadata();
      check();
    },
    async createDailyNote() {
      const date = new Date().toISOString().slice(0, 10);
      const path = `Daily Notes/${date}.md`;
      if (!await core.fileExists(path)) await core.createFile(path, `# ${date}\n\n## Tasks\n\n- [ ] \n\n## Notes\n\n\n\n## Links\n\n`);
      return path;
    },
    async getBacklinks(path: string) {
      const target = basename(path).toLowerCase();
      const check = acquire();
      const notes = await index.metadata(project && readBacklinkPaths ? async () => {
        try {
          const result = await readBacklinkPaths();
          check();
          return result;
        } catch (error) {
          // Only older Tauri hosts lacking this command may retry via the tree.
          if (error !== 'Command vault_markdown_paths not found') throw error;
          check();
          const result = await paths();
          check();
          return result;
        }
      } : paths);
      check();
      return notes.filter((note) => note.path !== path && note.links.some((link) => link.toLowerCase() === target)).map((note) => note.path);
    },
    async getAllTags() {
      const result: Record<string, string[]> = {};
      const check = acquire();
      const notes = await index.metadata();
      check();
      for (const note of notes) for (const tag of note.tags) (result[tag] ??= []).push(note.path);
      return result;
    },
    async getGraphData() {
      const check = acquire();
      const notes = await index.metadata();
      check();
      const nodes = new Map<string, { id: string; name: string; path: string; connections: number }>();
      const edges: { source: string; target: string }[] = [];
      const children = new Map<string, Set<string>>();
      for (const note of notes) { const name = basename(note.path); const id = name.toLowerCase(); nodes.set(id, { id, name, path: note.path, connections: 0 }); children.set(id, new Set()); }
      for (const note of notes) {
        const source = basename(note.path).toLowerCase();
        for (const targetName of note.links) {
          const target = targetName.toLowerCase();
          if (!nodes.has(target)) { nodes.set(target, { id: target, name: targetName, path: '', connections: 0 }); children.set(target, new Set()); }
          edges.push({ source, target });
          children.get(source)?.add(target);
        }
      }
      const cache = new Map<string, number>();
      // Iterative postorder preserves the previous cycle and shared-child
      // counting rules without copying the ancestor set at each depth.
      const active = new Set<string>();
      const frame = (id: string) => {
        const next = children.get(id)!;
        active.add(id);
        return { id, iterator: next.values(), total: next.size };
      };
      for (const [id, node] of nodes) {
        const stack = cache.has(id) ? [] : [frame(id)];
        while (stack.length) {
          const top = stack[stack.length - 1];
          const child = top.iterator.next();
          if (child.done) {
            cache.set(top.id, top.total);
            active.delete(top.id);
            stack.pop();
            if (stack.length) stack[stack.length - 1].total += top.total;
          } else if (!active.has(child.value)) {
            const prior = cache.get(child.value);
            if (prior === undefined) stack.push(frame(child.value));
            else top.total += prior;
          }
        }
        node.connections = cache.get(id)!;
      }
      return { nodes: [...nodes.values()], edges };
    },
  };
  return api;
}
