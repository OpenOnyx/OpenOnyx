import { useEffect, useRef } from 'react';
import type { FileEntry } from '../types';

/** The Tauri preview has no plugin runtime to trigger the post-reset scan. */
export function useTauriVaultIndex(vaultPath: string | null, fileTree: FileEntry[], initialize: (tree: FileEntry[]) => Promise<void>): void {
  const initializeRef = useRef(initialize);
  useEffect(() => { initializeRef.current = initialize; }, [initialize]);
  useEffect(() => {
    if (!('__TAURI_INTERNALS__' in window) || !vaultPath || fileTree.length === 0) return;
    void initializeRef.current(fileTree).catch((error) => console.warn('[Tauri] Vault indexing failed:', error));
  }, [vaultPath, fileTree]);
}
