import { useEffect, useRef } from 'react';
import type { FileEntry } from '../types';

/** The Tauri preview has no plugin runtime to trigger the post-reset scan. */
export function useTauriVaultIndex(vaultPath: string | null, fileTree: FileEntry[] | null, initialize: (tree: FileEntry[]) => Promise<void>): void {
  const initializeRef = useRef(vaultPath ? initialize : null);
  useEffect(() => { initializeRef.current = vaultPath ? initialize : null; }, [vaultPath, initialize]);
  useEffect(() => {
    if (!('__TAURI_INTERNALS__' in window) || !initializeRef.current || fileTree === null) return;
    // Even an empty tree supersedes a deferred scan. A path change alone
    // can still have the previous tree and must not admit work.
    void initializeRef.current(fileTree).catch((error) => console.warn('[Tauri] Vault indexing failed:', error));
  }, [fileTree]);
}
