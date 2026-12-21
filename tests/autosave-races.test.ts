// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const write = vi.hoisted(() => vi.fn(async (_path: string, _content: string) => {}));
vi.mock('../src/utils/api', () => ({ getAPI: () => ({
  readFile: async () => '# Initial', fileExists: async () => true, writeFile: write,
}) }));
vi.mock('../src/lib/syncEngine', () => ({ syncEngine: { triggerPush: vi.fn() }, normalizeSyncPath: (path: string) => path }));
vi.mock('../src/utils/collabDocument', () => ({ sha256Hex: () => new Promise(() => {}), normalizeVersion: (value?: number) => value ?? 0 }));
vi.mock('../src/components/editor/Editor', () => ({ Editor: ({ content, onContentChange }: any) =>
  React.createElement('textarea', { value: content, onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => onContentChange(event.target.value, true) }) }));
import { LeafPaneEditor } from '../src/components/layout/LeafPaneEditor';
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const toast = vi.fn();
beforeEach(() => { vi.useFakeTimers(); write.mockReset().mockResolvedValue(undefined); toast.mockClear();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  host = document.createElement('div'); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.useRealTimers(); });
function props(path = 'one.md') {
  const tab = { id: path, path, name: path, isModified: true };
  return { leaf: { type: 'leaf', id: 'leaf', tabs: [tab], activeTabId: tab.id }, activeTab: tab,
    cachedContent: '# Initial', theme: 'dark', settings: {}, allNoteNames: [], editorSuggestions: [], editorNextStepSuggestions: [],
    inlineAnnotation: null, showInlineInsight: false, isFocused: true, onTabSelect: vi.fn(), onTabClose: vi.fn(),
    onLinkClick: vi.fn(), onImagePaste: vi.fn(), getNoteContent: vi.fn(), onAdjustFontSize: vi.fn(),
    onAcceptSuggestion: vi.fn(), onRejectSuggestion: vi.fn(), onOpenNote: vi.fn(), onToggleInsight: vi.fn(),
    onContentChangeGlobal: vi.fn(), onShowToast: toast } as unknown as React.ComponentProps<typeof LeafPaneEditor>;
}
function type(value: string) {
  const input = host.querySelector('textarea')!;
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}
async function saveDelay() { await act(async () => { vi.advanceTimersByTime(2001); await Promise.resolve(); }); }

it('publishes the save buffer before the visual debounce so immediate Ctrl+S sees the edit', async () => {
  const options = props();
  await act(async () => root.render(React.createElement(LeafPaneEditor, options)));
  const changed = vi.mocked(options.onContentChangeGlobal);
  changed.mockClear();
  act(() => type('save this immediately'));
  expect(changed).toHaveBeenCalledExactlyOnceWith('one.md', 'save this immediately');
  await act(async () => { vi.advanceTimersByTime(251); });
  expect(changed).toHaveBeenCalledTimes(1);
});

it('does not clear a newer pending edit when an earlier autosave finishes', async () => {
  let finish!: () => void;
  write.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
  await act(async () => root.render(React.createElement(LeafPaneEditor, props())));
  act(() => type('first edit')); await saveDelay();
  expect(write).toHaveBeenCalledWith('one.md', 'first edit');
  act(() => type('latest edit'));
  await act(async () => finish());
  await saveDelay();
  expect(write).toHaveBeenCalledWith('one.md', 'latest edit');
});

it('retains a failed autosave for the next flush and reports the failure', async () => {
  write.mockRejectedValueOnce(new Error('disk full'));
  await act(async () => root.render(React.createElement(LeafPaneEditor, props())));
  act(() => type('recover this edit')); await saveDelay();
  expect(toast).toHaveBeenCalledWith(expect.stringContaining('Could not save'), 'error');
  await act(async () => root.render(React.createElement(LeafPaneEditor, props('two.md'))));
  expect(write.mock.calls.filter(([path, text]) => path === 'one.md' && text === 'recover this edit')).toHaveLength(2);
});
