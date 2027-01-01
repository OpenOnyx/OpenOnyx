export const FILE_METADATA_CHANNEL = 'fs:fileMetadata';

export interface VaultFileMetadata {
  modifiedAt: number;
  size: number;
}

export interface DialogFileFilter {
  name: string;
  extensions: string[];
}

export interface OpenDialogOptions {
  title?: string;
  defaultPath?: string;
  buttonLabel?: string;
  message?: string;
  filters?: DialogFileFilter[];
  properties?: string[];
}

export interface OpenDialogReturnValue {
  canceled: boolean;
  filePaths: string[];
}

export interface SaveDialogOptions {
  title?: string;
  defaultPath?: string;
  buttonLabel?: string;
  message?: string;
  filters?: DialogFileFilter[];
}

export interface SaveDialogReturnValue {
  canceled: boolean;
  filePath?: string;
}

export interface VaultFileChangeEvent {
  type: 'create' | 'modify' | 'delete' | 'rename';
  path: string;
  isDirectory: boolean;
  timestamp: number;
}

export interface DesktopAPI {
  openVaultDialog: () => Promise<string | null>;
  setVaultPath: (vaultPath: string) => Promise<boolean>;
  getVaultPath: () => Promise<string | null>;
  getPreviouslyOpenedVaults: () => Promise<string[]>;
  removePreviouslyOpenedVault: (vaultPath: string) => Promise<string[]>;
  showOpenDialog: (options: OpenDialogOptions) => Promise<OpenDialogReturnValue>;
  importExternalFiles: (sourcePaths: string[], targetDir: string) => Promise<string[]>;
  importFileBytes: (name: string, targetDir: string, bytes: Uint8Array) => Promise<string>;
  startFileDrag: (relativePath: string) => void;
  showSaveDialog: (options: SaveDialogOptions) => Promise<SaveDialogReturnValue>;
  openPath: (targetPath: string) => Promise<string>;
  openExternal: (url: string) => Promise<void>;
  showItemInFolder: (targetPath: string) => Promise<void>;
  renamePath: (oldPath: string, newPath: string) => Promise<{ success: true }>;
  getSystemPath: (name: string) => Promise<string>;

  listFiles: (dirPath?: string) => Promise<any[]>;
  readFile: (filePath: string) => Promise<string>;
  readBinary: (filePath: string) => Promise<Uint8Array>;
  writeFile: (filePath: string, content: string) => Promise<void>;
  writeBinary: (filePath: string, content: Uint8Array) => Promise<void>;
  createFile: (filePath: string, content?: string) => Promise<void>;
  deleteFile: (filePath: string) => Promise<void>;
  trashFile: (filePath: string) => Promise<void>;
  renameFile: (oldPath: string, newPath: string) => Promise<void>;
  createDirectory: (dirPath: string) => Promise<void>;
  deleteDirectory: (dirPath: string) => Promise<void>;
  fileExists: (filePath: string) => Promise<boolean>;
  fileMetadata: (filePath: string, expectedVault?: string) => Promise<VaultFileMetadata | null>;
  getFileTree: () => Promise<any>;
  onVaultFileChanges: (callback: (changes: VaultFileChangeEvent[]) => void) => () => void;

  search: (query: string) => Promise<any[]>;
  rebuildIndex: () => Promise<void>;
  getGraphData: () => Promise<any>;
  getBacklinks: (filePath: string) => Promise<string[]>;

  minimizeWindow: () => void;
  maximizeWindow: () => void;
  closeWindow: () => void;
  isMaximized: () => Promise<boolean>;
  isFullScreen: () => Promise<boolean>;
  onFullScreenChange: (callback: (isFullScreen: boolean) => void) => () => void;

  onMenuEvent: (channel: string, callback: (...args: any[]) => void) => void;
  removeMenuListener: (channel: string) => void;

  createDailyNote: () => Promise<string>;
  getAllTags: () => Promise<Record<string, string[]>>;
  saveImage: (fileName: string, base64Data: string) => Promise<string>;
  saveImageDedup: (fileName: string, base64Data: string) => Promise<{ relativePath: string; isDuplicate: boolean }>;

  dataRead: (relativePath: string) => Promise<string | null>;
  dataWrite: (relativePath: string, content: string, expectedVault?: string) => Promise<void>;
  embeddingCacheRead: (subpath: string, expectedVault: string) => Promise<Uint8Array | null>;
  embeddingCacheWrite: (subpath: string, content: Uint8Array, expectedVault: string) => Promise<void>;
  dataDelete: (relativePath: string, expectedVault?: string) => Promise<void>;
  dataList: (subDir: string) => Promise<string[]>;
  dataFetch: (url: string) => Promise<string>;

  writeClipboardText: (text: string) => Promise<void>;
  readClipboardText: () => Promise<string>;
  exportMarkdownPdf: (params: { html: string; defaultPath?: string; paperSize?: "Letter" | "A4" }) => Promise<{ canceled: boolean; filePath: string | null }>;
  networkRequest: (params: any) => Promise<any>;
  ollamaRequest: (params: { url: string; method?: string; body?: string }) => Promise<{ status: number; text: string }>;

  thoughtModel: {
    build: (vaultPath: string, numClusters?: number) => Promise<{ job_id: string; status: string }>;
    status: (jobId: string) => Promise<{
      job_id: string;
      status: string;
      progress?: number;
      message?: string;
      error?: string;
      total_notes?: number;
      total_chunks?: number;
    }>;
    themes: (jobId: string) => Promise<{
      themes: Array<{
        cluster_id: number;
        keywords: string[];
        representative_chunks: Array<{
          chunk_id: string;
          note_id: string;
          note_path: string;
          note_title: string;
          chunk_text: string;
        }>;
        note_count: number;
      }>;
      total_notes: number;
      total_chunks: number;
    }>;
    query: (jobId: string, query: string, topK?: number) => Promise<{
      query: string;
      results: Array<{
        score: number;
        note_title: string;
        note_path: string;
        chunk_text: string;
        cluster_id: number;
      }>;
    }>;
    clear: (jobId: string) => Promise<{ status: string; job_id: string }>;
    health: () => Promise<boolean>;
  };
}

export type ElectronAPI = DesktopAPI;
