import type { DesktopAPI } from '../types/desktop';
import { tauriVault, type VaultChange } from './tauri-vault';
import { createVaultSaveQueue } from '../utils/vaultSaveQueue';

/** Core adapter under development. It is not installed as the application API
 * until the remaining desktop services and settings migration are ready. */
export function createTauriCoreApi(): Pick<DesktopAPI,
  | 'openVaultDialog' | 'setVaultPath' | 'getVaultPath' | 'getPreviouslyOpenedVaults' | 'removePreviouslyOpenedVault'
  | 'readFile' | 'readBinary' | 'writeFile' | 'writeBinary' | 'createFile' | 'createDirectory'
  | 'deleteFile' | 'trashFile' | 'deleteDirectory' | 'fileExists' | 'fileMetadata' | 'getFileTree' | 'onVaultFileChanges'
  | 'renameFile'
  | 'dataRead' | 'dataWrite' | 'dataDelete' | 'dataList' | 'embeddingCacheRead' | 'embeddingCacheWrite'
  | 'saveImage' | 'saveImageDedup'
  | 'importExternalFiles' | 'importFileBytes'
> {
  let current: string | null = null;
  let watchGeneration = 0;
  let stopWatch: (() => void) | undefined;
  const listeners = new Set<(changes: VaultChange[]) => void>();
  const requiredVault = () => {
    if (!current) throw new Error('No vault selected');
    return current;
  };
  const startWatch = async () => {
    const generation = ++watchGeneration;
    stopWatch?.();
    stopWatch = undefined;
    if (!current || listeners.size === 0) return;
    const unlisten = await tauriVault.watchVault((changes) => {
      if (generation === watchGeneration) for (const listener of listeners) listener(changes);
    });
    if (generation !== watchGeneration) unlisten();
    else stopWatch = unlisten;
  };
  const refreshWatch = () => { void startWatch().catch((error) => console.error('[Tauri] Failed to watch vault:', error)); };
  const encode = (text: string) => new TextEncoder().encode(text);
  const decode = (bytes: Uint8Array) => new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  const saveNote = createVaultSaveQueue((vault: string, path: string, content: string) =>
    tauriVault.saveNote(vault, path, content));
  return {
    openVaultDialog: () => tauriVault.selectVault(),
    async setVaultPath(path) {
      await tauriVault.setVault(path);
      current = path || null;
      refreshWatch();
      return true;
    },
    async getVaultPath() {
      current = await tauriVault.currentVault();
      refreshWatch();
      return current;
    },
    getPreviouslyOpenedVaults: () => tauriVault.vaultHistory(),
    removePreviouslyOpenedVault: (path) => tauriVault.forgetVault(path),
    readFile: (path) => tauriVault.readNote(requiredVault(), path),
    readBinary: (path) => tauriVault.readBinary(requiredVault(), path),
    writeFile: (path, content) => saveNote(requiredVault(), path, content),
    writeBinary: (path, content) => tauriVault.saveBinary(requiredVault(), path, content),
    createFile: (path, content = '') => tauriVault.createNote(requiredVault(), path, content),
    createDirectory: (path) => tauriVault.mutate(requiredVault(), 'mkdir', path),
    deleteFile: (path) => tauriVault.mutate(requiredVault(), 'remove_file', path),
    trashFile: (path) => tauriVault.trashFile(requiredVault(), path),
    deleteDirectory: (path) => tauriVault.mutate(requiredVault(), 'remove_directory', path),
    renameFile: (from, to) => tauriVault.rename(requiredVault(), from, to),
    fileExists: (path) => tauriVault.fileExists(requiredVault(), path),
    fileMetadata: (path, vault) => tauriVault.fileMetadata(path, vault ?? requiredVault()),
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
