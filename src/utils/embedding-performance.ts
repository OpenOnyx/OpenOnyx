/** Local development diagnostics. Samples are bounded and never leave the app. */
export const embeddingMetricsEnabled = import.meta.env.DEV || ['test', 'embedding-benchmark'].includes(import.meta.env.MODE);
const enabled = embeddingMetricsEnabled;
const samples = new Map<string, number[]>();
const counters = new Map<string, number>();

/** Finite development probe; this measures callbacks, not presented frames. */
export function measureFrameCadence(durationMs = 3000): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    const intervals: number[] = [];
    let previous: number | undefined;
    let frame = 0;
    const sample = (now: number) => {
      if (previous !== undefined) intervals.push(now - previous);
      previous = now;
      frame = requestAnimationFrame(sample);
    };
    frame = requestAnimationFrame(sample);
    setTimeout(() => {
      cancelAnimationFrame(frame);
      const sorted = [...intervals].sort((a, b) => a - b);
      resolve({ visibility: document.visibilityState, focused: document.hasFocus(), samples: intervals.length,
        callbackRateHz: intervals.length ? 1000 * intervals.length / intervals.reduce((a, b) => a + b, 0) : null,
        medianMs: sorted[Math.floor(sorted.length / 2)] ?? null,
        p95Ms: sorted[Math.ceil(sorted.length * .95) - 1] ?? null,
        devicePixelRatio: window.devicePixelRatio });
    }, durationMs);
  });
}

if (import.meta.hot) {
  import.meta.hot.accept();
  Object.assign(window, { __openonyxMeasureFrames: measureFrameCadence });
}


export function recordEmbeddingMetric(name: string, value: number): void {
  if (!enabled) return;
  const values = samples.get(name) || [];
  if (values.length === 256) values.shift();
  values.push(value);
  samples.set(name, values);
}

export function countEmbeddingMetric(name: string, amount = 1): void {
  if (enabled) counters.set(name, (counters.get(name) || 0) + amount);
}

export function embeddingPerformanceSnapshot() {
  const summaries = Object.fromEntries([...samples].map(([name, values]) => {
    const ordered = [...values].sort((a, b) => a - b);
    return [name, { count: values.length, average: values.reduce((sum, value) => sum + value, 0) / values.length, p95: ordered[Math.max(0, Math.ceil(ordered.length * 0.95) - 1)] }];
  }));
  return { counters: Object.fromEntries(counters), samples: Object.fromEntries(samples), summaries };
}

export async function timeEmbeddingOperation<T>(name: string, run: () => Promise<T>): Promise<T> {
  if (!enabled) return run();
  const start = performance.now();
  try { return await run(); } finally { recordEmbeddingMetric(name, performance.now() - start); }
}

export function resetEmbeddingPerformance(): void {
  counters.clear();
  samples.clear();
}

export function startEmbeddingResponsivenessMonitor(): () => void {
  if (!enabled || typeof window === 'undefined') return () => {};
  let last = performance.now();
  const timer = setInterval(() => {
    const now = performance.now();
    recordEmbeddingMetric('eventLoopDelayMs', Math.max(0, now - last - 100));
    last = now;
    const memory = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
    if (memory) recordEmbeddingMetric('rendererHeapBytes', memory.usedJSHeapSize);
  }, 100);
  let observer: PerformanceObserver | undefined;
  if (typeof PerformanceObserver !== 'undefined' && PerformanceObserver.supportedEntryTypes?.includes('longtask')) {
    observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) recordEmbeddingMetric('rendererLongTaskMs', entry.duration);
    });
    observer.observe({ entryTypes: ['longtask'] });
  }
  Object.assign(window, { __embeddingPerformance: embeddingPerformanceSnapshot });
  return () => { clearInterval(timer); observer?.disconnect(); };
}
