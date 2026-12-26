// @vitest-environment jsdom
import { EditorState, type TransactionSpec } from '@codemirror/state';
import { sourceDocument, sourceString } from '../src/utils/sourceFormat';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';

const readFile = vi.hoisted(() => vi.fn(() => new Promise<string>(() => {})));
const fileExists = vi.hoisted(() => vi.fn(() => new Promise<boolean>(() => {})));
vi.mock('../src/utils/api', () => ({ getAPI: () => ({ readFile, fileExists, writeFile: vi.fn().mockResolvedValue(undefined) }) }));
const mockView = vi.hoisted(() => ({ current: null as null | { state: EditorState; dispatch: (change: TransactionSpec) => void } }));
vi.mock('../src/components/editor/Editor', () => ({
  Editor: ({ content, viewMode, activeTabId, onContentChange, onEditorViewReady }: {
    content: string; viewMode: string; activeTabId: string; onContentChange: (content: string, userEdit: boolean) => void;
    onEditorViewReady: (view: any, path?: string) => void;
  }) => {
    React.useEffect(() => {
      if (!mockView.current) onEditorViewReady(null);
    }, [onEditorViewReady]);
    return React.createElement(React.Fragment, null,
      React.createElement('div', { 'data-testid': 'note-content', 'data-mode': viewMode }, content),
      React.createElement('button', { onClick: () => {
        const { doc, extension } = sourceDocument('# Fresh edit');
        const view = {
          state: EditorState.create({ doc, extensions: [extension] }),
          dispatch: vi.fn((spec: TransactionSpec) => { view.state = view.state.update(spec).state; }),
        };
        mockView.current = view;
        onEditorViewReady(mockView.current as any, `${activeTabId}.md`);
        onContentChange('# Fresh edit', true);
      } }, 'Type'),
      React.createElement('button', { onClick: () => onContentChange('# Preview change', false) }, 'Change preview'),
    );
  },
}));
vi.mock('../src/components/editor/EditorHeader', () => ({ EditorHeader: ({ onViewModeChange }: { onViewModeChange: (mode: string) => void }) => React.createElement(React.Fragment, null,
  React.createElement('button', { onClick: () => onViewModeChange('preview') }, 'Read'),
  React.createElement('button', { onClick: () => onViewModeChange('editor') }, 'Edit'),
) }));
vi.mock('../src/lib/syncEngine', () => ({
  syncEngine: { triggerPush: vi.fn() },
  normalizeSyncPath: (path: string) => path,
}));
vi.mock('../src/utils/collabDocument', () => ({
  sha256Hex: () => new Promise<string>(() => {}),
  normalizeVersion: (version: number | undefined) => version ?? 0,
}));

import { LeafPaneEditor } from '../src/components/layout/LeafPaneEditor';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  readFile.mockClear();
  fileExists.mockClear();
  document.body.replaceChildren();
  mockView.current = null;
});

it('shows a warm note immediately without fading it out on a tab switch', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const makeProps = (id: string, content: string) => ({
    leaf: { type: 'leaf' as const, id: 'leaf', tabs: [], activeTabId: id },
    activeTab: { id, path: `${id}.md`, name: id, isModified: false },
    cachedContent: content,
    theme: 'dark', settings: {}, allNoteNames: [], editorSuggestions: [], editorNextStepSuggestions: [],
    inlineAnnotation: null, showInlineInsight: false, isFocused: true,
    onTabSelect: vi.fn(), onTabClose: vi.fn(), onLinkClick: vi.fn(), onImagePaste: vi.fn(),
    getNoteContent: vi.fn(), onAdjustFontSize: vi.fn(), onAcceptSuggestion: vi.fn(),
    onRejectSuggestion: vi.fn(), onOpenNote: vi.fn(), onToggleInsight: vi.fn(),
    onContentChangeGlobal: vi.fn(),
  } as unknown as React.ComponentProps<typeof LeafPaneEditor>);

  let finishFirst!: (value: string) => void;
  let finishSecond!: (value: string) => void;
  readFile.mockImplementationOnce(() => new Promise(resolve => { finishFirst = resolve; }))
    .mockImplementationOnce(() => new Promise(resolve => { finishSecond = resolve; }));
  fileExists.mockResolvedValueOnce(true).mockResolvedValueOnce(true);
  const first = makeProps('one', '# First note');
  const second = makeProps('two', '# Second note');
  act(() => root.render(React.createElement(LeafPaneEditor, first)));
  expect(container.querySelector('[data-testid="note-content"]')?.textContent).toBe('# First note');
  act(() => root.render(React.createElement(LeafPaneEditor, second)));
  expect(container.querySelector('[data-testid="note-content"]')?.textContent).toBe('# Second note');
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
  expect(container.querySelector('.is-content-transitioning')).toBeNull();
  await act(async () => { finishFirst('# Stale first response'); });
  expect(container.querySelector('[data-testid="note-content"]')?.textContent).toBe('# Second note');
  act(() => root.unmount());
  await act(async () => { finishSecond('# Closed tab response'); });
  expect(first.onContentChangeGlobal).toHaveBeenCalledExactlyOnceWith('one.md', '# First note', false);
  expect(second.onContentChangeGlobal).toHaveBeenCalledExactlyOnceWith('two.md', '# Second note', false);
});

it('shows a cold note as soon as the file is read without waiting for its hash', async () => {
  let resolveRead!: (content: string) => void;
  fileExists.mockResolvedValueOnce(true);
  readFile.mockReturnValueOnce(new Promise<string>((resolve) => { resolveRead = resolve; }));
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const props = {
    leaf: { type: 'leaf', id: 'leaf', tabs: [], activeTabId: 'cold' },
    activeTab: { id: 'cold', path: 'cold.md', name: 'cold', isModified: false },
    theme: 'dark', settings: {}, allNoteNames: [], editorSuggestions: [], editorNextStepSuggestions: [],
    inlineAnnotation: null, showInlineInsight: false, isFocused: true,
    onTabSelect: vi.fn(), onTabClose: vi.fn(), onLinkClick: vi.fn(), onImagePaste: vi.fn(),
    getNoteContent: vi.fn(), onAdjustFontSize: vi.fn(), onAcceptSuggestion: vi.fn(),
    onRejectSuggestion: vi.fn(), onOpenNote: vi.fn(), onToggleInsight: vi.fn(),
    onContentChangeGlobal: vi.fn(),
  } as unknown as React.ComponentProps<typeof LeafPaneEditor>;

  await act(async () => { root.render(React.createElement(LeafPaneEditor, props)); });
  expect(container.querySelector('[role="status"]')?.textContent).toBe('Opening note…');
  expect(container.querySelector('[data-testid="note-content"]')?.closest('[hidden]')).not.toBeNull();
  await act(async () => { resolveRead('# Loaded note'); });
  expect(container.querySelector('[data-testid="note-content"]')?.textContent).toBe('# Loaded note');
  expect(container.querySelector('[role="status"]')).toBeNull();
  act(() => root.unmount());
});

it('does not publish a second content update when a warm note matches disk', async () => {
  fileExists.mockResolvedValueOnce(true);
  readFile.mockResolvedValueOnce('# Warm note');
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const onContentChangeGlobal = vi.fn();
  const props = {
    leaf: { type: 'leaf', id: 'leaf', tabs: [], activeTabId: 'warm' },
    activeTab: { id: 'warm', path: 'warm.md', name: 'warm', isModified: false },
    cachedContent: '# Warm note',
    theme: 'dark', settings: {}, allNoteNames: [], editorSuggestions: [], editorNextStepSuggestions: [],
    inlineAnnotation: null, showInlineInsight: false, isFocused: true,
    onTabSelect: vi.fn(), onTabClose: vi.fn(), onLinkClick: vi.fn(), onImagePaste: vi.fn(),
    getNoteContent: vi.fn(), onAdjustFontSize: vi.fn(), onAcceptSuggestion: vi.fn(),
    onRejectSuggestion: vi.fn(), onOpenNote: vi.fn(), onToggleInsight: vi.fn(),
    onContentChangeGlobal,
  } as unknown as React.ComponentProps<typeof LeafPaneEditor>;

  await act(async () => { root.render(React.createElement(LeafPaneEditor, props)); });
  expect(container.querySelector('[data-testid="note-content"]')?.textContent).toBe('# Warm note');
  expect(onContentChangeGlobal).toHaveBeenCalledExactlyOnceWith('warm.md', '# Warm note', false);
  await act(async () => root.unmount());
});

it('keeps unsaved cached edits when the disk still has an older version', async () => {
  fileExists.mockResolvedValueOnce(true);
  readFile.mockResolvedValueOnce('# Old version');
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const onContentChangeGlobal = vi.fn();
  const props = {
    leaf: { type: 'leaf', id: 'leaf', tabs: [], activeTabId: 'edited' },
    activeTab: { id: 'edited', path: 'edited.md', name: 'edited', isModified: true },
    cachedContent: '# Latest edit',
    theme: 'dark', settings: {}, allNoteNames: [], editorSuggestions: [], editorNextStepSuggestions: [],
    inlineAnnotation: null, showInlineInsight: false, isFocused: true,
    onTabSelect: vi.fn(), onTabClose: vi.fn(), onLinkClick: vi.fn(), onImagePaste: vi.fn(),
    getNoteContent: vi.fn(), onAdjustFontSize: vi.fn(), onAcceptSuggestion: vi.fn(),
    onRejectSuggestion: vi.fn(), onOpenNote: vi.fn(), onToggleInsight: vi.fn(),
    onContentChangeGlobal,
  } as unknown as React.ComponentProps<typeof LeafPaneEditor>;

  await act(async () => { root.render(React.createElement(LeafPaneEditor, props)); });
  expect(container.querySelector('[data-testid="note-content"]')?.textContent).toBe('# Latest edit');
  expect(onContentChangeGlobal).toHaveBeenCalledExactlyOnceWith('edited.md', '# Latest edit', false);
  await act(async () => root.unmount());
});

it('shows the editor document immediately when switching to read mode during the edit debounce', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const props = {
    leaf: { type: 'leaf', id: 'leaf', tabs: [], activeTabId: 'note' },
    activeTab: { id: 'note', path: 'note.md', name: 'note', isModified: true },
    cachedContent: '# Old version',
    theme: 'dark', settings: {}, allNoteNames: [], editorSuggestions: [], editorNextStepSuggestions: [],
    inlineAnnotation: null, showInlineInsight: false, isFocused: true,
    onTabSelect: vi.fn(), onTabClose: vi.fn(), onLinkClick: vi.fn(), onImagePaste: vi.fn(),
    getNoteContent: vi.fn(), onAdjustFontSize: vi.fn(), onAcceptSuggestion: vi.fn(),
    onRejectSuggestion: vi.fn(), onOpenNote: vi.fn(), onToggleInsight: vi.fn(),
    onContentChangeGlobal: vi.fn(),
  } as unknown as React.ComponentProps<typeof LeafPaneEditor>;
  await act(async () => root.render(React.createElement(LeafPaneEditor, props)));
  await act(async () => { (Array.from(container.querySelectorAll('button')).find(button => button.textContent === 'Type'))?.click(); });
  await act(async () => { (Array.from(container.querySelectorAll('button')).find(button => button.textContent === 'Read'))?.click(); });
  expect(container.querySelector('[data-testid="note-content"]')?.textContent).toContain('# Fresh edit');
  expect(container.querySelector('[data-testid="note-content"]')?.getAttribute('data-mode')).toBe('preview');
  await act(async () => { (Array.from(container.querySelectorAll('button')).find(button => button.textContent === 'Change preview'))?.click(); });
  await act(async () => { (Array.from(container.querySelectorAll('button')).find(button => button.textContent === 'Edit'))?.click(); });
  expect(container.querySelector('[data-testid="note-content"]')?.textContent).toContain('# Preview change');
  expect(mockView.current?.dispatch).toHaveBeenCalled();
  expect(sourceString(mockView.current!.state)).toBe('# Preview change');
  await act(async () => root.unmount());
});

it('does not reuse the first note editor when another note switches modes', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const makeProps = (id: string, cachedContent: string) => ({
    leaf: { type: 'leaf', id: 'leaf', tabs: [], activeTabId: id },
    activeTab: { id, path: `${id}.md`, name: id, isModified: false },
    cachedContent,
    theme: 'dark', settings: {}, allNoteNames: [], editorSuggestions: [], editorNextStepSuggestions: [],
    inlineAnnotation: null, showInlineInsight: false, isFocused: true,
    onTabSelect: vi.fn(), onTabClose: vi.fn(), onLinkClick: vi.fn(), onImagePaste: vi.fn(),
    getNoteContent: vi.fn(), onAdjustFontSize: vi.fn(), onAcceptSuggestion: vi.fn(),
    onRejectSuggestion: vi.fn(), onOpenNote: vi.fn(), onToggleInsight: vi.fn(),
    onContentChangeGlobal: vi.fn(),
  } as unknown as React.ComponentProps<typeof LeafPaneEditor>);
  await act(async () => root.render(React.createElement(LeafPaneEditor, makeProps('first', '# First note'))));
  await act(async () => { (Array.from(container.querySelectorAll('button')).find(button => button.textContent === 'Type'))?.click(); });
  await act(async () => root.render(React.createElement(LeafPaneEditor, makeProps('second', '# Second note'))));
  await act(async () => { (Array.from(container.querySelectorAll('button')).find(button => button.textContent === 'Read'))?.click(); });
  expect(container.querySelector('[data-testid="note-content"]')?.textContent).toBe('# Second note');
  await act(async () => { (Array.from(container.querySelectorAll('button')).find(button => button.textContent === 'Edit'))?.click(); });
  expect(container.querySelector('[data-testid="note-content"]')?.textContent).toBe('# Second note');
  await act(async () => root.unmount());
});

it('discards validation after A → B → A remount, local edit and closure at the same relative path', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const publish = vi.fn();
  const pending: Array<(source: string) => void> = [];
  const tab = { id: 'shared', path: 'shared.md', name: 'shared', isModified: false };
  async function mount(vault: string, content: string) {
    fileExists.mockResolvedValueOnce(true);
    readFile.mockReturnValueOnce(new Promise<string>(resolve => pending.push(resolve)));
    const props = {
      key: vault, leaf: { type: 'leaf', id: 'same', tabs: [tab], activeTabId: tab.id },
      activeTab: tab, cachedContent: content, theme: 'dark', settings: {}, allNoteNames: [],
      editorSuggestions: [], editorNextStepSuggestions: [], inlineAnnotation: null,
      showInlineInsight: false, isFocused: true, onTabSelect: vi.fn(), onTabClose: vi.fn(),
      onLinkClick: vi.fn(), onImagePaste: vi.fn(), getNoteContent: vi.fn(),
      onAdjustFontSize: vi.fn(), onAcceptSuggestion: vi.fn(), onRejectSuggestion: vi.fn(),
      onOpenNote: vi.fn(), onToggleInsight: vi.fn(), onContentChangeGlobal: publish,
    } as unknown as React.ComponentProps<typeof LeafPaneEditor>;
    await act(async () => root.render(React.createElement(LeafPaneEditor, props)));
    expect(host.querySelector('[data-testid="note-content"]')?.textContent).toBe(content);
  }
  await mount('vault-a', 'one\r\ntwo');
  await mount('vault-b', '\uFEFFone\ntwo');
  await mount('vault-a', 'one\rtwo');
  publish.mockClear();
  await act(async () => { pending[1]('B stale'); pending[0]('A stale'); });
  expect(publish).not.toHaveBeenCalled();
  const type = [...host.querySelectorAll('button')].find(b => b.textContent === 'Type')!;
  act(() => type.click());
  expect(publish.mock.lastCall?.[1]).toBe('# Fresh edit');
  publish.mockClear();
  await act(async () => pending[2]('external'));
  expect(sourceString(mockView.current!.state)).toBe('# Fresh edit');
  expect(publish).not.toHaveBeenCalled();
  await mount('vault-b', 'another');
  act(() => root.unmount());
  publish.mockClear();
  await act(async () => pending[3]('closed'));
  expect(publish).not.toHaveBeenCalled();
});
