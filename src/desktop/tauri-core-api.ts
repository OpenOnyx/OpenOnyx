import { invoke } from '@tauri-apps/api/core';
import type { VaultDocumentMetadata } from './vault-document-index';
import type { DesktopAPI } from '../types/desktop';
import { tauriVault, type VaultChange } from './tauri-vault';
import { createVaultSaveQueue } from '../utils/vaultSaveQueue';

/** Core adapter under development. It is not installed as the application API
 * until the remaining desktop services and settings migration are ready. */
export function createTauriCoreApi(onRootChange?: () => void): Pick<DesktopAPI,
  | 'openVaultDialog' | 'setVaultPath' | 'getVaultPath' | 'getPreviouslyOpenedVaults' | 'removePreviouslyOpenedVault'
  | 'readFile' | 'readBinary' | 'writeFile' | 'writeBinary' | 'createFile' | 'createDirectory'
  | 'deleteFile' | 'trashFile' | 'deleteDirectory' | 'fileExists' | 'fileMetadata' | 'getFileTree' | 'onVaultFileChanges'
  | 'renameFile'
  | 'dataRead' | 'dataWrite' | 'dataDelete' | 'dataList' | 'embeddingCacheRead' | 'embeddingCacheWrite'
  | 'saveImage' | 'saveImageDedup'
  | 'importExternalFiles' | 'importFileBytes'
> & {
  readBacklinkPaths: () => Promise<string[]>;
  readMetadataBatch: (paths: string[]) => Promise<VaultDocumentMetadata[]>;
} {
  let current: string | null = null;
  let watchedVault: string | null = null;
  let watchingInFlightVault: string | null = null;
  let watchGeneration = 0;
  let stopWatch: (() => void) | undefined;
  const listeners = new Set<(changes: VaultChange[]) => void>();
  const recentSelfWrites = new Map<string, number>();
  const SELF_WRITE_IGNORE_MS = 2500;
  const markSelfWrite = (vault: string, path: string) => {
    recentSelfWrites.set(`${vault}\0${path}`, Date.now());
  };
  const isRecentSelfWrite = (vault: string, change: VaultChange) => {
    if (change.isDirectory || change.type === 'delete' || change.type === 'rename') return false;
    const key = `${vault}\0${change.path}`;
    const writtenAt = recentSelfWrites.get(key);
    if (!writtenAt) return false;
    if (Date.now() - writtenAt <= SELF_WRITE_IGNORE_MS) return true;
    recentSelfWrites.delete(key);
    return false;
  };
  const requiredVault = () => {
    if (!current) throw new Error('No vault selected');
    return current;
  };
  const startWatch = async (forceRestart = false) => {
    if (
      !forceRestart &&
      current &&
      listeners.size > 0 &&
      ((watchedVault === current && stopWatch) || watchingInFlightVault === current)
    ) {
      return;
    }
    const generation = ++watchGeneration;
    const activeVault = current;
    stopWatch?.();
    stopWatch = undefined;
    watchedVault = null;
    watchingInFlightVault = activeVault;
    if (!activeVault || listeners.size === 0) {
      watchingInFlightVault = null;
      return;
    }
    try {
      const unlisten = await tauriVault.watchVault((changes) => {
        if (generation !== watchGeneration) return;
        const filtered = changes.filter((change) => !isRecentSelfWrite(activeVault, change));
        if (filtered.length === 0) return;
        for (const listener of listeners) listener(filtered);
      });
      if (generation !== watchGeneration) unlisten();
      else {
        stopWatch = unlisten;
        watchedVault = activeVault;
      }
    } finally {
      if (watchingInFlightVault === activeVault && generation === watchGeneration) {
        watchingInFlightVault = null;
      }
    }
  };
  const refreshWatch = (forceRestart = false) => {
    void startWatch(forceRestart).catch((error) => console.error('[Tauri] Failed to watch vault:', error));
  };
  const encode = (text: string) => new TextEncoder().encode(text);
  const decode = (bytes: Uint8Array) => new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  const saveNote = createVaultSaveQueue(async (vault: string, path: string, content: string) => {
    markSelfWrite(vault, path);
    return tauriVault.saveNote(vault, path, content);
  });
  return {
    openVaultDialog: () => tauriVault.selectVault(),
    async setVaultPath(path) {
      const next = path || null;
      await tauriVault.setVault(path);
      current = next;
      // A successful reopen replaces the native watcher even at the same root.
      refreshWatch(true);
      return true;
    },
    async getVaultPath() {
      const next = await tauriVault.currentVault();
      const changed = next !== current;
      current = next;
      if (changed) onRootChange?.();
      refreshWatch(changed);
      return current;
    },
    getPreviouslyOpenedVaults: () => tauriVault.vaultHistory(),
    removePreviouslyOpenedVault: (path) => tauriVault.forgetVault(path),
    readFile: (path) => tauriVault.readNote(requiredVault(), path),
    readBinary: (path) => tauriVault.readBinary(requiredVault(), path),
    writeFile: (path, content) => saveNote(requiredVault(), path, content),
    writeBinary: (path, content) => {
      const vault = requiredVault();
      markSelfWrite(vault, path);
      return tauriVault.saveBinary(vault, path, content);
    },
    createFile: (path, content = '') => tauriVault.createNote(requiredVault(), path, content),
    createDirectory: (path) => tauriVault.mutate(requiredVault(), 'mkdir', path),
    deleteFile: (path) => tauriVault.mutate(requiredVault(), 'remove_file', path),
    trashFile: (path) => tauriVault.trashFile(requiredVault(), path),
    deleteDirectory: (path) => tauriVault.mutate(requiredVault(), 'remove_directory', path),
    renameFile: (from, to) => tauriVault.rename(requiredVault(), from, to),
    fileExists: (path) => tauriVault.fileExists(requiredVault(), path),
    fileMetadata: (path, vault) => tauriVault.fileMetadata(path, vault ?? requiredVault()),
    async readBacklinkPaths() {
      const paths = await invoke<unknown>('vault_markdown_paths', { expectedVault: requiredVault() });
      if (!Array.isArray(paths) || paths.some(path =>
        typeof path !== 'string' || !path.toLowerCase().endsWith('.md') ||
        path.startsWith('/') || path.split('/').includes('..'))) {
        throw new Error('Invalid backlink membership');
      }
      return paths;
    },
    readMetadataBatch: (paths) => invoke('note_metadata_batch', { paths, expectedVault: requiredVault() }),
    getFileTree: () => tauriVault.getFileTree(requiredVault()),
    onVaultFileChanges(callback) {
      listeners.add(callback);
      refreshWatch();
      return () => { listeners.delete(callback); if (!listeners.size) { ++watchGeneration; stopWatch?.(); stopWatch = undefined; } };
    },
    async dataRead(path) {
      const bytes = await tauriVault.readData(requiredVault(), path);
      return bytes === null ? null : decode(bytes);
    },
    dataWrite: (path, content, vault) => tauriVault.writeData(vault ?? requiredVault(), path, encode(content)),
    dataDelete: (path, vault) => tauriVault.deleteData(vault ?? requiredVault(), path),
    dataList: (path) => tauriVault.listData(requiredVault(), path),
    embeddingCacheRead: (path, vault) => tauriVault.readModel(vault, path),
    embeddingCacheWrite: (path, content, vault) => tauriVault.writeModel(vault, path, content),
    async saveImage(name, data) { return (await tauriVault.saveAttachment(requiredVault(), name, data)).relativePath; },
    saveImageDedup: (name, data) => tauriVault.saveAttachment(requiredVault(), name, data),
    importExternalFiles: (paths, targetDir) => tauriVault.importSelected(requiredVault(), paths, targetDir),
    importFileBytes: (name, targetDir, bytes) => tauriVault.importBytes(requiredVault(), name, targetDir, bytes),
  };
}
