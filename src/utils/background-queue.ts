/**
 * Background Queue — Persistent, non-blocking job processor
 *
 * Storage: .openonyx/queue.json (resumes across restarts)
 *
 * Features:
 *  - Vault initialization (batch embedding of existing notes)
 *  - Priority queue: active note (P0) > recent notes (P1) > remaining (P2)
 *  - Background annotation generation
 *  - Progress reporting without exposing technical details
 *  - Queue persists across app restarts
 *  - Temporal weighting (recently edited notes processed first)
 */

import type { FileEntry } from "../types";
import {
  areEmbeddingsAvailable,
  getEmbeddingGeneration,
  updateAvailability,
  invalidateEmbeddingPath,
  EMBEDDING_SCHEMA_VERSION,
  loadStoreAsync,
  embedNote,
  refreshEmbeddingMetadataIfUnchanged,
  pruneMissingEmbeddings,
} from "./embeddings";
import { recordEmbeddingMetric, countEmbeddingMetric, timeEmbeddingOperation } from "./embedding-performance";
import { embeddingScheduler } from "./embedding-scheduler";
import { getAnnotation } from "./ai-core";
import { readData, writeData } from "./disk-store";
import { requestFileMetadata, MissingIpcCapabilityError } from "./filesystem-ipc";

// ── Job types ────────────────────────────────────────────────────────────────

export interface BackgroundJob {
  id: string;
  type: "embed" | "annotate";
  path: string;
  content: string;
  priority: number; // lower = higher priority
  enqueuedAt: number;
  modifiedAt?: number;
  size?: number;
}

// Persisted queue state (content is NOT persisted — loaded on demand)
interface PersistedQueue {
  jobs: Array<{
    id: string;
    type: string;
    path: string;
    priority: number;
    enqueuedAt: number;
    modifiedAt?: number;
    size?: number;
  }>;
  processedCount: number;
  totalCount: number;
  lastUpdated: number;
}

// ── Queue state ──────────────────────────────────────────────────────────────

let _queue: BackgroundJob[] = [];
const queuedJobs = new Map<string, BackgroundJob>();
const activeJobs = new Map<string, BackgroundJob>();
const cancelledJobs = new WeakSet<BackgroundJob>();
let queueGeneration = 0;
let failedJobs = 0;

function completionMessage(): string {
  return failedJobs ? `Analysis incomplete: ${failedJobs} failed` : "Analysis complete";
}
type ScanResult = { enqueued: number; alreadyIndexed: number };
interface VaultScan {
  generation: number;
  embeddingGeneration: number;
  vault: string | undefined;
  activeNotePath?: string | null;
  recentPaths: string[];
  api: any;
}

let initialization: { scan: VaultScan; key: string; promise: Promise<ScanResult> } | null = null;
// Keep only the selection and priority hints while offline, never the old tree.
let deferred: (VaultScan & { phase: "waiting" | "refreshing" | "queued" }) | null = null;
// A save can take over a recovery slot. Keep its ownership while rechecking
// both path membership and, after an outage, the source. Neither tag persists.
const recoveryJobs = new WeakMap<BackgroundJob, "metadata" | "save">();
const parkedSnapshots = new WeakSet<BackgroundJob>();

// Offline edits may bypass submission and preserve both file size and mtime.
// Mark only in-memory snapshots. A replacement save supersedes this marker.
function markParkedSnapshots(): void {
  if (areEmbeddingsAvailable()) return;
  for (const jobs of [queuedJobs, activeJobs]) {
    for (const job of jobs.values()) {
      if (job.type === "embed" && job.content) parkedSnapshots.add(job);
    }
  }
}

let vaultIndexStarted: number | null = null;
const jobKey = (job: BackgroundJob) => `${job.type}:${job.path}`;
let _isProcessing = false;
let _processedCount = 0;
let _totalCount = 0;
let _onStatusChange: ((status: QueueStatus) => void) | null = null;
let _queueLoaded = false;
let infrastructureError: MissingIpcCapabilityError | null = null;
let metadataPreflight: { api: any; generation: number; promise: Promise<boolean> } | null = null;

export interface QueueStatus {
  isRunning: boolean;
  processed: number;
  total: number;
  message: string;
  progress: number; // 0-100
}

export function setQueueStatusCallback(cb: ((status: QueueStatus) => void) | null): void {
  _onStatusChange = cb;
}

let _lastReportTime = 0;
let _reportTimeout: ReturnType<typeof setTimeout> | null = null;

function reportStatus(message?: string, immediate = false): void {
  const now = Date.now();
  const isFinalOrImportant = immediate || !_isProcessing || message !== undefined || _processedCount >= _totalCount;

  if (isFinalOrImportant || now - _lastReportTime >= 500) {
    if (_reportTimeout) {
      clearTimeout(_reportTimeout);
      _reportTimeout = null;
    }
    _lastReportTime = now;
    const progress = _totalCount > 0 ? Math.round((_processedCount / _totalCount) * 100) : 0;
    _onStatusChange?.({
      isRunning: _isProcessing,
      processed: _processedCount,
      total: _totalCount,
      message: message || getDefaultMessage(),
      progress,
    });
  } else if (!_reportTimeout) {
    _reportTimeout = setTimeout(() => {
      _reportTimeout = null;
      reportStatus(message);
    }, 500 - (now - _lastReportTime));
  }
}

function getDefaultMessage(): string {
  if (!_isProcessing) return "";
  const remaining = _totalCount - _processedCount;
  if (remaining <= 0) return activeJobs.size || _queue.length ? "Analyzing your notes..." : completionMessage();
  if (remaining === 1) return "Analyzing 1 more note...";
  return `Analyzing ${remaining} more notes...`;
}

// ── Queue persistence ────────────────────────────────────────────────────────

async function persistQueue(): Promise<void> {
  const state: PersistedQueue = {
    jobs: _queue.map((j) => ({
      id: j.id,
      type: j.type,
      path: j.path,
      priority: j.priority,
      enqueuedAt: j.enqueuedAt,
      modifiedAt: j.modifiedAt,
      size: j.size,
    })),
    processedCount: _processedCount,
    totalCount: _totalCount,
    lastUpdated: Date.now(),
  };
  await writeData("queue.json", state);
}

/**
 * Load persisted queue state from disk.
 * Content is NOT stored — will be loaded on demand during processing.
 */
async function loadPersistedQueue(scan: VaultScan): Promise<void> {
  if (_queueLoaded) return;
  const state = await readData<PersistedQueue>("queue.json");
  if (!isCurrent(scan)) return;
  _queueLoaded = true;
  if (!state || !state.jobs || state.jobs.length === 0) return;

  // Only restore if the queue was saved recently (< 24h)
  const MAX_AGE = 24 * 60 * 60 * 1000;
  if (Date.now() - state.lastUpdated > MAX_AGE) {
    await writeData("queue.json", { jobs: [], processedCount: 0, totalCount: 0, lastUpdated: Date.now() });
    return;
  }

  _processedCount = state.processedCount;
  _totalCount = state.totalCount;

  // Jobs need content to be loaded — defer to processing
  for (const job of state.jobs) {
    const restored: BackgroundJob = {
      id: job.id,
      type: job.type as "embed" | "annotate",
      path: job.path,
      content: "", // Will be loaded on demand
      priority: job.priority,
      enqueuedAt: job.enqueuedAt,
      modifiedAt: job.modifiedAt,
      size: job.size,
    };
    if (deferred === scan && restored.type === "embed") {
      // A save may have arrived while the persisted queue was being read.
      const key = jobKey(restored);
      if (queuedJobs.has(key) || activeJobs.has(key)) continue;
      recoveryJobs.set(restored, "metadata");
    }
    enqueueJob(restored);
  }
  sortQueue();
}

// ── Queue operations ─────────────────────────────────────────────────────────

export function enqueueJob(job: BackgroundJob): void {
  const key = jobKey(job);
  const active = activeJobs.get(key);
  if (active && !parkedSnapshots.has(active) && !cancelledJobs.has(active) && job.content && active.content === job.content) {
    countEmbeddingMetric('duplicateIndexEventsAvoided');
    return;
  }
  if (active && job.type === "embed") {
    // The last recovery slot may already be in flight. Its replacement
    // must still park on outage even when there is no queued slot to update.
    if (!cancelledJobs.has(active) && recoveryJobs.has(active) && !recoveryJobs.has(job)) {
      recoveryJobs.set(job, "save");
    }
    cancelledJobs.add(active);
    invalidateEmbeddingPath(job.path);
  }
  const existing = queuedJobs.get(key);
  if (existing) {
    if (recoveryJobs.has(existing)) recoveryJobs.set(existing, recoveryJobs.get(job) ?? "save");
    parkedSnapshots.delete(existing);
    existing.content = job.content;
    existing.modifiedAt = job.modifiedAt;
    existing.size = job.size;
    existing.priority = Math.min(existing.priority, job.priority);
    existing.enqueuedAt = job.enqueuedAt;
    countEmbeddingMetric('duplicateIndexEventsAvoided');
    return;
  }
  // Queue holds vault metadata; retain at most 128 full source snapshots.
  if (_queue.length >= 128 && job.priority >= 2) job.content = "";
  _queue.push(job);
  queuedJobs.set(key, job);
  _totalCount = _processedCount + _queue.length;
}

export function cancelNoteJobs(path: string, directory = false): void {
  const matches = (job: BackgroundJob) => job.path === path || (directory && job.path.startsWith(`${path.replace(/\/$/, "")}/`));
  for (const job of [..._queue, ...activeJobs.values()]) {
    if (!matches(job)) continue;
    cancelledJobs.add(job); invalidateEmbeddingPath(job.path); queuedJobs.delete(jobKey(job));
  }
  _queue = _queue.filter((job) => !matches(job));
  _totalCount = _processedCount + _queue.length + activeJobs.size;
}

export function enqueueJobs(jobs: BackgroundJob[]): void {
  for (const job of jobs) enqueueJob(job);
}

function sortQueue(): void {
  _queue.sort((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority;
    // Within same priority, process recently edited notes first (temporal weighting)
    return b.enqueuedAt - a.enqueuedAt;
  });
}

// ── Batch processor ──────────────────────────────────────────────────────────

// This bounds filesystem preparation. The embedding worker independently caps
// actual ONNX calls at four chunks, so loading six notes here cannot create
// competing model executions.
const BATCH_SIZE = 6;
const isTauriDesktop = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

async function pauseForInfrastructure(error: MissingIpcCapabilityError, runGeneration: number): Promise<void> {
  if (runGeneration !== queueGeneration) return;
  if (!infrastructureError) console.error("[Queue] Indexing paused: native IPC capability unavailable", error);
  infrastructureError = error;
  _isProcessing = false;
  reportStatus("Indexing paused: fully restart OpenOnyx to update its native API", true);
  await persistQueue();
}

function checkMetadataInfrastructure(api: any, runGeneration: number): Promise<boolean> {
  if (infrastructureError) return Promise.resolve(false);
  if (metadataPreflight && metadataPreflight.api === api && metadataPreflight.generation === runGeneration) return metadataPreflight.promise;
  const promise = (async () => {
    try {
      // Probe the real handler before consuming jobs or pruning embeddings.
      await requestFileMetadata(api, ".", typeof window !== "undefined" ? (window as any).__oo_vault_path : undefined);
      return runGeneration === queueGeneration;
    } catch (error) {
      if (runGeneration !== queueGeneration) return false;
      if (!(error instanceof MissingIpcCapabilityError)) throw error;
      await pauseForInfrastructure(error, runGeneration);
      return false;
    }
  })();
  metadataPreflight = { api, generation: runGeneration, promise };
  void promise.finally(() => { if (metadataPreflight?.promise === promise) metadataPreflight = null; }).catch(() => {});
  return promise;
}

/** Explicit retry after the native capability is repaired; no automatic spin. */
export async function resumeProcessing(api?: any): Promise<void> {
  const generation = queueGeneration;
  try {
    await requestFileMetadata(api, ".", typeof window !== "undefined" ? (window as any).__oo_vault_path : undefined);
  } catch (error) {
    if (error instanceof MissingIpcCapabilityError) { await pauseForInfrastructure(error, generation); return; }
    throw error;
  }
  if (generation !== queueGeneration) return;
  infrastructureError = null;
  await startProcessing(api);
}

async function processBatch(api: any, runGeneration: number): Promise<boolean> {
  if (runGeneration !== queueGeneration) return false;
  if (deferred && !isCurrent(deferred)) supersedeRecovery();
  if (deferred && (deferred.phase !== "queued" || !areEmbeddingsAvailable()) &&
      _queue.some(job => recoveryJobs.has(job))) {
    // The scan can finish before the processor's IPC probe or typing delay.
    // Park its already persisted jobs until a fresh inventory revalidates them.
    markParkedSnapshots();
    if (deferred.phase === "queued") deferred.phase = "waiting";
    _isProcessing = false;
    reportStatus("Local analysis fallback ready");
    return false;
  }
  if (!areEmbeddingsAvailable()) {
    _queue = [];
    queuedJobs.clear(); activeJobs.clear();
    _isProcessing = false;
    reportStatus("Local analysis fallback ready");
    await persistQueue();
    return false;
  }

  sortQueue();
  // Prepare fewer notes at once in WebKit while background inference runs.
  const batch = _queue.splice(0, isTauriDesktop() ? 2 : BATCH_SIZE);
  for (const job of batch) { queuedJobs.delete(jobKey(job)); activeJobs.set(jobKey(job), job); }
  if (batch.length === 0) return true;

  const store = await loadStoreAsync();
  const outcomes = await Promise.all(batch.map(async (job) => {
    if (cancelledJobs.has(job) || runGeneration !== queueGeneration) return { job, cancelled: true };
    try {
      // Load content on demand. This is intentionally parallel only within the
      // small preparation batch; ONNX remains serialized by the scheduler.
      let content = job.content;
      if (!content && api?.readFile) {
        try { content = await timeEmbeddingOperation('noteReadMs', () => api.readFile(job.path)); }
        catch (error) { return { job, error }; }
      }
      if (runGeneration !== queueGeneration || cancelledJobs.has(job)) return { job, cancelled: true };
      job.content = content;
      if (typeof content !== 'string') return { job, error: new Error('Missing source') };
      if (job.type === 'embed') {
        // Vault scans already supplied a stat result. Reuse it for startup;
        // watcher/save jobs without one still use the validated native IPC.
        const metadata = !parkedSnapshots.has(job) && job.modifiedAt !== undefined && job.size !== undefined
          ? (countEmbeddingMetric('metadataReuse'), { modifiedAt: job.modifiedAt, size: job.size })
          : await timeEmbeddingOperation('metadataReadMs', () => requestFileMetadata(api, job.path, typeof window !== 'undefined' ? (window as any).__oo_vault_path : undefined));
        if (runGeneration !== queueGeneration || cancelledJobs.has(job)) return { job, cancelled: true };
        if (metadata === null) return { job, skipped: true };
        // Only a snapshot that crossed an outage needs a source check.
        if (parkedSnapshots.has(job)) {
          content = await timeEmbeddingOperation('noteReadMs', () => api.readFile(job.path));
          if (runGeneration !== queueGeneration || cancelledJobs.has(job)) return { job, cancelled: true };
          if (typeof content !== 'string') return { job, error: new Error('Missing source') };
          job.content = content;
        }
        await embedNote(store, job.path, content, metadata.modifiedAt, metadata.size, job.priority === 0 ? 1 : 2);
      } else {
        await getAnnotation(job.path, content);
      }
      return { job, completed: true };
    } catch (error) {
      return { job, error };
    }
  }));

  if (runGeneration !== queueGeneration) return false;
  const infrastructure = outcomes.find((outcome) => outcome.error instanceof MissingIpcCapabilityError)?.error as MissingIpcCapabilityError | undefined;
  for (const outcome of outcomes) {
    const { job } = outcome;
    if (activeJobs.get(jobKey(job)) === job) activeJobs.delete(jobKey(job));
    if (outcome.cancelled || cancelledJobs.has(job)) continue;
    if (outcome.error instanceof MissingIpcCapabilityError) {
      if (!cancelledJobs.has(job) && !queuedJobs.has(jobKey(job))) enqueueJob(job);
      continue;
    }
    if ("error" in outcome) failedJobs++;
    if (outcome.error) console.warn(`[Queue] Failed ${job.type} for ${job.path}:`, outcome.error);
    _processedCount++;
    reportStatus();
  }
  if (infrastructure) {
    await pauseForInfrastructure(infrastructure, runGeneration);
    return false;
  }

  // Persist queue state periodically
  if (_processedCount % 10 === 0) {
    persistQueue();
  }

  return true;
}

export async function startProcessing(api?: any): Promise<void> {
  if (_isProcessing) return;
  if (_queue.length === 0 || infrastructureError) return;
  const generation = queueGeneration;
  if (_queue.some((job) => job.type === "embed") && !await checkMetadataInfrastructure(api, generation)) return;
  // Concurrent starts may have awaited the same preflight.
  if (_isProcessing || generation !== queueGeneration) return;

  _isProcessing = true;
  const runGeneration = queueGeneration;
  const started = performance.now();
  let announced = false;
  while (_queue.length > 0) {
    // The inference scheduler pauses model work during input, but reading,
    // hashing and splitting the next batch also compete with editor frames.
    // Leave jobs in the queue so later saves coalesce while we wait.
    const delay = isTauriDesktop() ? embeddingScheduler.backgroundDelayMs : 0;
    if (delay > 0) {
      await new Promise<void>(resolve => setTimeout(resolve, Math.ceil(delay)));
      if (runGeneration !== queueGeneration) return;
      continue;
    }
    if (!announced) {
      reportStatus("Analyzing your notes...");
      announced = true;
    }
    const canContinue = await processBatch(api, runGeneration);
    if (!canContinue) return;
    // Yield between batches; the Tauri preview uses a longer pause to reduce
    // contention with WebKit rendering during background indexing.
    await timeEmbeddingOperation('backgroundYieldMs', () => new Promise<void>((resolve) => setTimeout(resolve, isTauriDesktop() ? 75 : 0)));
  }

  if (runGeneration !== queueGeneration) return;
  if (deferred?.phase === "queued") deferred = null;
  recordEmbeddingMetric("indexProcessingMs", performance.now() - started);
  recordEmbeddingMetric("vaultIndexMs", performance.now() - (vaultIndexStarted ?? started));
  vaultIndexStarted = null;
  recordEmbeddingMetric("notesPerSecond", _processedCount / Math.max(1, performance.now() - started) * 1000);
  _isProcessing = false;
  _processedCount = 0;
  _totalCount = 0;
  reportStatus(completionMessage());
  failedJobs = 0;

  // Clear persisted queue
  await writeData("queue.json", { jobs: [], processedCount: 0, totalCount: 0, lastUpdated: Date.now() });

  setTimeout(() => {
    if (!_isProcessing) {
      reportStatus("");
    }
  }, 3000);
}

export function cancelProcessing(): void {
  queueGeneration++;
  initialization = null;
  deferred = null;
  failedJobs = 0;
  for (const job of activeJobs.values()) if (job.type === 'embed') invalidateEmbeddingPath(job.path);
  queuedJobs.clear(); activeJobs.clear();
  _queue = [];
  _isProcessing = false;
  _processedCount = 0;
  _totalCount = 0;
  reportStatus("");
  writeData("queue.json", { jobs: [], processedCount: 0, totalCount: 0, lastUpdated: Date.now() });
}

export function resetQueueState(): void {
  queueGeneration++;
  initialization = null;
  deferred = null;
  failedJobs = 0;
  for (const job of activeJobs.values()) if (job.type === 'embed') invalidateEmbeddingPath(job.path);
  queuedJobs.clear(); activeJobs.clear();
  vaultIndexStarted = null;
  if (_reportTimeout) clearTimeout(_reportTimeout);
  _reportTimeout = null;
  _queue = [];
  _isProcessing = false;
  _processedCount = 0;
  _totalCount = 0;
  _queueLoaded = false;
  infrastructureError = null;
  metadataPreflight = null;
  reportStatus("");
}

if (typeof window !== "undefined") window.addEventListener("openonyx:vault-changing", resetQueueState);

if (typeof window !== 'undefined') {
  // A reconnect can arrive before the processor's typing delay expires.
  window.addEventListener('offline', markParkedSnapshots);
  window.addEventListener('openonyx:embeddings-available', resumeDeferredScan);
  window.addEventListener('focus', () => {
    // The native watcher excludes the hidden model cache. Check on return,
    // only when an offline vault still needs reconciliation.
    if (!deferred || !isCurrent(deferred)) return;
    if (areEmbeddingsAvailable()) void resumeDeferredScan();
    else void updateAvailability();
  });
  window.addEventListener('openonyx:embedding-model-state', ((event: CustomEvent<'loading' | 'downloading' | 'ready'>) => {
    if (!_isProcessing) return;
    if (event.detail === 'downloading') {
      reportStatus('Downloading local analysis model...', true);
    } else if (event.detail === 'loading') {
      reportStatus('Loading local analysis engine...', true);
    } else {
      reportStatus(undefined, true);
    }
  }) as EventListener);
}

export function getQueueLength(): number {
  return _queue.length;
}

export function isQueueRunning(): boolean {
  return _isProcessing;
}

// ── Vault initialization ─────────────────────────────────────────────────────

export interface VaultNoteMetadata {
  path: string;
  modifiedAt: number;
  size: number;
}

export function collectAllMdMetadata(entries: FileEntry[]): VaultNoteMetadata[] {
  const result: VaultNoteMetadata[] = [];
  for (const entry of entries) {
    if (entry.isDirectory && entry.children) {
      result.push(...collectAllMdMetadata(entry.children));
    } else if (!entry.isDirectory && entry.name.endsWith(".md")) {
      result.push({ path: entry.path, modifiedAt: entry.modifiedAt, size: entry.size });
    }
  }
  return result;
}

const selectedVault = (): string | undefined =>
  typeof window !== "undefined" ? (window as any).__oo_vault_path : undefined;

function isCurrent(scan: VaultScan): boolean {
  return (initialization?.scan === scan || deferred === scan) &&
    scan.generation === queueGeneration && scan.embeddingGeneration === getEmbeddingGeneration() &&
    scan.vault === selectedVault();
}

function discardRecoveryJobs(missing?: Set<string>, validPaths?: Set<string>): boolean {
  const oldLength = _queue.length;
  _queue = _queue.filter(job => {
    const owner = recoveryJobs.get(job);
    if (!owner || (owner === "save" ? validPaths : missing)?.has(job.path)) return true;
    queuedJobs.delete(jobKey(job));
    return false;
  });
  if (_queue.length === oldLength) return false;
  _totalCount = _processedCount + _queue.length + activeJobs.size;
  return true;
}

function supersedeRecovery(replacement?: VaultNoteMetadata[]): void {
  if (!deferred) return;
  const current = isCurrent(deferred);
  deferred = null;
  const validPaths = current && replacement ? new Set(replacement.map(note => note.path)) : undefined;
  if (discardRecoveryJobs(undefined, validPaths) && current) void persistQueue();
}

async function resumeDeferredScan(): Promise<void> {
  const scan = deferred;
  if (!scan || scan.phase !== "waiting" || !areEmbeddingsAvailable()) return;
  if (!isCurrent(scan)) { supersedeRecovery(); return; }
  scan.phase = "refreshing";
  try {
    // Renames and ordinary modifications may not have published a new tree.
    const tree = await scan.api.getFileTree();
    if (!isCurrent(scan) || !areEmbeddingsAvailable()) return;
    await scheduleScan(collectAllMdMetadata(tree), scan);
  } catch (error) {
    console.warn("[Queue] Deferred vault indexing failed:", error);
  } finally {
    if (deferred === scan && deferred.phase !== "queued") deferred.phase = "waiting";
  }
}

function canReconcile(scan: VaultScan, count: number): boolean {
  if (!isCurrent(scan)) return false;
  if (areEmbeddingsAvailable()) return true;

  deferred = { ...scan, phase: "waiting" };
  if (!_isProcessing) {
    _processedCount = 0;
    _totalCount = count;
    reportStatus("Local analysis fallback ready");
  }
  // The module's first cache probe can precede selection of the desktop vault.
  void updateAvailability();
  return false;
}

// Check at publication time too: a live save may already be in the processor
// when a delayed inventory finishes. Enqueueing metadata would cancel it.
function protectLiveSave(path: string, recovering: boolean): boolean {
  const key = `embed:${path}`;
  const active = activeJobs.get(key);
  if (active && !cancelledJobs.has(active) && (recovering || recoveryJobs.get(active) === "save")) return true;
  const queued = queuedJobs.get(key);
  if (!queued) return false;
  if (recovering && !recoveryJobs.has(queued)) recoveryJobs.set(queued, "save");
  return recoveryJobs.get(queued) === "save";
}

async function initializeVaultInternal(allNotes: VaultNoteMetadata[], scan: VaultScan): Promise<ScanResult> {
  const { generation, activeNotePath, recentPaths, api } = scan;
  const ready = () => canReconcile(scan, allNotes.length);
  if (!ready()) return { enqueued: 0, alreadyIndexed: 0 };

  await loadPersistedQueue(scan);
  if (!ready()) return { enqueued: 0, alreadyIndexed: 0 };
  const supported = await checkMetadataInfrastructure(api, generation);
  if (!ready()) return { enqueued: 0, alreadyIndexed: 0 };
  const recovering = deferred === scan;
  if (!supported) {
    const recent = new Set(recentPaths);
    for (const note of allNotes) {
      if (protectLiveSave(note.path, recovering)) continue;
      enqueueJob({
        id: `embed-${note.path}`, type: "embed", path: note.path, content: "",
        priority: note.path === activeNotePath ? 0 : recent.has(note.path) ? 1 : 2,
        enqueuedAt: Date.now(), modifiedAt: note.modifiedAt, size: note.size,
      });
    }
    await persistQueue();
    return { enqueued: allNotes.length, alreadyIndexed: 0 };
  }

  // CRITICAL: await disk-loaded embeddings so we can skip notes that
  // already have cached embeddings. Without this, the in-memory Map is
  // empty and every note looks "new", causing full re-analysis.
  const store = await loadStoreAsync();
  if (!ready()) return { enqueued: 0, alreadyIndexed: 0 };

  // Prune any stored embeddings for notes that have been deleted from the vault
  const validNotePaths = new Set(allNotes.map((n) => n.path));
  pruneMissingEmbeddings(store, validNotePaths);

  // Keep partial results private until the last asynchronous metadata check.
  // An empty or newer inventory may supersede this one while reading a note.
  const missing: VaultNoteMetadata[] = [];
  let alreadyIndexed = 0;
  const recentSet = new Set(recentPaths);
  const now = Date.now();

  if (!_isProcessing) _processedCount = 0;

  for (const note of allNotes) {
    const existing = store.entries.get(note.path);
    const hasStoredSignal = existing?.vector?.some((value) => Math.abs(value) > 1e-8);
    const isUnchanged = existing &&
                        existing.schemaVersion === EMBEDDING_SCHEMA_VERSION &&
                        existing.vectorType !== "lexical-v1" &&
                        existing.modifiedAt === note.modifiedAt &&
                        existing.size === note.size &&
                        (hasStoredSignal || note.size < 5);
    if (isUnchanged) {
      alreadyIndexed++;
      continue;
    }

    // The parked owner will read this path once, after membership is known.
    const owner = queuedJobs.get(`embed:${note.path}`);
    if (existing && api?.readFile && !(owner && parkedSnapshots.has(owner))) {
      try {
        const content = await api.readFile(note.path);
        if (!ready()) return { enqueued: 0, alreadyIndexed: 0 };
        if (
          typeof content === "string" &&
          refreshEmbeddingMetadataIfUnchanged(store, note.path, content, note.modifiedAt, note.size)
        ) {
          alreadyIndexed++;
          continue;
        }
      } catch {
        // If content cannot be read here, let the queue processor handle/skip it.
        if (!ready()) return { enqueued: 0, alreadyIndexed: 0 };
      }
    }
    missing.push(note);
  }

  let changed = recovering && discardRecoveryJobs(new Set(missing.map(note => note.path)), validNotePaths);
  for (const note of missing) {
    if (protectLiveSave(note.path, recovering)) continue;
    let priority = 2;
    if (note.path === activeNotePath) priority = 0;
    else if (recentSet.has(note.path)) priority = 1;

    const queued = queuedJobs.get(`embed:${note.path}`);
    if (recovering && queued && queued.modifiedAt === note.modifiedAt &&
        queued.size === note.size && queued.priority <= priority) continue;
    const job: BackgroundJob = {
      id: `embed-${note.path}`,
      type: "embed",
      path: note.path,
      content: "",
      priority,
      enqueuedAt: now,
      modifiedAt: note.modifiedAt,
      size: note.size,
    };
    if (recovering) recoveryJobs.set(job, "metadata");
    enqueueJob(job);
    changed = true;
  }

  _totalCount = _processedCount + _queue.length + activeJobs.size;
  if (changed || (!recovering && _queue.length)) await persistQueue();
  if (_queue.length && ready()) {
    if (deferred === scan && _queue.some(job => recoveryJobs.has(job))) deferred.phase = "queued";
    void startProcessing(api).catch(error => {
      if (deferred === scan && isCurrent(scan)) deferred.phase = "waiting";
      console.warn("[Queue] Failed to start vault indexing:", error);
    });
  }

  return { enqueued: missing.length, alreadyIndexed };
}

/** Coalesce duplicate scans; delay startup inference until the editor can paint. */
export function initializeVault(
  allNotes: VaultNoteMetadata[], activeNotePath?: string | null, recentPaths: string[] = [], api?: any,
): Promise<ScanResult> {
  return scheduleScan(allNotes, {
    generation: queueGeneration, embeddingGeneration: getEmbeddingGeneration(), vault: selectedVault(),
    activeNotePath, recentPaths, api,
  });
}

function scheduleScan(allNotes: VaultNoteMetadata[], scan: VaultScan): Promise<ScanResult> {
  if (allNotes.length === 0) {
    supersedeRecovery();
    initialization = null;
    return Promise.resolve({ enqueued: 0, alreadyIndexed: 0 });
  }
  const key = JSON.stringify(allNotes);
  // A recovery must not join the offline attempt that just deferred it.
  if (deferred !== scan) {
    if (initialization && initialization.key === key && isCurrent(initialization.scan)) {
      return initialization.promise;
    }
    supersedeRecovery(allNotes);
  }
  if (vaultIndexStarted === null) vaultIndexStarted = performance.now();
  const prior = initialization?.promise;
  const promise = (async () => {
    if (prior) {
      // Serialize scans without propagating an older failure to its successor.
      // The original promise still rejects for the caller that owns it.
      await prior.catch(() => {});
      if (!isCurrent(scan)) return { enqueued: 0, alreadyIndexed: 0 };
    }
    await new Promise((resolve) => setTimeout(resolve, isTauriDesktop() ? 1500 : 300));
    if (!isCurrent(scan)) return { enqueued: 0, alreadyIndexed: 0 };
    const result = await initializeVaultInternal(allNotes, scan);
    // A published recovery still owns its jobs until the processor drains them.
    if (deferred === scan && deferred.phase === "refreshing") deferred = null;
    return result;
  })();
  initialization = { scan, key, promise };
  void promise.finally(() => { if (initialization?.scan === scan) initialization = null; }).catch(() => {});
  return promise;
}
