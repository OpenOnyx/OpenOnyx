import { beforeEach, expect, it, vi } from 'vitest';

const vault = vi.hoisted(() => ({
  selectVault: vi.fn(), setVault: vi.fn(), currentVault: vi.fn(), vaultHistory: vi.fn(), forgetVault: vi.fn(),
  readNote: vi.fn(), readBinary: vi.fn(), saveNote: vi.fn(), saveBinary: vi.fn(), createNote: vi.fn(),
  getFileTree: vi.fn(), fileMetadata: vi.fn(), fileExists: vi.fn(), mutate: vi.fn(), watchVault: vi.fn(),
  readData: vi.fn(), writeData: vi.fn(), deleteData: vi.fn(), listData: vi.fn(),
  readModel: vi.fn(), writeModel: vi.fn(),
  saveAttachment: vi.fn(),
  rename: vi.fn(),
  importBytes: vi.fn(), importSelected: vi.fn(), selectImportFiles: vi.fn(),
}));
vi.mock('../src/desktop/tauri-vault', () => ({ tauriVault: vault }));
import { createTauriCoreApi } from '../src/desktop/tauri-core-api';

beforeEach(() => {
  for (const mock of Object.values(vault)) mock.mockReset();
  vault.setVault.mockResolvedValue(undefined);
});

it('pins note and metadata writes to the vault active at invocation', async () => {
  const api = createTauriCoreApi();
  await api.setVaultPath('/a');
  await api.writeFile('note.md', 'body');
  await api.dataWrite('workspace.json', '{}', '/a');
  expect(vault.saveNote).toHaveBeenCalledWith('/a', 'note.md', 'body');
  expect(vault.writeData).toHaveBeenCalledWith('/a', 'workspace.json', new TextEncoder().encode('{}'));
});

it('passes MiniLM cache requests through the binary model transport', async () => {
  const api = createTauriCoreApi();
  await api.embeddingCacheRead('config.json', '/a');
  expect(vault.readModel).toHaveBeenCalledWith('/a', 'config.json');
});

it('does not write without a selected vault', () => {
  const api = createTauriCoreApi();
  expect(() => api.writeFile('note.md', 'body')).toThrow('No vault selected');
});

it('suppresses recent self-write modify echoes and avoids restarting active vault watchers', async () => {
  let emitChanges: ((changes: Array<{ path: string; type: 'create' | 'modify' | 'delete' | 'rename'; isDirectory: boolean }>) => void) | null = null;
  vault.watchVault.mockImplementation(async (cb: typeof emitChanges) => {
    emitChanges = cb;
    return () => {};
  });
  vault.saveNote.mockResolvedValue(undefined);
  const api = createTauriCoreApi();
  await api.setVaultPath('/a');
  const listenerA = vi.fn();
  const listenerB = vi.fn();
  const unsubA = api.onVaultFileChanges(listenerA);
  const unsubB = api.onVaultFileChanges(listenerB);
  await Promise.resolve();
  expect(vault.watchVault).toHaveBeenCalledTimes(1);

  await api.writeFile('note.md', 'updated');
  emitChanges!([
    { path: 'note.md', type: 'modify', isDirectory: false },
    { path: 'other.md', type: 'modify', isDirectory: false },
  ]);
  expect(listenerA).toHaveBeenCalledWith([{ path: 'other.md', type: 'modify', isDirectory: false }]);
  expect(listenerB).toHaveBeenCalledWith([{ path: 'other.md', type: 'modify', isDirectory: false }]);

  unsubA();
  unsubB();
});
