/**
 * API Bridge
 *
 * Provides a unified API interface that uses the native Tauri Rust backend
 * when running inside Tauri, or falls back to a browser-compatible mock
 * for browser-only development and unit testing.
 */

import { createMockAPI } from "./mockAPI";
import { requestFileMetadata } from "./filesystem-ipc";
import { createTauriPreviewApi } from "../desktop/tauri-preview-api";
import type { DesktopAPI } from "../types/desktop";

type API = DesktopAPI;

let _api: API | null = null;
let _rawApi: API | null = null;

type FileChangeDetail = {
  path: string;
  content?: string;
  created?: boolean;
};

function dispatchFileChange(type: string, detail: FileChangeDetail): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(type, { detail }));
}

function observeFileChanges(api: API): API {
  return {
    ...api,
    fileMetadata: (filePath, expectedVault) => requestFileMetadata(api, filePath, expectedVault),
    async setVaultPath(vaultPath: string): Promise<boolean> {
      // Invalidate before IPC changes the main-process root. A React effect
      // runs too late to protect jobs while the native vault switch is pending.
      if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('openonyx:vault-changing'));
      const success = await api.setVaultPath(vaultPath);
      if (success && typeof window !== 'undefined') (window as any).__oo_vault_path = vaultPath || undefined;
      return success;
    },
    async createFile(filePath: string, content?: string): Promise<void> {
      const vault = (window as any).__oo_vault_path;
      const existed = await api.fileExists(filePath).catch(() => false);
      if ((window as any).__oo_vault_path !== vault) throw new Error('Vault changed before file creation');
      await api.createFile(filePath, content);
      if (existed) return;
      const detail = { path: filePath, content: content || "", created: true };
      dispatchFileChange("openonyx:file-created", detail);
      dispatchFileChange("openonyx:file-written", detail);
    },
    async writeFile(filePath: string, content: string): Promise<void> {
      const vault = (window as any).__oo_vault_path;
      const existed = await api.fileExists(filePath).catch(() => true);
      if ((window as any).__oo_vault_path !== vault) throw new Error('Vault changed before file save');
      await api.writeFile(filePath, content);
      const detail = { path: filePath, content, created: !existed };
      if (!existed) {
        dispatchFileChange("openonyx:file-created", detail);
      }
      dispatchFileChange("openonyx:file-written", detail);
    },
    async createDirectory(dirPath: string): Promise<void> {
      await api.createDirectory(dirPath);
      dispatchFileChange("openonyx:directory-created", { path: dirPath, created: true });
    },
  } as API;
}

export function getAPI(): API {
  // Never fall back to the in-memory browser mock inside Tauri.
  if ('__TAURI_INTERNALS__' in window) {
    if (!window.electronAPI) {
      _rawApi = createTauriPreviewApi();
      window.electronAPI = _rawApi;
      _api = observeFileChanges(_rawApi);
    } else if (_rawApi !== window.electronAPI) {
      _rawApi = window.electronAPI;
      _api = observeFileChanges(window.electronAPI);
    }
    return _api!;
  }

  if (window.electronAPI) {
    if (_rawApi !== window.electronAPI) {
      _rawApi = window.electronAPI;
      _api = observeFileChanges(window.electronAPI);
    }
    return _api!;
  }

  if (!_api) {
    // Running in browser — use mock API
    console.log(
      "%c[OpenOnyx] Running in browser mode with mock API",
      "color: #6c63ff; font-weight: bold;",
    );
    _rawApi = createMockAPI();
    _api = observeFileChanges(_rawApi);
  }

  return _api!;
}
