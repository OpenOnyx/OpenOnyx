// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Ribbon } from '../src/components/layout/Ribbon';
import { readStudioPreference } from '../src/utils/studioTools';
import { installGlobalTooltips } from '../src/lib/tooltips';
import { noteDockMargins } from '../src/utils/noteDockMargins';

let root: Root;
let container: HTMLDivElement;
let cleanupTooltips: (() => void) | undefined;
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const defaults = { onGraph: vi.fn(), onSettings: vi.fn(), onToggleExplorer: vi.fn(), onSearch: vi.fn(), onCanvas: vi.fn(), onThoughtModel: vi.fn() };
const button = (name: string) => [...document.body.querySelectorAll<HTMLButtonElement>('button')].find(el => el.getAttribute('aria-label') === name || el.textContent === name)!;
beforeEach(() => { localStorage.clear(); container = document.createElement('div'); document.body.append(container); root = createRoot(container); });
afterEach(() => { cleanupTooltips?.(); cleanupTooltips = undefined; act(() => root.unmount()); container.remove(); vi.clearAllMocks(); vi.useRealTimers(); });

it('keeps accessible icon-only defaults when a plugin registers and runs its real callback', () => {
  const callback = vi.fn();
  act(() => root.render(React.createElement(Ribbon, { ...defaults, pluginRibbonActions: [{ pluginId: 'calendar', title: 'Calendar', icon: 'calendar', callback }] })));
  for (const label of ['Library', 'Search', 'Graph', 'Canvas', 'Ask Onyx', 'More tools']) {
    const item = button(label);
    expect(item.textContent).toBe('');
    expect(item.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(item.getAttribute('data-tooltip')).toBe(label);
    expect(item.getAttribute('data-tooltip-position')).toBe('top');
  }
  act(() => button('More tools').click());
  const calendar = [...document.body.querySelectorAll<HTMLButtonElement>('.studio-tool-action')].find(el => el.textContent === 'Calendar')!;
  act(() => calendar.click());
  expect(callback).toHaveBeenCalledTimes(1);
});

it('shows a tooltip above each icon on hover and keyboard focus, including More', () => {
  vi.useFakeTimers();
  act(() => root.render(React.createElement(Ribbon, defaults)));
  cleanupTooltips = installGlobalTooltips();
  for (const label of ['Library', 'Search', 'Graph', 'Canvas', 'Ask Onyx', 'More tools']) {
    const item = button(label);
    item.getBoundingClientRect = () => ({ left: 200, right: 248, top: 650, bottom: 698, width: 48, height: 48 } as DOMRect);
    act(() => item.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })));
    act(() => vi.advanceTimersByTime(400));
    const tooltip = document.querySelector<HTMLElement>('#openonyx-tooltip')!;
    expect(tooltip.textContent).toBe(label);
    expect(tooltip.classList.contains('is-visible')).toBe(true);
    expect(tooltip.dataset.placement).toBe('top');
    act(() => item.dispatchEvent(new MouseEvent('pointerout', { bubbles: true })));
    expect(tooltip.classList.contains('is-visible')).toBe(false);
    act(() => item.focus());
    act(() => vi.advanceTimersByTime(400));
    expect(tooltip.textContent).toBe(label);
    expect(tooltip.classList.contains('is-visible')).toBe(true);
    act(() => item.blur());
    expect(tooltip.classList.contains('is-visible')).toBe(false);
  }
});

it('keeps the original actions behind the new icons', () => {
  act(() => root.render(React.createElement(Ribbon, defaults)));
  for (const [label, callback] of [
    ['Library', defaults.onToggleExplorer], ['Search', defaults.onSearch],
    ['Graph', defaults.onGraph], ['Canvas', defaults.onCanvas], ['Ask Onyx', defaults.onThoughtModel],
  ] as const) {
    act(() => button(label).click());
    expect(callback).toHaveBeenCalledTimes(1);
  }
});

it('moves overflowing pins into More on a narrow screen without changing preferences', () => {
  const previousWidth = window.innerWidth;
  Object.defineProperty(window, 'innerWidth', { value: 220, configurable: true });
  try {
    act(() => root.render(React.createElement(Ribbon, defaults)));
    const toolbar = document.querySelector('[aria-label="Dock"]')!;
    expect([...toolbar.querySelectorAll('button')].map(item => item.getAttribute('aria-label'))).toEqual(['Library', 'Search', 'More tools']);
    act(() => button('More tools').click());
    expect([...document.querySelectorAll('.studio-tool-action')].map(item => item.textContent)).toContain('Graph');
    expect(readStudioPreference('dock', [])).toEqual(['library', 'search', 'graph', 'canvas', 'ai']);
  } finally {
    Object.defineProperty(window, 'innerWidth', { value: previousWidth, configurable: true });
  }
});

it('pins, reorders and unpins without losing persisted order', () => {
  act(() => root.render(React.createElement(Ribbon, { ...defaults, extraTools: [{ id: 'outline', label: 'Outline', icon: 'list', run: vi.fn() }] })));
  act(() => button('More tools').click());
  act(() => button('Pin Outline').click());
  act(() => button('Customize dock…').click());
  act(() => button('Move Outline left').click());
  expect(readStudioPreference('dock', [])).toEqual(['library', 'search', 'graph', 'canvas', 'outline', 'ai']);
  act(() => button('Unpin Outline').click());
  expect(readStudioPreference('dock', [])).toEqual(['library', 'search', 'graph', 'canvas', 'ai']);
});

it('shows newly registered tools and restores focus on Escape', () => {
  act(() => root.render(React.createElement(Ribbon, defaults)));
  act(() => button('More tools').click());
  act(() => root.render(React.createElement(Ribbon, { ...defaults, extraTools: [{ id: 'new-plugin', label: 'New plugin tool', icon: 'file', category: 'Plugins', run: vi.fn() }] })));
  expect(document.body.textContent).toContain('New plugin tool');
  act(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  expect(document.activeElement).toBe(button('More tools'));
});

it('recovers from a corrupt stored preference', () => {
  localStorage.setItem('openonyx.studio.dock', '{broken');
  act(() => root.render(React.createElement(Ribbon, defaults)));
  expect(button('Library')).toBeDefined();
});


it('keeps the viewport dock outside the workspace stacking context beneath the footer', () => {
  container.className = 'workspace';
  container.style.position = 'relative';
  container.style.zIndex = '1';
  container.style.overflow = 'hidden';
  const footer = document.createElement('div');
  footer.className = 'onyx-statusbar';
  footer.style.position = 'relative';
  footer.style.zIndex = '180';
  document.body.append(footer);
  try {
    act(() => root.render(React.createElement(Ribbon, defaults)));
    const dock = document.querySelector<HTMLElement>('[aria-label="Workspace tools"]')!;
    expect(dock.parentElement).toBe(document.body);
    expect(container.contains(dock)).toBe(false);
    expect(document.body.contains(button('Library'))).toBe(true);
    act(() => button('More tools').click());
    expect(dock.contains(document.querySelector('[aria-label="Tools"]'))).toBe(true);
  } finally {
    footer.remove();
  }
});

it('shows unpinned and width-hidden tools in More while keeping customization separate', () => {
  act(() => root.render(React.createElement(Ribbon, { ...defaults, extraTools: [{ id: 'outline', label: 'Outline', icon: 'list', run: vi.fn() }] })));
  act(() => button('More tools').click());
  const listed = [...document.body.querySelectorAll('.studio-tool-action')].map(el => el.textContent);
  expect(listed).toContain('Outline');
  expect(listed).not.toContain('Library');
  expect(document.body.querySelector('[aria-label="Reset dock to defaults"]')).toBeNull();
  act(() => button('Customize dock…').click());
  expect(button('Move Search left')).toBeDefined();
  expect(button('Reset dock to defaults')).toBeDefined();
});

it('centers in the available column and restores overflow without changing pins', () => {
  const workspace = document.createElement('div');
  const app = document.createElement('div');
  app.className = 'studio-app';
  app.append(workspace);
  const original = window.innerWidth;
  let measure!: () => void;
  const disconnect = vi.fn();
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { measure = callback; }
    observe() {}
    disconnect = disconnect;
  });
  const setColumn = (viewport: number, left: number, right: number) => {
    Object.defineProperty(window, 'innerWidth', { value: viewport, configurable: true });
    Object.defineProperties(workspace, {
      offsetLeft: { value: left, configurable: true },
      offsetWidth: { value: right - left, configurable: true },
    });
    act(() => measure());
  };
  try {
    act(() => root.render(React.createElement(Ribbon, {
      ...defaults, workspaceRef: { current: workspace },
    })));
    const dock = document.querySelector<HTMLElement>('.studio-dock')!;
    const buttons = () => [...dock.querySelectorAll('.studio-dock-button')].map(item => item.getAttribute('aria-label'));
    // A zero-width host before layout must not lose tools.
    expect(buttons()).toHaveLength(6);
    setColumn(800, 233, 576);
    expect(dock.style.left).toBe('404.5px');
    const depth = () => ['--dock-center', '--dock-width'].map(key => workspace.style.getPropertyValue(key));
    expect(depth()).toEqual(['171.5px', '302px']);
    expect(buttons()).toHaveLength(6);
    setColumn(800, 280, 500);
    expect(buttons()).toEqual(['Library', 'Search', 'More tools']);
    expect(depth()).toEqual(['110px', '158px']);
    setColumn(1440, 302, 1140);
    expect(dock.style.left).toBe('720px');
    expect(buttons()).toHaveLength(6);
    setColumn(1440, 302, 800);
    expect(parseFloat(dock.style.left) + 151).toBeLessThan(800);
    setColumn(1440, 828, 1440);
    const half = buttons().length * 24 + 7;
    expect(parseFloat(dock.style.left) - half).toBeGreaterThan(828);
    expect(parseFloat(dock.style.left) + half).toBeLessThan(1440 * 0.73 - 22);
    setColumn(1100, 780, 1100);
    expect(dock.style.bottom).toBe('50px');
    // CSS zoom changes the workspace width without changing the media query.
    Object.defineProperty(app, 'clientWidth', { value: 1744, configurable: true });
    setColumn(1918, 302, 1744);
    expect(dock.style.left).toBe('872px');
    expect(depth()).toEqual(['570px', '302px']);
    Object.defineProperty(app, 'clientWidth', { value: 727, configurable: true });
    setColumn(800, 269, 727);
    expect(dock.style.left).toBe('498px');
    expect(readStudioPreference('dock', [])).toEqual(['library', 'search', 'graph', 'canvas', 'ai']);
    act(() => root.render(null));
    expect(disconnect).toHaveBeenCalled();
    expect(depth()).toEqual(['', '']);
  } finally {
    Object.defineProperty(window, 'innerWidth', { value: original, configurable: true });
    vi.unstubAllGlobals();
  }
});

it('tracks caret clearance through zoom, compact layout, dock removal and source mode', () => {
  const parent = document.createElement('div');
  const dom = document.createElement('div');
  const scrollDOM = document.createElement('div');
  parent.dataset.studioNote = 'edit';
  parent.append(dom);
  dom.append(scrollDOM);
  container.append(parent);
  const view = { dom, scrollDOM, scaleY: 1 };
  expect(noteDockMargins(view)).toBeNull();
  scrollDOM.style.setProperty('--note-dock-clearance', '92px');
  scrollDOM.style.scrollPaddingBottom = '92px';
  expect(noteDockMargins(view)).toEqual({ bottom: 92 });
  view.scaleY = 1.25;
  scrollDOM.style.setProperty('--note-dock-clearance', '120px');
  scrollDOM.style.scrollPaddingBottom = '120px';
  expect(noteDockMargins(view)).toEqual({ bottom: 150 });
  delete parent.dataset.studioNote;
  expect(noteDockMargins(view)).toBeNull();
  parent.dataset.studioNote = 'edit';
  scrollDOM.style.removeProperty('--note-dock-clearance');
  expect(noteDockMargins(view)).toBeNull();
});
