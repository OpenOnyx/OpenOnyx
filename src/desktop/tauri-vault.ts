import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

export interface VaultEntry {
  name: string;
  path: string;
  absolutePath: string;
  isDirectory: boolean;
  extension: string;
  modifiedAt: number;
  size: number;
  children?: VaultEntry[];
}

export interface VaultChange {
  type: 'create' | 'modify' | 'delete' | 'rename';
  path: string;
  isDirectory: boolean;
  timestamp: number;
}

/** Experimental native vault API. Callers must retain the selected vault path
 * with each save, so queued work cannot write to a newly selected vault. */
export interface DesktopVault {
  selectVault(): Promise<string | null>;
  selectImportFiles(): Promise<string[]>;
  setVault(path: string): Promise<void>;
  currentVault(): Promise<string | null>;
  vaultHistory(): Promise<string[]>;
  forgetVault(path: string): Promise<string[]>;
  readNote(vault: string, path: string): Promise<string>;
  readBinary(vault: string, path: string): Promise<Uint8Array>;
  getFileTree(vault: string): Promise<VaultEntry[]>;
  fileMetadata(path: string, vault: string): Promise<{ modifiedAt: number; size: number } | null>;
  fileExists(vault: string, path: string): Promise<boolean>;
  mutate(vault: string, action: 'mkdir' | 'remove_file' | 'remove_directory', path: string): Promise<void>;
  trashFile(vault: string, path: string): Promise<void>;
  rename(vault: string, from: string, to: string): Promise<void>;
  watchVault(callback: (changes: VaultChange[]) => void): Promise<() => void>;
  readData(vault: string, path: string): Promise<Uint8Array | null>;
  writeData(vault: string, path: string, data: Uint8Array): Promise<void>;
  deleteData(vault: string, path: string): Promise<void>;
  listData(vault: string, path: string): Promise<string[]>;
  readModel(vault: string, path: string): Promise<Uint8Array | null>;
  writeModel(vault: string, path: string, data: Uint8Array): Promise<void>;
  createNote(vault: string, path: string, content: string): Promise<void>;
  saveNote(vault: string, path: string, content: string): Promise<void>;
  saveBinary(vault: string, path: string, content: Uint8Array): Promise<void>;
  saveAttachment(vault: string, name: string, data: string): Promise<{ relativePath: string; isDuplicate: boolean }>;
  importBytes(vault: string, name: string, targetDir: string, bytes: Uint8Array): Promise<string>;
  importSelected(vault: string, paths: string[], targetDir: string): Promise<string[]>;
}

export const tauriVault: DesktopVault = {
  selectVault: () => invoke<string | null>('select_vault'),
  selectImportFiles: () => invoke<string[]>('select_import_files'),
  setVault: (path) => invoke<void>('set_vault', { path }),
  currentVault: () => invoke<string | null>('current_vault'),
  vaultHistory: () => invoke<string[]>('vault_history'),
  forgetVault: (path) => invoke<string[]>('forget_vault', { path }),
  getFileTree: (vault) => invoke<VaultEntry[]>('vault_tree', { expectedVault: vault }),
  fileMetadata: (path, vault) => invoke('vault_metadata', { path, expectedVault: vault }),
  fileExists: (vault, path) => invoke('vault_exists', { path, expectedVault: vault }),
  mutate: (vault, action, path) => invoke('vault_mutation', { path, action, expectedVault: vault }),
  trashFile: (vault, path) => invoke('trash_file', { path, expectedVault: vault }),
  rename: (vault, from, to) => invoke('rename_vault_entry', { from, to, expectedVault: vault }),
  async watchVault(callback) {
    const unlisten = await listen<VaultChange[]>('vault-file-changes', (event) => callback(event.payload));
    try {
      await invoke('watch_vault');
      return unlisten;
    } catch (error) {
      unlisten();
      throw error;
    }
  },
  async readData(vault, path) {
    const bytes = await invoke<number[] | null>('vault_data_read', { path, expectedVault: vault });
    return bytes === null ? null : new Uint8Array(bytes);
  },
  writeData: (vault, path, data) => invoke('vault_data_write', {
    path,
    content: Array.from(data),
    expectedVault: vault,
  }),
  deleteData: (vault, path) => invoke('vault_data_delete', { path, expectedVault: vault }),
  listData: (vault, path) => invoke('vault_data_list', { path, expectedVault: vault }),
  async readModel(vault, path) {
    try {
      const bytes = await invoke<ArrayBuffer>('model_cache_read', { path, expectedVault: vault });
      return new Uint8Array(bytes);
    } catch (error) {
      if (error === 'OPENONYX_CACHE_NOT_FOUND') return null;
      throw error;
    }
  },
  writeModel: (vault, path, data) => invoke('model_cache_write', data, {
    headers: { 'x-openonyx-vault': encodeURIComponent(vault), 'x-openonyx-path': encodeURIComponent(path) },
  }),
  createNote: (vault, path, content) => invoke<void>('create_note', {
    path,
    content: Array.from(new TextEncoder().encode(content)),
    expectedVault: vault,
  }),
  async readNote(vault, path) {
    const bytes = await invoke<ArrayBuffer>('read_note', { path, expectedVault: vault });
    // Return U+FEFF to the note serializer so a UTF-8 BOM survives editing.
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(new Uint8Array(bytes));
  },
  async readBinary(vault, path) {
    return new Uint8Array(await invoke<ArrayBuffer>('read_note', { path, expectedVault: vault }));
  },
  saveNote: (vault, path, content) => invoke<void>('save_note_bytes', new TextEncoder().encode(content), {
    headers: { 'x-openonyx-vault': encodeURIComponent(vault), 'x-openonyx-path': encodeURIComponent(path) },
  }),
  saveBinary: (vault, path, content) => invoke<void>('save_note_bytes', content, {
    headers: { 'x-openonyx-vault': encodeURIComponent(vault), 'x-openonyx-path': encodeURIComponent(path) },
  }),
  saveAttachment: (vault, name, data) => invoke('save_attachment', { name, data, expectedVault: vault }),
  importBytes: (vault, name, targetDir, bytes) => invoke('import_file_bytes', { name, targetDir, bytes: Array.from(bytes), expectedVault: vault }),
  importSelected: (vault, paths, targetDir) => invoke('import_selected_files', { paths, targetDir, expectedVault: vault }),
};
