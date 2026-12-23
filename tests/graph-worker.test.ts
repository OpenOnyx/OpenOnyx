import { expect, it, vi } from 'vitest';

it('leaves saved layouts idle and retires a running simulation on replacement', async () => {
  vi.useFakeTimers();
  const postMessage = vi.fn();
  const worker = { postMessage, onmessage: null as null | ((event: any) => void) };
  vi.stubGlobal('self', worker);
  try {
    await import('../src/components/graph/graphWorker');
    const send = (type: string, data?: unknown) => worker.onmessage!({ data: { type, data } });
    const layout = { nodes: [{ id: 'one', x: 1, y: 1 }], edges: [], keepAlive: true };
    send('init', layout);
    await vi.advanceTimersByTimeAsync(100);
    expect(postMessage).not.toHaveBeenCalled();
    send('start');
    await vi.advanceTimersByTimeAsync(100);
    expect(postMessage.mock.calls[0][0].ids).toEqual(['one']);
    expect(postMessage.mock.calls[1][0].ids).toBeUndefined();
    postMessage.mockClear();
    send('init', { nodes: [], edges: [] });
    await vi.advanceTimersByTimeAsync(100);
    expect(postMessage).not.toHaveBeenCalled();
  } finally {
    worker.onmessage?.({ data: { type: 'stop' } });
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
