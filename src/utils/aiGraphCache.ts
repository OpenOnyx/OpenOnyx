// File operations can invalidate the graph without importing its renderer.
interface CachedGraph {
  vaultPath: string;
  graphData: any;
}

export const aiGraphCache: { current: CachedGraph | null } = { current: null };

export function resetAIGraphCache(): void {
  aiGraphCache.current = null;
}
