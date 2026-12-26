import { beforeEach, expect, it, vi } from 'vitest';

const invoke = vi.hoisted(() => vi.fn());
const listen = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));
vi.mock('@tauri-apps/api/event', () => ({ listen }));
import { tauriVault } from '../src/desktop/tauri-vault';

beforeEach(() => { invoke.mockReset(); listen.mockReset(); });

it('sends the originally selected vault with each UTF-8 save', async () => {
  invoke.mockResolvedValue(undefined);
  await tauriVault.saveNote('/vault A', 'notes/hi.md', 'hello 📝');
  expect(invoke).toHaveBeenCalledWith('save_note_bytes', new TextEncoder().encode('hello 📝'), {
    headers: { 'x-openonyx-vault': '%2Fvault%20A', 'x-openonyx-path': 'notes%2Fhi.md' },
  });
});

it('sends binary note bytes unchanged rather than allocating a numeric array', async () => {
  invoke.mockResolvedValue(undefined);
  const bytes = new Uint8Array([0, 127, 255]);
  await tauriVault.saveBinary('/vault ü', 'files/a #1.bin', bytes);
  expect(invoke).toHaveBeenCalledWith('save_note_bytes', bytes, {
    headers: { 'x-openonyx-vault': '%2Fvault%20%C3%BC', 'x-openonyx-path': 'files%2Fa%20%231.bin' },
  });
  expect(invoke.mock.calls[0][1]).toBe(bytes);
});

it('decodes note bytes as UTF-8', async () => {
  invoke.mockResolvedValue(new TextEncoder().encode('hello 📝').buffer);
  await expect(tauriVault.readNote('/vault', 'note.md')).resolves.toBe('hello 📝');
  expect(invoke).toHaveBeenCalledWith('read_note', { path: 'note.md', expectedVault: '/vault' });
});

it('keeps vault identity on metadata and data requests', async () => {
  invoke.mockResolvedValue([1, 2, 3]);
  await expect(tauriVault.readData('/vault', 'cache/data')).resolves.toEqual(new Uint8Array([1, 2, 3]));
  expect(invoke).toHaveBeenCalledWith('vault_data_read', { path: 'cache/data', expectedVault: '/vault' });
});

it('removes the event listener if starting the watcher fails', async () => {
  const unlisten = vi.fn();
  listen.mockResolvedValue(unlisten);
  invoke.mockRejectedValue(new Error('watch failed'));
  await expect(tauriVault.watchVault(() => {})).rejects.toThrow('watch failed');
  expect(unlisten).toHaveBeenCalledOnce();
});

it('sends model bytes as a raw payload without expanding them into JSON numbers', async () => {
  invoke.mockResolvedValue(undefined);
  const bytes = new Uint8Array([0, 127, 255]);
  await tauriVault.writeModel('/vault ü', 'model.onnx', bytes);
  expect(invoke).toHaveBeenCalledWith('model_cache_write', bytes, {
    headers: { 'x-openonyx-vault': encodeURIComponent('/vault ü'), 'x-openonyx-path': 'model.onnx' },
  });
});

it('distinguishes a missing model cache entry from an actual IPC error', async () => {
  invoke.mockRejectedValueOnce('OPENONYX_CACHE_NOT_FOUND').mockRejectedValueOnce('permission denied');
  await expect(tauriVault.readModel('/vault', 'config.json')).resolves.toBeNull();
  await expect(tauriVault.readModel('/vault', 'config.json')).rejects.toBe('permission denied');
});

it('keeps a UTF-8 BOM and mixed line separators on the raw note boundary', async () => {
  const bytes = new TextEncoder().encode('\uFEFFα\r\nb\nc\r');
  invoke.mockResolvedValueOnce(bytes.buffer);
  const content = await tauriVault.readNote('/vault', 'note.md');
  await tauriVault.saveNote('/vault', 'note.md', content);
  expect(invoke.mock.calls[1][1]).toEqual(bytes);
});
