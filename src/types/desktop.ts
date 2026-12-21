export const FILE_METADATA_CHANNEL = 'fs:fileMetadata';

export interface VaultFileMetadata {
  modifiedAt: number;
  size: number;
}

export type AppsConnectionState =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'needs-reconnection'
  | 'connection-failed';

export type DriveKind =
  | 'document'
  | 'spreadsheet'
  | 'presentation'
  | 'pdf'
  | 'folder'
  | 'file';

export interface DriveAccount {
  id: string;
  email: string;
  name: string;
  needsReconnect?: boolean;
}

export interface DriveStatus {
  configured: boolean;
  secureStorage: boolean;
  accounts: DriveAccount[];
  connectionState?: AppsConnectionState;
}

export interface DriveFile {
  id: string;
  accountId: string;
  name: string;
  kind: DriveKind;
  mimeType: string;
  url: string;
  modifiedAt?: string;
  size?: number;
  owner?: string;
  preview?: string;
  cachedAt: string;
}

export interface CachedDrivePreview {
  bytes: Uint8Array;
  mimeType: string;
  cachedAt: string;
}

export const DRIVE_MIME_TYPES: Record<string, DriveKind> = {
  'application/vnd.google-apps.document': 'document',
  'application/vnd.google-apps.spreadsheet': 'spreadsheet',
  'application/vnd.google-apps.presentation': 'presentation',
  'application/vnd.google-apps.folder': 'folder',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'document',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'presentation',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'spreadsheet',
  'application/pdf': 'pdf',
};

export type McpEnvironmentValue =
  | { type: 'value'; value: string }
  | { type: 'secret'; secretId: string };

export interface McpStdioTransport {
  transport: 'stdio';
  command: string;
  args: string[];
  env: Record<string, McpEnvironmentValue>;
}

export interface McpHttpTransport {
  transport: 'streamable-http' | 'sse';
  url: string;
  headers: Record<string, McpEnvironmentValue>;
}

export type McpTransportConfig = McpStdioTransport | McpHttpTransport;

export interface McpServerConfig {
  id: string;
  name: string;
  enabled: boolean;
  trusted: boolean;
  enabledTools: string[];
  favoriteTools: string[];
  transport: McpTransportConfig;
  createdAt: number;
  updatedAt: number;
}

export type McpServerStatus =
  | 'disabled'
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'error';

export interface McpDiagnostic {
  operation: string;
  message: string;
  timestamp: number;
}

export interface McpServerRuntimeState {
  status: McpServerStatus;
  lastConnectedAt?: number;
  lastError?: McpDiagnostic;
  diagnostics: McpDiagnostic[];
}

export interface McpTool {
  name: string;
  description?: string;
  inputSchema: unknown;
}

export interface McpEnabledTool {
  serverId: string;
  serverName: string;
  serverStatus: McpServerStatus;
  name: string;
  description?: string;
  inputSchema: unknown;
  enabled: boolean;
  favorite: boolean;
  requiresConfirmation: true;
}

export type McpActivityStatus = 'allowed' | 'denied' | 'failed';

export interface McpToolActivity {
  id: string;
  timestamp: number;
  serverId: string;
  serverName: string;
  toolName: string;
  toolTitle: string;
  status: McpActivityStatus;
  inputSummary?: string;
  summary?: string;
  error?: string;
}

export interface McpServerSnapshot {
  config: McpServerConfig;
  runtime: McpServerRuntimeState;
  tools: McpTool[];
}

export interface McpConfiguration {
  servers: Record<string, McpServerConfig>;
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
  exportMarkdownPdf: (params: { html: string; defaultPath?: string }) => Promise<{ canceled: boolean; filePath: string | null }>;
  networkRequest: (params: any) => Promise<any>;
  ollamaRequest: (params: { url: string; method?: string; body?: string }) => Promise<{ status: number; text: string }>;

  googleDrive: {
    cachedPdf: (accountId: string, fileId: string) => Promise<Uint8Array | null>;
    previewPdf: (accountId: string, fileId: string) => Promise<Uint8Array>;
    cachedPreviewFile: (accountId: string, fileId: string) => Promise<CachedDrivePreview | null>;
    previewFile: (accountId: string, fileId: string) => Promise<CachedDrivePreview>;
    status: () => Promise<DriveStatus>;
    onStatusChanged: (callback: (status: DriveStatus) => void) => () => void;
    connect: () => Promise<DriveAccount>;
    cancelConnect: () => Promise<void>;
    disconnect: (accountId: string) => Promise<void>;
    search: (accountId: string, query: string, kind: string) => Promise<DriveFile[]>;
    getResource: (accountId: string, fileId: string) => Promise<DriveFile>;
  };

  mcp: {
    list: () => Promise<McpServerSnapshot[]>;
    listEnabledTools: () => Promise<McpEnabledTool[]>;
    listActivity: () => Promise<McpToolActivity[]>;
    clearActivity: () => Promise<void>;
    save: (config: McpServerConfig) => Promise<McpServerSnapshot>;
    remove: (id: string) => Promise<void>;
    setEnabled: (id: string, enabled: boolean) => Promise<McpServerSnapshot>;
    connect: (id: string) => Promise<McpServerSnapshot>;
    reconnect: (id: string) => Promise<McpServerSnapshot>;
    revokeTrust: (id: string) => Promise<McpServerSnapshot>;
    disconnect: (id: string) => Promise<void>;
    requestToolExecution: (id: string, name: string, args: Record<string, unknown>) => Promise<unknown>;
    runTool: (id: string, name: string, args: Record<string, unknown>) => Promise<unknown>;
  };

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
