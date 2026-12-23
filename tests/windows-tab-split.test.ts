// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import React, { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { TitleBar } from '../src/components/layout/TitleBar';
import { SplitPaneContainer, createLeaf } from '../src/components/layout/SplitPaneContainer';
import { DragCtx, type DragContextData } from '../src/context/DragContext';

vi.mock('../src/utils/api', () => ({ getAPI: () => ({}) }));
vi.mock('../src/components/layout/TabPreviewCard', () => ({
  TabPreviewCard: ({ visible }: { visible: boolean }) => visible ? 'Note preview' : null,
}));
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it('uses a single custom Windows frame, HTML drops and the OpenOnyx executable icon', () => {
  const read = (name: string) => JSON.parse(readFileSync('src-tauri/' + name, 'utf8'));
  const config = read('tauri.windows.conf.json');
  expect(config.app.windows).toEqual([{
    ...read('tauri.conf.json').app.windows[0],
    decorations: false,
    dragDropEnabled: false,
  }]);
  expect(read('capabilities/default.json').permissions).toContain('core:window:allow-start-dragging');
  const icon = config.bundle.icon.find((file: string) => file.endsWith('.ico'));
  expect(readFileSync('src-tauri/' + icon)).toEqual(readFileSync('build/icon.ico'));
});

it.each(['left', 'right', 'top', 'bottom'])('splits a note at the %s edge without dragging the window', zone => {
  const tabs = [
    { id: 'one', path: 'One.md', name: 'One', isModified: false },
    { id: 'two', path: 'Two.md', name: 'Two', isModified: false },
  ];
  const leaf = createLeaf(tabs, 'one');
  const onPaneTreeChange = vi.fn();
  function Fixture() {
    const [dragCtx, setDragCtx] = useState<DragContextData | null>(null);
    return React.createElement(DragCtx.Provider, { value: { dragCtx, setDragCtx } },
      React.createElement(TitleBar, { theme: 'dark', tabs, activeTabId: 'one', onTabSelect: vi.fn(), onTabClose: vi.fn() }),
      React.createElement(SplitPaneContainer, {
        paneTree: leaf, onPaneTreeChange, renderContent: () => null, focusedLeafId: leaf.id,
        onNewTab: vi.fn(), onTabClose: vi.fn(), onTabSelect: vi.fn(), onFocusLeaf: vi.fn(),
      }));
  }
  vi.stubGlobal('__TAURI_INTERNALS__', {});
  const platform = vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32');
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    act(() => root.render(React.createElement(Fixture)));
    expect(container.querySelector('[role="tablist"]')).toHaveProperty('dataset.tauriDragRegion', 'true');
    expect(container.querySelector('[data-tauri-drag-region][role="tab"], button[data-tauri-drag-region]')).toBeNull();
    const tab = container.querySelector<HTMLElement>('[data-tab-id="two"]')!;
    expect(tab.draggable).toBe(true);
    const dataTransfer = { setData: vi.fn(), dropEffect: '' };
    function drag(element: Element, type: string) {
      const event = Object.assign(new Event(type, { bubbles: true, cancelable: true }), { dataTransfer });
      act(() => { element.dispatchEvent(event); });
      return event.defaultPrevented;
    }
    vi.useFakeTimers();
    act(() => { tab.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); });
    drag(tab, 'dragstart');
    act(() => vi.advanceTimersByTime(250));
    expect(container.textContent).not.toContain('Note preview');
    expect(dataTransfer.setData).toHaveBeenCalledWith('application/x-openonyx-tab', 'Two.md');
    const edge = container.querySelector('[data-drop-zone="' + zone + '"]')!;
    expect(drag(edge, 'dragover')).toBe(true);
    expect(dataTransfer.dropEffect).toBe('move');
    expect(drag(edge, 'drop')).toBe(true);
    expect(onPaneTreeChange).toHaveBeenCalledOnce();
    const split = onPaneTreeChange.mock.calls[0][0];
    expect(split.direction).toBe(['left', 'right'].includes(zone) ? 'horizontal' : 'vertical');
    expect(split.children.map((child: typeof leaf) => child.tabs)).toEqual(
      ['left', 'top'].includes(zone) ? [[tabs[1]], [tabs[0]]] : [[tabs[0]], [tabs[1]]]);
    expect(container.querySelector('[data-drop-zone]')).toBeNull();
  } finally {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
    platform.mockRestore();
    vi.unstubAllGlobals();
  }
});
