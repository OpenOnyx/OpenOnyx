// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { selectCanvasPreviews, useCanvasPreviews } from '../src/components/canvas/canvasPreviews';
import type { CanvasNode } from '../src/types/canvas';
import * as Y from 'yjs';
import { Awareness } from 'y-protocols/awareness';

const mocks = vi.hoisted(() => ({
  open: vi.fn(), close: vi.fn(), preview: vi.fn((_props: unknown) => null),
  read: vi.fn(), write: vi.fn(async () => {}),
}));
vi.mock('../src/utils/api', () => ({ getAPI: () => ({ fileExists: async () => true, readFile: mocks.read, writeFile: mocks.write }) }));
vi.mock('../src/lib/yDocManager', () => ({ yDocManager: { openDoc: mocks.open, closeDoc: mocks.close } }));
vi.mock('../src/components/editor/MarkdownPreview', () => ({ MarkdownPreview: (props: any) => mocks.preview(props) }));
vi.mock('../src/lib/collaborationEngine', () => ({ collaborationEngine: {} }));
vi.mock('../src/lib/localdb', () => ({ localDB: {} }));
vi.mock('../src/lib/syncEngine', () => ({ syncEngine: {}, normalizeSyncPath: (path: string) => path }));
import { CanvasView } from '../src/components/canvas/CanvasView';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
const textNodes = (count: number): CanvasNode[] => Array.from({ length: count }, (_, i) => ({
  id: `n${i}`, type: 'text', text: `# Card ${i}`, x: i * 300, y: 0, width: 260, height: 170,
}));
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let frames: Map<number, FrameRequestCallback>;
let frameId: number;
let rendered: ReadonlySet<string>;
let cleanupDocument: (() => void) | undefined;
beforeEach(() => {
  frames = new Map(); frameId = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { frames.set(++frameId, callback); return frameId; });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  mocks.preview.mockClear(); mocks.close.mockClear(); mocks.write.mockClear();
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 800, 600));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
});
afterEach(() => { act(() => root.unmount()); cleanupDocument?.(); cleanupDocument = undefined; host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
function nextFrame() {
  const pending = [...frames.values()]; frames.clear();
  act(() => pending.forEach(callback => callback(performance.now())));
}
function Harness({ scope = 'vault/canvas', ids, paused = false }: { scope?: string; ids: ReadonlySet<string>; paused?: boolean }) {
  rendered = useCanvasPreviews(scope, ids, paused);
  return React.createElement('div', null, [...rendered].join(','));
}
function render(ids: ReadonlySet<string>, paused = false, scope = 'vault/canvas') {
  act(() => root.render(React.createElement(Harness, { ids, paused, scope })));
}

it('does not mount hundreds of Markdown renderers for a zoomed-out canvas', () => {
  const nodes = textNodes(600);
  expect(selectCanvasPreviews(nodes, new Set(), 0.1, { x: 0, y: 0 }, false).size).toBe(0);
  const selected = selectCanvasPreviews(nodes, new Set(['n20']), 0.1, { x: 0, y: 0 }, false);
  expect([...selected]).toEqual(['n20']);
});

it('keeps all readable text cards eligible and caps embedded-note renderers at high zoom', () => {
  const nodes: CanvasNode[] = [...textNodes(30), ...Array.from({ length: 30 }, (_, i) => ({
    id: `f${i}`, type: 'file' as const, file: `Note${i}.md`, x: i * 300, y: 0, width: 300, height: 200,
  }))];
  const ids = selectCanvasPreviews(nodes, new Set(['f29']), 2, { x: 0, y: 0 }, false);
  expect([...ids].filter(id => id.startsWith('n'))).toHaveLength(30);
  expect([...ids].filter(id => id.startsWith('f'))).toHaveLength(8);
  expect(ids.has('f29')).toBe(true);
});

it('admits two full previews per display frame and eventually renders every eligible card', () => {
  render(new Set(textNodes(9).map(node => node.id)));
  expect(rendered.size).toBe(0);
  for (const count of [2, 4, 6, 8, 9]) { nextFrame(); expect(rendered.size).toBe(count); }
  expect(frames.size).toBe(0);
});

it('cancels stale work when zooming out or closing the canvas', () => {
  render(new Set(textNodes(10).map(node => node.id)));
  nextFrame(); expect(rendered.size).toBe(2);
  render(new Set());
  expect(rendered.size).toBe(0);
  expect(frames.size).toBe(0);
  render(new Set(['new']));
  act(() => root.unmount());
  expect(frames.size).toBe(0);
  root = createRoot(host);
});

it('keeps existing cards while panning and defers new previews until interaction settles', () => {
  render(new Set(['a', 'b'])); nextFrame();
  render(new Set(['a', 'b', 'c', 'd']), true);
  expect([...rendered]).toEqual(['a', 'b']);
  expect(frames.size).toBe(0);
  render(new Set(['a', 'b', 'c', 'd'])); nextFrame();
  expect(rendered.size).toBe(4);
});

it('does not reuse admitted IDs from another vault or canvas', () => {
  const ids = new Set(['same-id']);
  render(ids); nextFrame(); expect(rendered.size).toBe(1);
  render(ids, false, 'other-vault/canvas');
  expect(rendered.size).toBe(0);
  nextFrame(); expect(rendered.size).toBe(1);
});

it('opens a 600-card overview without mounting Markdown and restores the local saved viewport', async () => {
  const nodes = textNodes(600).map((node, index) => ({ ...node, x: (index % 20) * 300, y: Math.floor(index / 20) * 200 }));
  (nodes[0] as { text: string }).text = '# Full original text\n' + 'Details beyond the overview summary. '.repeat(30);
  const doc = new Y.Doc();
  doc.transact(() => {
    const map = doc.getMap('nodes');
    nodes.forEach(node => map.set(node.id, new Y.Map(Object.entries(node))));
  });
  const awareness = new Awareness(doc);
  const undoManager = new Y.UndoManager(doc.getMap('nodes'));
  cleanupDocument = () => { awareness.destroy(); undoManager.destroy(); doc.destroy(); };
  mocks.open.mockResolvedValue({ doc, awareness, undoManager });
  mocks.read.mockResolvedValue(JSON.stringify({ nodes, edges: [], openonyxCanvasViewportV1: { x: 0, y: 0, zoom: 0.1 } }));
  await act(async () => root.render(React.createElement(CanvasView, {
    canvasFilePath: 'large.canvas', vaultPath: '/fixture', fileTree: [], theme: 'dark',
    isFullScreen: false, onClose: vi.fn(), onToggleFullScreen: vi.fn(),
  })));
  expect(host.querySelectorAll('.cv-node')).toHaveLength(600);
  expect(host.querySelector<HTMLElement>('.cv-transform')?.style.transform).toContain('scale(0.1)');
  expect(host.querySelectorAll('.cv-text-summary')).toHaveLength(600);
  nextFrame(); nextFrame();
  expect(mocks.preview).not.toHaveBeenCalled();
  expect(mocks.write).not.toHaveBeenCalled();
  act(() => host.querySelector('.cv-node[data-id="n0"]')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
  expect(host.querySelector<HTMLTextAreaElement>('.cv-text-edit')?.value).toBe((nodes[0] as { text: string }).text);
});

it('renders a CSS dot grid without SVG pattern elements and resolves image nodes without file:// polling', async () => {
  const intervalSpy = vi.spyOn(window, 'setInterval');
  const nodes: CanvasNode[] = [
    { id: 'img1', type: 'file', file: 'attachments/pic.png', x: 0, y: 0, width: 260, height: 80 },
    { id: 'md1', type: 'file', file: 'notes/card.md', x: 0, y: 100, width: 260, height: 180 },
  ];
  const doc = new Y.Doc();
  doc.transact(() => {
    const map = doc.getMap('nodes');
    nodes.forEach(node => map.set(node.id, new Y.Map(Object.entries(node))));
  });
  const awareness = new Awareness(doc);
  const undoManager = new Y.UndoManager(doc.getMap('nodes'));
  cleanupDocument = () => { awareness.destroy(); undoManager.destroy(); doc.destroy(); };
  mocks.open.mockResolvedValue({ doc, awareness, undoManager });
  mocks.read.mockImplementation(async (path: string) => (
    path === 'notes/card.md'
      ? '# Initial'
      : JSON.stringify({ nodes, edges: [], openonyxCanvasViewportV1: { x: 0, y: 0, zoom: 2 } })
  ));
  await act(async () => root.render(React.createElement(CanvasView, {
    canvasFilePath: 'media.canvas', vaultPath: '/fixture', fileTree: [], theme: 'dark',
    isFullScreen: false, onClose: vi.fn(), onToggleFullScreen: vi.fn(),
  })));
  nextFrame();
  nextFrame();
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  nextFrame();
  const dots = host.querySelector<HTMLElement>('.cv-dots');
  expect(dots?.tagName).toBe('DIV');
  expect(host.querySelector('#cvDot')).toBeNull();
  const img = host.querySelector<HTMLImageElement>('.cv-embedded-image img');
  expect(img).not.toBeNull();
  expect(img?.getAttribute('src')?.startsWith('file://')).toBe(false);
  expect(img?.getAttribute('src')).toContain('attachments/pic.png');
  expect(intervalSpy).not.toHaveBeenCalledWith(expect.any(Function), 1200);
  expect(mocks.preview).toHaveBeenLastCalledWith(expect.objectContaining({ content: '# Initial' }));

  const readCountBefore = mocks.read.mock.calls.length;
  await act(async () => {
    window.dispatchEvent(new CustomEvent('openonyx:note-content-changed', {
      detail: { path: 'notes/card.md', content: '# Updated via event' },
    }));
  });
  expect(mocks.read).toHaveBeenCalledTimes(readCountBefore);
  expect(mocks.preview).toHaveBeenLastCalledWith(expect.objectContaining({ content: '# Updated via event' }));
});

it('renders large multi-thousand-node canvases in 2D LOD without DOM or Yjs drag thrashing', async () => {
  const ctxOps = { fillRect: vi.fn(), stroke: vi.fn(), fillText: vi.fn(), bezierCurveTo: vi.fn() };
  const fakeCtx: Record<string, unknown> = {
    setTransform: vi.fn(), clearRect: vi.fn(), translate: vi.fn(), scale: vi.fn(), rotate: vi.fn(),
    beginPath: vi.fn(), closePath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(),
    rect: vi.fn(), arcTo: vi.fn(), quadraticCurveTo: vi.fn(), fill: vi.fn(),
    clip: vi.fn(), save: vi.fn(), restore: vi.fn(), setLineDash: vi.fn(),
    bezierCurveTo: ctxOps.bezierCurveTo, fillRect: ctxOps.fillRect, stroke: ctxOps.stroke,
    fillText: ctxOps.fillText,
    fillStyle: '', strokeStyle: '', lineWidth: 1, lineCap: 'round', lineJoin: 'round',
    globalAlpha: 1, font: '', textAlign: 'left', textBaseline: 'top',
  };
  const origGetContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = vi.fn(() => fakeCtx) as unknown as typeof HTMLCanvasElement.prototype.getContext;
  try {
    const groups: CanvasNode[] = Array.from({ length: 100 }, (_, i) => ({
      id: `g${i}`, type: 'group', label: `Group ${i}`,
      x: (i % 10) * 1400, y: Math.floor(i / 10) * 1000, width: 1200, height: 850, color: '#ff4d4d',
    }));
    const cards: CanvasNode[] = Array.from({ length: 1900 }, (_, i) => ({
      id: `c${i}`, type: 'file', file: `Topic/Note_${i}.md`,
      x: (i % 40) * 320, y: Math.floor(i / 40) * 200, width: 280, height: 140, color: '#3b82f6',
    }));
    const nodes = [...groups, ...cards];
    const edges = Array.from({ length: 1500 }, (_, i) => ({
      id: `e${i}`, fromNode: `c${i}`, toNode: `c${i + 1}`, toEnd: 'arrow' as const,
    }));

    const doc = new Y.Doc();
    doc.transact(() => {
      const nMap = doc.getMap('nodes');
      nodes.forEach(node => nMap.set(node.id, new Y.Map(Object.entries(node))));
      const eMap = doc.getMap('edges');
      edges.forEach(edge => eMap.set(edge.id, new Y.Map(Object.entries(edge))));
    });
    const awareness = new Awareness(doc);
    const undoManager = new Y.UndoManager(doc.getMap('nodes'));
    const transactSpy = vi.spyOn(doc, 'transact');
    cleanupDocument = () => { awareness.destroy(); undoManager.destroy(); doc.destroy(); };

    mocks.open.mockResolvedValue({ doc, awareness, undoManager });
    mocks.read.mockResolvedValue(JSON.stringify({ nodes, edges, openonyxCanvasViewportV1: { x: 0, y: 0, zoom: 0.1 } }));
    const onOpenFile = vi.fn();

    await act(async () => root.render(React.createElement(CanvasView, {
      canvasFilePath: 'Engineers/Knowledge_Graph.canvas', vaultPath: '/fixture', fileTree: [], theme: 'dark',
      isFullScreen: false, onClose: vi.fn(), onToggleFullScreen: vi.fn(), onOpenFile,
    })));
    nextFrame();

    expect(host.querySelectorAll('.cv-node')).toHaveLength(0);
    expect(host.querySelectorAll('.cv-edge')).toHaveLength(0);
    expect(host.querySelectorAll('.cv-minimap-node')).toHaveLength(0);
    expect(ctxOps.stroke).toHaveBeenCalled();
    expect(ctxOps.bezierCurveTo).toHaveBeenCalled();
    expect(ctxOps.fillRect).toHaveBeenCalled();

    const area = host.querySelector<HTMLElement>('.cv-area')!;
    transactSpy.mockClear();

    // Clicking card c0 at (10, 10) at zoom 0.1 -> selects ONLY c0 into DOM and defers Yjs commits until mouseup.
    await act(async () => {
      area.dispatchEvent(new MouseEvent('mousedown', { button: 0, clientX: 10, clientY: 10, bubbles: true }));
    });
    await act(async () => {
      window.dispatchEvent(new MouseEvent('mousemove', { clientX: 11, clientY: 11, bubbles: true }));
      window.dispatchEvent(new MouseEvent('mousemove', { clientX: 12, clientY: 12, bubbles: true }));
    });
    expect(host.querySelectorAll('.cv-node')).toHaveLength(1);
    expect(transactSpy).not.toHaveBeenCalled();

    await act(async () => {
      window.dispatchEvent(new MouseEvent('mouseup', { clientX: 12, clientY: 12, bubbles: true }));
    });
    expect(transactSpy).toHaveBeenCalledTimes(1);

    // Dblclick the mounted selected node c0 AND another overview-rendered node c41 via canvas hit-testing.
    await act(async () => {
      host.querySelector('.cv-node[data-id="c0"]')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });
    expect(onOpenFile).toHaveBeenCalledWith('Topic/Note_0.md');
    await act(async () => {
      area.dispatchEvent(new MouseEvent('dblclick', { clientX: 35, clientY: 25, bubbles: true }));
    });
    expect(onOpenFile).toHaveBeenCalledWith('Topic/Note_41.md');
  } finally {
    HTMLCanvasElement.prototype.getContext = origGetContext;
  }
});

it('drops cards into the shared document and undoes the drop without cloning existing cards', async () => {
  const doc = new Y.Doc();
  const nodes = doc.getMap('nodes');
  const first = new Y.Map(Object.entries(textNodes(1)[0]));
  nodes.set('n0', first);
  const awareness = new Awareness(doc);
  const undoManager = new Y.UndoManager(nodes);
  cleanupDocument = () => { awareness.destroy(); undoManager.destroy(); doc.destroy(); };
  mocks.open.mockResolvedValue({ doc, awareness, undoManager });
  mocks.read.mockResolvedValue('{}');
  await act(async () => root.render(React.createElement(CanvasView, {
    canvasFilePath: 'drop.canvas', vaultPath: '/fixture', fileTree: [], theme: 'dark',
    isFullScreen: false, onClose: vi.fn(), onToggleFullScreen: vi.fn(),
  })));
  expect(host.querySelectorAll('[aria-label="Insert into canvas"] button')).toHaveLength(4);
  expect(host.querySelectorAll('[aria-label="Toggle minimap"]')).toHaveLength(1);
  expect(host.querySelector('.cv-save-pill strong')?.textContent).toBe('drop');
  expect(host.querySelector('[role="group"][aria-label="Canvas history"] button[aria-label="Undo"]')).toBeTruthy();
  expect(host.querySelector('[role="group"][aria-label="Canvas zoom"] button[aria-label="Zoom to fit"]')).toBeTruthy();
  expect(host.querySelector('[aria-label="Toggle minimap"]')?.hasAttribute('aria-pressed')).toBe(true);
  const serialize = vi.spyOn(first, 'toJSON');
  const drop = new MouseEvent('drop', { bubbles: true });
  Object.defineProperty(drop, 'dataTransfer', { value: { getData: () => 'second.md' } });
  act(() => { host.querySelector('.cv-area')!.dispatchEvent(drop); });
  expect(nodes.size).toBe(2);
  act(() => host.querySelector<HTMLButtonElement>('button[title="Undo"]')!.click());
  expect(nodes.size).toBe(1);
  act(() => host.querySelector<HTMLButtonElement>('button[title="Redo"]')!.click());
  expect(nodes.size).toBe(2);
  expect(serialize).not.toHaveBeenCalled();
  act(() => first.set('text', 'updated'));
  expect(serialize).toHaveBeenCalledTimes(1);
});
