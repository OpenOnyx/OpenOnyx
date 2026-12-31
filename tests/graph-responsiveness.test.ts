// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  init: vi.fn(async () => {}), setData: vi.fn(), positions: vi.fn(), resize: vi.fn(), destroy: vi.fn(),
  graph: vi.fn(async () => ({ nodes: [
    { id: 'one', name: 'One', path: 'one.md', connections: 1 },
    { id: 'two', name: 'Two', path: 'two.md', connections: 1 },
  ], edges: [{ source: 'one', target: 'two' }] })),
}));
vi.mock('../src/utils/api', () => ({ getAPI: () => ({ getGraphData: mock.graph }) }));
vi.mock('../src/components/graph/GraphRenderer', () => ({ GraphRenderer: class {
  init = mock.init; setData = mock.setData; updatePositionsFromArray = mock.positions;
  resize = mock.resize; destroy = mock.destroy;
  isInitialized() { return true; }
  setCallbacks() {} setNodeStyle() {} setEdgeStyle() {} setLabelStyle() {} setBackgroundColor() {}
  centerView() {} getAllPositions() { return new Map(); }
} }));
import { GraphView } from '../src/components/graph/GraphView';
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let worker: { onmessage: ((message: { data: any }) => void) | null; postMessage: ReturnType<typeof vi.fn>; terminate: ReturnType<typeof vi.fn> };
const commits = vi.fn();
beforeEach(() => {
  localStorage.clear(); commits.mockClear();
  mock.init.mockReset().mockResolvedValue(undefined); mock.setData.mockClear(); mock.positions.mockClear(); mock.resize.mockClear();
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 800, 600));
  vi.stubGlobal('Worker', class { onmessage = null; postMessage = vi.fn(); terminate = vi.fn(); constructor() { worker = this; } });
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); localStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
async function render(vaultPath = '/fixture') {
  await act(async () => root.render(React.createElement(React.Profiler, { id: 'graph', onRender: commits },
    React.createElement(GraphView, { theme: 'dark', vaultPath, onNodeClick: vi.fn(), onClose: vi.fn() }))));
}

it('updates every physics packet without rerendering the graph controls', async () => {
  await render();
  const before = commits.mock.calls.length;
  for (let i = 0; i < 10; i++) act(() => worker.onmessage?.({ data: {
    type: 'tick', ids: i === 0 ? ['one', 'two'] : undefined, positions: new Float32Array([i, 0, i + 1, 1]).buffer, alpha: (10 - i) / 10,
  } }));
  expect(mock.positions).toHaveBeenCalledTimes(10);
  expect(mock.positions.mock.calls.at(-1)?.[0]).toEqual(['one', 'two']);
  expect(commits).toHaveBeenCalledTimes(before);
  expect(host.querySelector('.graph-tools-sim-indicator')?.textContent).toContain('10%');
});

it('shows an immediate empty state when no vault is selected', async () => {
  await act(async () => root.render(React.createElement(GraphView, {
    theme: 'dark', vaultPath: null, onNodeClick: vi.fn(), onClose: vi.fn(),
  })));
  expect(host.textContent).toContain('Open a vault to view its graph.');
  expect(host.textContent).not.toContain('Loading graph');
});

it('does not initialize a disposed renderer after its asynchronous startup finishes', async () => {
  let finish!: () => void;
  mock.init.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
  await render();
  await act(async () => root.unmount());
  root = createRoot(host);
  await act(async () => finish());
  expect(mock.setData).not.toHaveBeenCalled();
  expect(worker.terminate).toHaveBeenCalled();
});

it('shows a recoverable local error when the graph renderer cannot start', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  mock.init.mockRejectedValueOnce(new Error('context unavailable'));
  await render();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('Graph could not start.');
  expect(worker.terminate).toHaveBeenCalled();
  act(() => [...host.querySelectorAll('button')].find(button => button.textContent === 'Try again')!.click());
  await act(async () => {});
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(mock.setData).toHaveBeenCalledTimes(1);
});

it('updates a filter when the replacement has the same number of nodes', async () => {
  await render();
  act(() => host.querySelector<HTMLButtonElement>('[aria-label="Graph filters and settings"]')!.click());
  const input = host.querySelector<HTMLInputElement>('[aria-label="Filter nodes by name"]')!;
  const filter = (query: string) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, query);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  await act(async () => filter('One'));
  expect(mock.setData.mock.calls.at(-1)?.[0].map((node: any) => node.id)).toEqual(['one']);
  await act(async () => filter('Two'));
  expect(mock.setData.mock.calls.at(-1)?.[0].map((node: any) => node.id)).toEqual(['two']);
});

it('does not replace the next vault graph with a slower result from the previous vault', async () => {
  let finish!: (value: any) => void;
  mock.graph.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
    .mockResolvedValueOnce({ nodes: [
      { id: 'new-one', name: 'New One', path: 'new-one.md', connections: 1 },
      { id: 'new-two', name: 'New Two', path: 'new-two.md', connections: 1 },
    ], edges: [{ source: 'new-one', target: 'new-two' }] });
  await render('/old');
  await render('/new');
  await act(async () => finish({ nodes: [], edges: [] }));
  expect(host.textContent).toContain('2 nodes');
  expect(mock.setData.mock.calls.at(-1)?.[0].map((node: any) => node.id)).toEqual(['new-one', 'new-two']);
});
