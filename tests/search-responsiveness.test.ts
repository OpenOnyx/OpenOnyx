// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const search = vi.hoisted(() => vi.fn());
vi.mock('../src/utils/api', () => ({ getAPI: () => ({ search }) }));
import { SearchModal } from '../src/components/modals/SearchModal';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => { vi.useFakeTimers(); search.mockReset(); host = document.createElement('div'); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.useRealTimers(); });
const result = (name: string) => [{ path: `${name}.md`, name, matches: [{ key: 'content', indices: [[0, 1]], value: `${name} result` }], score: 0 }];
function input(value: string) {
  const element = host.querySelector('input')!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(element, value);
  element.dispatchEvent(new Event('input', { bubbles: true }));
}
const advance = () => act(async () => { await vi.advanceTimersByTimeAsync(201); });
const props = { onClose: vi.fn(), onSelect: vi.fn(), initialMode: 'search' as const };

it('keeps the latest query visible when older searches resolve afterwards', async () => {
  let old!: (value: any) => void;
  search.mockImplementationOnce(() => new Promise(resolve => { old = resolve; })).mockResolvedValueOnce(result('new'));
  await act(async () => root.render(React.createElement(SearchModal, { ...props, initialQuery: 'old' })));
  await advance();
  act(() => input('new'));
  expect(host.querySelector('[role="status"]')?.textContent).toBe('Searching…');
  await advance();
  expect(host.textContent).toContain('new result');
  await act(async () => old(result('old')));
  expect(host.textContent).toContain('new result');
  expect(host.textContent).not.toContain('old result');
});

it('cancels queued requests and ignores an in-flight result after clearing input', async () => {
  let finish!: (value: any) => void;
  search.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  await act(async () => root.render(React.createElement(SearchModal, { ...props, initialQuery: 'pending' })));
  await advance();
  act(() => host.querySelector<HTMLButtonElement>('[aria-label="Clear search"]')!.click());
  await act(async () => finish(result('pending')));
  expect(host.textContent).not.toContain('pending result');
  act(() => input('cancelled'));
  await act(async () => root.unmount());
  root = createRoot(host);
  await advance();
  expect(search).toHaveBeenCalledTimes(1);
});

it('handles failures locally and lets the same query retry', async () => {
  search.mockRejectedValueOnce(new Error('read failed')).mockResolvedValueOnce(result('recovered'));
  await act(async () => root.render(React.createElement(SearchModal, { ...props, initialQuery: 'query' })));
  await advance();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('Search could not finish.');
  act(() => [...host.querySelectorAll('button')].find(button => button.textContent === 'Try again')!.click());
  await advance();
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(host.textContent).toContain('recovered result');
});

it('never opens an invisible filename fallback while a full-text search is pending', async () => {
  const select = vi.fn();
  search.mockImplementation(() => new Promise(() => {}));
  await act(async () => root.render(React.createElement(SearchModal, { ...props, onSelect: select, initialQuery: 'match', fileTree: [
    { path: 'match.md', name: 'match.md', extension: '.md', isDirectory: false },
  ] as any })));
  act(() => {
    host.querySelector('input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    host.querySelector('input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  expect(select).not.toHaveBeenCalled();
});

it('highlights and opens the same search result when navigating by keyboard', async () => {
  const select = vi.fn();
  search.mockResolvedValue([...result('first'), ...result('second')]);
  await act(async () => root.render(React.createElement(SearchModal, { ...props, onSelect: select, initialQuery: 'query' })));
  await advance();
  act(() => host.querySelector('input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })));
  expect(host.querySelector('[data-search-selected="true"]')?.textContent).toContain('second');
  act(() => host.querySelector('input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  expect(select).toHaveBeenCalledWith('second.md');
});

const logbooks = ['Fieldwork', 'Studio'].map(folder => ({
  path: folder + '/Logbook.md', absolutePath: '/Tides/' + folder + '/Logbook.md', name: 'Logbook.md',
  extension: '.md', isDirectory: false, modifiedAt: 0, size: 0,
}));
function press(key: string, extra: KeyboardEventInit = {}) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...extra });
  act(() => { host.querySelector('input')!.dispatchEvent(event); });
  return event;
}

it('distinguishes duplicate names with visible folders and opens the indicated path without a content search', async () => {
  const onSelect = vi.fn();
  await act(async () => root.render(React.createElement(SearchModal, {
    ...props, initialMode: 'switcher', onSelect, initialQuery: 'log', fileTree: logbooks,
  })));
  await advance();
  const options = host.querySelectorAll('[role="option"]');
  expect([...options].map(row => row.textContent)).toEqual(['LogbookFieldwork', 'LogbookStudio']);
  expect(options[0].querySelector('mark')?.textContent).toBe('Log');
  press('ArrowDown');
  expect(host.querySelector('input')?.getAttribute('aria-activedescendant')).toBe(options[1].id);
  press('Enter', { isComposing: true });
  expect(onSelect).not.toHaveBeenCalled();
  press('Enter');
  expect(onSelect).toHaveBeenCalledWith('Studio/Logbook.md');
  expect(search).not.toHaveBeenCalled();
});

it('changes mode without losing the query and collapses safe previews without another request', async () => {
  search.mockResolvedValue(result('<img src=x> [a+b]'));
  await act(async () => root.render(React.createElement(SearchModal, {
    ...props, initialMode: 'switcher', initialQuery: '[a+b]',
  })));
  act(() => [...host.querySelectorAll('button')].find(button => button.textContent === 'Content')!.click());
  await advance();
  expect(search).toHaveBeenCalledWith('[a+b]');
  expect(host.querySelector('img')).toBeNull();
  expect(host.querySelector('.ns-preview mark')?.textContent).toBe('[a+b]');
  const toggle = host.querySelector<HTMLButtonElement>('button[aria-expanded]')!;
  act(() => toggle.click());
  expect(host.querySelector('.ns-preview')).toBeNull();
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  act(() => toggle.click());
  await advance();
  expect(search).toHaveBeenCalledTimes(1);
  expect(host.querySelector('.ns-preview')).toBeTruthy();
  press('Tab');
  expect(host.querySelector('input')?.value).toBe('[a+b]');
  expect(host.querySelector('input')?.placeholder).toBe('Quick switch...');
  expect(press('Tab', { shiftKey: true }).defaultPrevented).toBe(false);
});

it('keeps disabled Quick Switcher inaccessible from the panel button and Tab', async () => {
  await act(async () => root.render(React.createElement(SearchModal, {
    ...props, initialMode: 'switcher', quickSwitcherEnabled: false,
  })));
  expect(host.querySelector('button:disabled')?.textContent).toBe('Notes');
  expect(press('Tab').defaultPrevented).toBe(false);
  expect(host.querySelector('input')?.placeholder).toBe('Search vault...');
});
