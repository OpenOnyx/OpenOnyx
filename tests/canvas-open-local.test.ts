// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
vi.mock('y-indexeddb', () => ({ IndexeddbPersistence: class { whenSynced = Promise.resolve(); destroy() {} } }));
vi.mock('../src/lib/supabaseProvider', () => ({ SupabaseProvider: class {
  awareness = {}; connect = async () => {}; disconnect() {} requestSnapshot() {}
} }));
vi.mock('../src/lib/localdb', () => ({ localDB: { getClientId: async () => 'test-client' } }));
vi.mock('../src/lib/supabase', () => ({ isSupabaseConfigured: true }));
vi.mock('../src/lib/auth', () => ({ authManager: { getUser: () => null, getUserId: () => null } }));
vi.mock('../src/lib/syncEngine', () => ({ normalizeSyncPath: (path: string) => path }));
vi.mock('../src/utils/api', () => ({ getAPI: () => ({ readFile: async () => '{"nodes":[],"edges":[]}' }) }));
import { yDocManager } from '../src/lib/yDocManager';
afterEach(() => { yDocManager.closeAll(); vi.useRealTimers(); });

it('opens an empty local canvas without waiting for nonexistent remote peers', async () => {
  vi.useFakeTimers();
  const ready = vi.fn();
  const open = yDocManager.openDoc('local.canvas', 'local').then(ready);
  await vi.advanceTimersByTimeAsync(0);
  expect(ready).toHaveBeenCalledTimes(1);
  await open;
});

it('retains the peer-sync window for an empty cloud canvas', async () => {
  vi.useFakeTimers();
  const ready = vi.fn();
  const open = yDocManager.openDoc('cloud.canvas', 'cloud-space').then(ready);
  await vi.advanceTimersByTimeAsync(299);
  expect(ready).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(ready).toHaveBeenCalledTimes(1);
  await open;
});
