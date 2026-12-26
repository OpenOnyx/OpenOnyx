import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { Worker } from 'node:worker_threads';
import { getAPI } from '../src/utils/api';
import { EmbeddingWorkerClient } from '../src/utils/embedding-worker-client';
import { embeddingScheduler } from '../src/utils/embedding-scheduler';

const binary = 'onnx/model_quantized.onnx';
const hash = (v: Uint8Array) => createHash('sha256').update(v).digest('hex');
const invoke = vi.fn();
const clients: EmbeddingWorkerClient[] = [];

beforeEach(() => {
  invoke.mockReset();
  vi.stubGlobal('window', { __TAURI_INTERNALS__: { invoke, metadata: { currentWindow: { label: 'main' } } }, __oo_vault_path: 'A' });
  getAPI();
});
afterEach(() => {
  for (const c of clients.splice(0)) c.dispose();
  vi.unstubAllGlobals();
});

function harness() {
  const replies = new Map<number, any>();
  const port = {
    onmessage: null as any, onerror: null as any, onmessageerror: null as any,
    terminate: vi.fn(),
    postMessage(m: any, transfer: Transferable[] = []) {
      if (m.type === 'cache-result') replies.set(m.id, structuredClone(m, { transfer }));
    },
  };
  const client = new EmbeddingWorkerClient(() => port);
  clients.push(client);
  const generation = embeddingScheduler.generation;
  const pending = client.infer(['test'], generation, '/wasm/').catch(error => error);
  let sequence = 0;
  async function read(subpath = binary) {
    const id = ++sequence;
    port.onmessage({ data: { type: 'cache', operation: 'read', id, generation, subpath } });
    await vi.waitFor(() => expect(replies.has(id)).toBe(true));
    return replies.get(id);
  }
  return { port, read, pending, client, replies };
}

it('keeps the original Tauri responses attached and reloads exact bytes in a real worker', async () => {
  const expected = new Uint8Array([0, 1, 127, 128, 255]);
  const buffers: ArrayBuffer[] = [];
  invoke.mockImplementation(async (name, args) => {
    expect(name).toBe('model_cache_read');
    expect(args).toEqual({ path: binary, expectedVault: 'A' });
    const buffer = new Uint8Array(expected).buffer;
    buffers.push(buffer);
    return buffer;
  });
  const h = harness();
  const a = await Promise.all([h.read(), h.read()]);
  h.client.dispose();
  const b = await harness().read();
  expect(buffers.map(v => v.byteLength)).toEqual([5, 5, 5]);
  const receiver = new Worker(`
    const { parentPort } = require('node:worker_threads');
    parentPort.on('message', b => parentPort.postMessage([b.byteLength,
      require('node:crypto').createHash('sha256').update(new Uint8Array(b)).digest('hex')]));
  `, { eval: true });
  try {
    for (const { data } of [...a, b]) {
      expect(new Uint8Array(data)).toEqual(expected);
      const received = new Promise(resolve => receiver.once('message', resolve));
      receiver.postMessage(data, [data]);
      expect(data.byteLength).toBe(0);
      expect(await received).toEqual([expected.length, hash(expected)]);
    }
  } finally { await receiver.terminate(); }
});

it.each([[0, 6], [0, 3], [2, 3]])('copies borrowed range %i + %i without detaching aliases', async (offset, length) => {
  const backing = new Uint8Array([5, 1, 9, 2, 3, 8]);
  const alias = backing.subarray(offset, offset + length);
  window.electronAPI = { embeddingCacheRead: async () => alias } as any;
  const { read } = harness();
  const results = await Promise.all([read(), read()]);
  results.push(await read());
  for (const r of results) expect(new Uint8Array(r.data)).toEqual(alias);
  expect(backing.byteLength).toBe(6);
});

it('does not transfer a retained result even when wrapping a native reader', async () => {
  const keep = new Uint8Array([4, 2]);
  invoke.mockResolvedValue(keep.buffer);
  const native = getAPI().embeddingCacheRead;
  window.electronAPI = { embeddingCacheRead: (...args: Parameters<typeof native>) => native(...args) } as any;
  expect(new Uint8Array((await harness().read()).data)).toEqual(keep);
  expect(keep.byteLength).toBe(2);
});

it('retains cache miss and error behavior without an implicit retry', async () => {
  const detached = new ArrayBuffer(4);
  structuredClone(detached, { transfer: [detached] });
  invoke.mockResolvedValueOnce(detached).mockResolvedValueOnce(new ArrayBuffer(0))
    .mockRejectedValueOnce('permission denied').mockResolvedValueOnce(new Uint8Array([255]).buffer);
  const { read } = harness();
  expect((await read()).error).toBeTruthy();
  expect((await read()).data).toBeUndefined();
  expect((await read()).error).toContain('permission denied');
  expect((await read('config.json')).data).toBeUndefined();
  expect(invoke).toHaveBeenCalledTimes(4);
});

it('drops a held A response after disposal and B to A reselection', async () => {
  let release!: (value: ArrayBuffer) => void;
  invoke.mockReturnValueOnce(new Promise(resolve => { release = resolve; }));
  const h = harness();
  h.port.onmessage({ data: { type: 'cache', generation: embeddingScheduler.generation, operation: 'read', id: 1, subpath: binary } });
  for (const root of ['B', 'A']) {
    (window as any).__oo_vault_path = root;
    embeddingScheduler.invalidate();
    h.client.invalidate();
  }
  const late = new ArrayBuffer(12);
  release(late);
  expect(await h.pending).toBeInstanceOf(Error);
  invoke.mockResolvedValueOnce(new ArrayBuffer(7));
  expect((await harness().read()).data.byteLength).toBe(7);
  expect(h.replies.size).toBe(0);
  expect(late.byteLength).toBe(12);
});

it('times out a stalled worker and allows a fresh initialization', async () => {
  vi.useFakeTimers();
  try {
    const h = harness();
    await vi.advanceTimersByTimeAsync(180000);
    expect((await h.pending).message).toMatch(/timed out/);
    expect(h.port.terminate).toHaveBeenCalledOnce();
    expect(h.client.ready).toBe(false);
  } finally { vi.useRealTimers(); }
  invoke.mockResolvedValueOnce(new ArrayBuffer(17));
  expect((await harness().read()).data.byteLength).toBe(17);
});
