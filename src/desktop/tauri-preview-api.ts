import Fuse from 'fuse.js';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import type {
  CachedDrivePreview,
  DesktopAPI,
  DriveAccount,
  DriveFile,
  DriveStatus,
  McpEnabledTool,
  McpServerConfig,
  McpServerSnapshot,
  McpToolActivity,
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
export function createTauriPreviewApi(): DesktopAPI {
  const core = createTauriCoreApi();
  const names = (tree: VaultEntry[]): string[] => tree.flatMap((entry) => entry.isDirectory ? names(entry.children ?? []) : entry.path.toLowerCase().endsWith('.md') ? [entry.path] : []);
  const basename = (path: string) => path.split('/').pop()!.replace(/\.md$/i, '');
  const index = createVaultDocumentIndex({ paths: async () => names(await core.getFileTree()), read: core.readFile });
  const invalidate = index.invalidate;
  const appWindow = getCurrentWindow();
  const menuListeners = new Map<string, Array<() => void>>();

  const api: DesktopAPI = {
    ...core,
    async setVaultPath(path: string) { invalidate(); return core.setVaultPath(path); },
    async writeFile(path: string, content: string) { await core.writeFile(path, content); invalidate(); },
    async createFile(path: string, content?: string) { await core.createFile(path, content); invalidate(); },
    async deleteFile(path: string) { await core.deleteFile(path); invalidate(); },
    async trashFile(path: string) { await core.trashFile(path); invalidate(); },
    async deleteDirectory(path: string) { await core.deleteDirectory(path); invalidate(); },
    async renameFile(from: string, to: string) { await core.renameFile(from, to); invalidate(); },
    onVaultFileChanges(callback: (changes: VaultChange[]) => void) {
      return core.onVaultFileChanges((changes) => { invalidate(); callback(changes); });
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
    renamePath: async (oldPath: string, newPath: string) => {
      const result = await invoke<{ success: true }>('rename_vault_path', { oldPath, newPath });
      invalidate();
      return result;
    },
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
    exportMarkdownPdf: (params: { html: string; defaultPath?: string }) =>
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
    googleDrive: {
      async cachedPdf(accountId: string, fileId: string) {
        const bytes = await invoke<number[] | null>('drive_cached_pdf', { accountId, fileId });
        return bytes ? new Uint8Array(bytes) : null;
      },
      async previewPdf(accountId: string, fileId: string) {
        const bytes = await invoke<number[]>('drive_preview_pdf', { accountId, fileId });
        return new Uint8Array(bytes);
      },
      async cachedPreviewFile(accountId: string, fileId: string) {
        const preview = await invoke<{ bytes: number[]; mimeType: string; cachedAt: string } | null>(
          'drive_cached_preview_file',
          { accountId, fileId },
        );
        return preview ? { ...preview, bytes: new Uint8Array(preview.bytes) } : null;
      },
      async previewFile(accountId: string, fileId: string): Promise<CachedDrivePreview> {
        const preview = await invoke<{ bytes: number[]; mimeType: string; cachedAt: string }>(
          'drive_preview_file',
          { accountId, fileId },
        );
        return { ...preview, bytes: new Uint8Array(preview.bytes) };
      },
      status: () => invoke<DriveStatus>('drive_status'),
      onStatusChanged: (callback: (status: DriveStatus) => void) =>
        subscribeEvent<DriveStatus>('drive:statusChanged', callback),
      connect: () => invoke<DriveAccount>('drive_connect'),
      cancelConnect: () => invoke<void>('drive_cancel_connect'),
      disconnect: (accountId: string) => invoke<void>('drive_disconnect', { accountId }),
      search: (accountId: string, query: string, kind: string) =>
        invoke<DriveFile[]>('drive_search', { accountId, query, kind }),
      getResource: (accountId: string, fileId: string) =>
        invoke<DriveFile>('drive_get_resource', { accountId, fileId }),
    },
    mcp: {
      list: () => invoke<McpServerSnapshot[]>('mcp_list'),
      listEnabledTools: () => invoke<McpEnabledTool[]>('mcp_list_enabled_tools'),
      listActivity: () => invoke<McpToolActivity[]>('mcp_list_activity'),
      clearActivity: () => invoke<void>('mcp_clear_activity'),
      save: (config: McpServerConfig) => invoke<McpServerSnapshot>('mcp_save', { config }),
      remove: (id: string) => invoke<void>('mcp_remove', { id }),
      setEnabled: (id: string, enabled: boolean) =>
        invoke<McpServerSnapshot>('mcp_set_enabled', { id, enabled }),
      connect: (id: string) => invoke<McpServerSnapshot>('mcp_connect', { id }),
      reconnect: (id: string) => invoke<McpServerSnapshot>('mcp_reconnect', { id }),
      revokeTrust: (id: string) => invoke<McpServerSnapshot>('mcp_revoke_trust', { id }),
      disconnect: (id: string) => invoke<void>('mcp_disconnect', { id }),
      requestToolExecution: (id: string, name: string, args: Record<string, unknown>) =>
        invoke<unknown>('mcp_run_tool', { id, name, args }),
      runTool: (id: string, name: string, args: Record<string, unknown>) =>
        invoke<unknown>('mcp_run_tool', { id, name, args }),
    },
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
      const tree = await core.getFileTree();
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
      const fuse = new Fuse(await index.searchDocuments(), { keys: [{ name: 'name', weight: 3 }, { name: 'tags', weight: 2 }, { name: 'content', weight: 1 }], includeMatches: true, includeScore: true, threshold: 0.4, minMatchCharLength: 2, ignoreLocation: true, findAllMatches: true });
      const results = fuse.search(query, { limit: 50 }).map((result) => ({ path: result.item.path, name: result.item.name, matches: (result.matches ?? []).map((m) => ({ key: m.key ?? '', indices: m.indices, value: (m.value ?? '').slice(0, 200) })), score: result.score ?? 0 }));
      // Short match snippets must not retain substring-backed full note text.
      return JSON.parse(JSON.stringify(results)) as typeof results;
    },
    async rebuildIndex() { invalidate(); await index.metadata(); },
    async createDailyNote() {
      const date = new Date().toISOString().slice(0, 10);
      const path = `Daily Notes/${date}.md`;
      if (!await core.fileExists(path)) await core.createFile(path, `# ${date}\n\n## Tasks\n\n- [ ] \n\n## Notes\n\n\n\n## Links\n\n`);
      return path;
    },
    async getBacklinks(path: string) {
      const target = basename(path).toLowerCase();
      return (await index.metadata()).filter((note) => note.path !== path && note.links.some((link) => link.toLowerCase() === target)).map((note) => note.path);
    },
    async getAllTags() {
      const result: Record<string, string[]> = {};
      for (const note of await index.metadata()) for (const tag of note.tags) (result[tag] ??= []).push(note.path);
      return result;
    },
    async getGraphData() {
      const notes = await index.metadata();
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
      const descendants = (id: string, visited: Set<string>): number => {
        if (visited.has(id)) return 0;
        const prior = cache.get(id);
        if (prior !== undefined) return prior;
        visited.add(id);
        const next = children.get(id) ?? new Set<string>();
        let total = next.size;
        for (const child of next) total += descendants(child, new Set(visited));
        cache.set(id, total);
        return total;
      };
      for (const [id, node] of nodes) node.connections = descendants(id, new Set());
      return { nodes: [...nodes.values()], edges };
    },
  };
  return api;
}
