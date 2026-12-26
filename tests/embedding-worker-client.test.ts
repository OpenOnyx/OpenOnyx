// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { EmbeddingWorkerClient } from '../src/utils/embedding-worker-client';
import { embeddingScheduler } from '../src/utils/embedding-scheduler';

function fakeWorker() {
  return { onmessage: null as any, onerror: null as any, onmessageerror: null as any,
    sent: [] as any[], terminated: false,
    postMessage(data: unknown) { this.sent.push(data); }, terminate() { this.terminated = true; },
  };
}

describe('embedding worker transport', () => {
  it('unloads an idle model and reloads it for the next request', async () => {
    vi.useFakeTimers();
    try {
      const ports = [fakeWorker(), fakeWorker()]; let created = 0;
      const client = new EmbeddingWorkerClient(() => ports[created++], async () => undefined, 30000);
      const states: string[] = [];
      client.onState = (state) => states.push(state);
      const generation = embeddingScheduler.generation;
      const first = client.infer(['first'], generation, '/wasm/');
      ports[0].onmessage({ data: { type: 'state', state: 'ready' } });
      ports[0].onmessage({ data: { type: 'result', id: ports[0].sent[0].id, generation, vectors: new Float32Array(384), cold: true, loadMs: 1, inferenceMs: 1 } });
      await first;
      vi.advanceTimersByTime(29999);
      expect(ports[0].terminated).toBe(false);
      vi.advanceTimersByTime(1);
      expect(ports[0].terminated).toBe(true);
      expect(client.ready).toBe(false);
      expect(states).toEqual(['ready', 'unloaded']);
      const second = client.infer(['second'], generation, '/wasm/');
      vi.advanceTimersByTime(30000);
      expect(ports[1].terminated).toBe(false);
      ports[1].onmessage({ data: { type: 'result', id: ports[1].sent[0].id, generation, vectors: new Float32Array(384), cold: true, loadMs: 1, inferenceMs: 1 } });
      await second;
      client.dispose();
    } finally { vi.useRealTimers(); }
  });
  it('matches IDs and transfers cache resources independently of inference replies', async () => {
    const port = fakeWorker();
    const client = new EmbeddingWorkerClient(() => port, async () => new ArrayBuffer(4));
    const generation = embeddingScheduler.generation;
    const promise = client.infer(['example'], generation, 'file:///resources/app.asar/dist/wasm/');
    const request = port.sent[0];
    port.onmessage({ data: { type: 'result', id: 99, generation, vectors: new Float32Array(384) } });
    port.onmessage({ data: { type: 'cache', id: 7, generation, operation: 'read', subpath: 'onnx/model_quantized.onnx' } });
    await Promise.resolve();
    expect(port.sent[1]).toMatchObject({ type: 'cache-result', id: 7 });
    port.onmessage({ data: { type: 'state', state: 'ready' } });
    port.onmessage({ data: { type: 'result', id: request.id, generation, vectors: new Float32Array(384), cold: true, loadMs: 2, inferenceMs: 1 } });
    expect((await promise).length).toBe(384);
    client.invalidate();
    expect(port.terminated).toBe(false);
    client.dispose();
  });

  it('rejects crashes and creates a new worker on the next request', async () => {
    const ports = [fakeWorker(), fakeWorker()]; let created = 0;
    const client = new EmbeddingWorkerClient(() => ports[created++]);
    const generation = embeddingScheduler.generation;
    const first = client.infer(['first'], generation, '/wasm/');
    const rejected = expect(first).rejects.toThrow('crashed');
    ports[0].onerror();
    await rejected;
    const next = client.infer(['next'], generation, '/wasm/');
    const id = ports[1].sent[0].id;
    ports[1].onmessage({ data: { type: 'result', id, generation, vectors: new Float32Array(384), cold: true, loadMs: 1, inferenceMs: 1 } });
    await next;
    expect(created).toBe(2);
    client.dispose();
  });

  it('rejects mismatched generations and discards old worker replies', async () => {
    const port = fakeWorker(); const client = new EmbeddingWorkerClient(() => port);
    const generation = embeddingScheduler.generation;
    const first = client.infer(['old'], generation, '/wasm/');
    const rejected = expect(first).rejects.toThrow('vault changed');
    const id = port.sent[0].id;
    port.onmessage({ data: { type: 'result', id, generation: generation + 1, vectors: new Float32Array(384) } });
    await rejected;
    client.dispose();
  });
});

it.each(['transfer', 'init', 'dispose'])('rejects pending work on %s and ignores late results', async failure => {
  const port = fakeWorker();
  const client = new EmbeddingWorkerClient(() => port);
  const generation = embeddingScheduler.generation;
  const work = client.infer(['example'], generation, '/wasm/');
  const rejected = expect(work).rejects.toBeInstanceOf(Error);
  const id = port.sent[0].id;
  if (failure === 'transfer') port.onmessageerror();
  else if (failure === 'init') port.onmessage({ data: { type: 'error', generation, id, error: 'model unavailable' } });
  else client.dispose();
  await rejected;
  client.dispose();
  port.onmessage({ data: { type: 'result', id, generation, vectors: new Float32Array(384) } });
  expect(port.terminated).toBe(true);
  expect(client.ready).toBe(false);
});
