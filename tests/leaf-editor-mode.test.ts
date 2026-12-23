// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

const files = vi.hoisted(() => new Map<string, string>());
const readFile = vi.hoisted(() => vi.fn(async (path: string): Promise<string> => files.get(path) ?? ''));
const watcherListeners = vi.hoisted(() => new Set<(changes: Array<{ path: string; type: string; isDirectory: boolean }>) => void>());
vi.mock('../src/utils/api', () => ({
  getAPI: () => ({
    readFile,
    fileExists: async () => true,
    writeFile: vi.fn().mockResolvedValue(undefined),
    onVaultFileChanges: (cb: (changes: Array<{ path: string; type: string; isDirectory: boolean }>) => void) => {
      watcherListeners.add(cb);
      return () => { watcherListeners.delete(cb); };
    },
  }),
}));
vi.mock('../src/lib/syncEngine', () => ({
  syncEngine: { triggerPush: vi.fn() },
  normalizeSyncPath: (path: string) => path,
}));

import { NoteSnapshot, NoteTextRef } from '../src/utils/boundedTextCache';
import { EditorView } from '@codemirror/view';
import { LeafPaneEditor } from '../src/components/layout/LeafPaneEditor';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();

it('retains the editor cache across a tab whose file read is still pending', async () => {
  files.set('cached.md', '# Cached');
  let finishRead!: (content: string) => void;
  const pending = new Promise<string>((resolve) => { finishRead = resolve; });
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const tabs = ['cached', 'pending'].map((id) => ({ id, path: `${id}.md`, name: id, isModified: false }));
  const shared = {
    leaf: { type: 'leaf', id: 'leaf', tabs, activeTabId: 'cached' },
    theme: 'dark', settings: {}, allNoteNames: [], editorSuggestions: [], editorNextStepSuggestions: [],
    inlineAnnotation: null, showInlineInsight: false, isFocused: true,
    onTabSelect: vi.fn(), onTabClose: vi.fn(), onLinkClick: vi.fn(), onImagePaste: vi.fn(),
    getNoteContent: vi.fn(), onAdjustFontSize: vi.fn(), onAcceptSuggestion: vi.fn(),
    onRejectSuggestion: vi.fn(), onOpenNote: vi.fn(), onToggleInsight: vi.fn(), onContentChangeGlobal: vi.fn(),
  };
  const render = (index: number, cachedContent?: string) => React.createElement(LeafPaneEditor, {
    ...shared, activeTab: tabs[index], cachedContent,
  } as unknown as React.ComponentProps<typeof LeafPaneEditor>);
  try {
    await act(async () => root.render(render(0, '# Cached')));
    expect(shared.onContentChangeGlobal).toHaveBeenCalledWith('cached.md', '# Cached', false);
    const cachedEditor = host.querySelector('.cm-editor');
    readFile.mockImplementationOnce(() => pending);
    await act(async () => root.render(render(1)));
    expect(host.querySelector('[role="status"]')?.textContent).toContain('Opening note');
    await act(async () => { finishRead('# Loaded'); await pending; });
    await act(async () => root.render(render(0, '# Cached')));
    expect(host.querySelector('.cm-editor')).toBe(cachedEditor);
  } finally { await act(async () => root.unmount()); host.remove(); }
});

it('shows the active note in the real editor after switching tabs and read/edit modes', async () => {
  files.set('first.md', '# First note');
  files.set('second.md', '# Second note');
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const tabs = [
    { id: 'first', path: 'first.md', name: 'First', isModified: false },
    { id: 'second', path: 'second.md', name: 'Second', isModified: false },
  ];
  const props = (active: typeof tabs[number]) => ({
    leaf: { type: 'leaf' as const, id: 'leaf', tabs, activeTabId: active.id },
    activeTab: active,
    cachedContent: files.get(active.path),
    theme: 'dark', settings: {}, allNoteNames: [], editorSuggestions: [], editorNextStepSuggestions: [],
    inlineAnnotation: null, showInlineInsight: false, isFocused: true,
    onTabSelect: vi.fn(), onTabClose: vi.fn(), onLinkClick: vi.fn(), onImagePaste: vi.fn(),
    getNoteContent: vi.fn(), onAdjustFontSize: vi.fn(), onAcceptSuggestion: vi.fn(),
    onRejectSuggestion: vi.fn(), onOpenNote: vi.fn(), onToggleInsight: vi.fn(),
    onContentChangeGlobal: vi.fn(),
  } as unknown as React.ComponentProps<typeof LeafPaneEditor>);
  const visibleEditor = () => [...host.querySelectorAll<HTMLElement>('.cm-editor')]
    .find(element => element.style.display !== 'none');
  try {
    await act(async () => root.render(React.createElement(LeafPaneEditor, props(tabs[0]))));
    expect(visibleEditor()?.textContent).toContain('First note');
    await act(async () => root.render(React.createElement(LeafPaneEditor, props(tabs[1]))));
    expect(visibleEditor()?.textContent).toContain('Second note');
    await act(async () => document.dispatchEvent(new CustomEvent('studio:toggle-view-mode')));
    expect(host.querySelector('.markdown-preview')?.textContent).toContain('Second note');
    await act(async () => document.dispatchEvent(new CustomEvent('studio:toggle-view-mode')));
    expect(visibleEditor()?.textContent).toContain('Second note');
    expect(visibleEditor()?.textContent).not.toContain('First note');
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it('does not erase typed text or jump cursor to top when vault watcher echoes a stale disk snapshot', async () => {
  const initial = '# Heading\n\nBody line 1\nBody line 2\nBody line 3';
  files.set('typing.md', initial);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const tab = { id: 'typing', path: 'typing.md', name: 'Typing', isModified: false };
  const props = {
    leaf: { type: 'leaf' as const, id: 'leaf', tabs: [tab], activeTabId: tab.id },
    activeTab: tab,
    cachedContent: initial,
    theme: 'dark', settings: {}, allNoteNames: [], editorSuggestions: [], editorNextStepSuggestions: [],
    inlineAnnotation: null, showInlineInsight: false, isFocused: true,
    onTabSelect: vi.fn(), onTabClose: vi.fn(), onLinkClick: vi.fn(), onImagePaste: vi.fn(),
    getNoteContent: vi.fn(), onAdjustFontSize: vi.fn(), onAcceptSuggestion: vi.fn(),
    onRejectSuggestion: vi.fn(), onOpenNote: vi.fn(), onToggleInsight: vi.fn(),
    onContentChangeGlobal: vi.fn(),
  } as unknown as React.ComponentProps<typeof LeafPaneEditor>;
  try {
    await act(async () => root.render(React.createElement(LeafPaneEditor, props)));
    const cmDom = host.querySelector<HTMLElement>('.cm-editor')!;
    const view = EditorView.findFromDOM(cmDom)!;
    const insertAt = initial.length;
    await act(async () => {
      view.dispatch({
        changes: { from: insertAt, to: insertAt, insert: ' typed suffix' },
        selection: { anchor: insertAt + ' typed suffix'.length },
      });
    });
    expect(view.state.doc.toString()).toBe(`${initial} typed suffix`);
    expect(view.state.selection.main.head).toBe(insertAt + ' typed suffix'.length);

    // Simulate a file-watcher modify event while disk still has the older snapshot.
    await act(async () => {
      for (const listener of watcherListeners) {
        listener([{ path: 'typing.md', type: 'modify', isDirectory: false }]);
      }
      await Promise.resolve();
    });
    expect(view.state.doc.toString()).toBe(`${initial} typed suffix`);
    expect(view.state.selection.main.head).toBe(insertAt + ' typed suffix'.length);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it('opens the second note in Edit after switching between notes in Read', async () => {
  files.set('first.md', '# First note');
  files.set('second.md', '# Second note');
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const tabs = [
    { id: 'first', path: 'first.md', name: 'First', isModified: false },
    { id: 'second', path: 'second.md', name: 'Second', isModified: false },
  ];
  const props = (active: typeof tabs[number]) => ({
    leaf: { type: 'leaf' as const, id: 'leaf', tabs, activeTabId: active.id },
    activeTab: active,
    cachedContent: files.get(active.path),
    theme: 'dark', settings: { defaultView: 'preview' }, allNoteNames: [], editorSuggestions: [], editorNextStepSuggestions: [],
    inlineAnnotation: null, showInlineInsight: false, isFocused: true,
    onTabSelect: vi.fn(), onTabClose: vi.fn(), onLinkClick: vi.fn(), onImagePaste: vi.fn(),
    getNoteContent: vi.fn(), onAdjustFontSize: vi.fn(), onAcceptSuggestion: vi.fn(),
    onRejectSuggestion: vi.fn(), onOpenNote: vi.fn(), onToggleInsight: vi.fn(),
    onContentChangeGlobal: vi.fn(),
  } as unknown as React.ComponentProps<typeof LeafPaneEditor>);
  const visibleEditor = () => [...host.querySelectorAll<HTMLElement>('.cm-editor')]
    .find(element => element.style.display !== 'none');
  try {
    await act(async () => root.render(React.createElement(LeafPaneEditor, props(tabs[0]))));
    expect(host.querySelector('.markdown-preview')?.textContent).toContain('First note');
    await act(async () => root.render(React.createElement(LeafPaneEditor, props(tabs[1]))));
    expect(host.querySelector('.markdown-preview')?.textContent).toContain('Second note');
    await act(async () => document.dispatchEvent(new CustomEvent('studio:toggle-view-mode')));
    expect(visibleEditor()?.textContent).toContain('Second note');
    expect(visibleEditor()?.textContent).not.toContain('First note');
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it('does not erase typed text or jump cursor to top when vault watcher echoes a stale disk snapshot', async () => {
  const initial = '# Heading\n\nBody line 1\nBody line 2\nBody line 3';
  files.set('typing.md', initial);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const tab = { id: 'typing', path: 'typing.md', name: 'Typing', isModified: false };
  const props = {
    leaf: { type: 'leaf' as const, id: 'leaf', tabs: [tab], activeTabId: tab.id },
    activeTab: tab,
    cachedContent: initial,
    theme: 'dark', settings: {}, allNoteNames: [], editorSuggestions: [], editorNextStepSuggestions: [],
    inlineAnnotation: null, showInlineInsight: false, isFocused: true,
    onTabSelect: vi.fn(), onTabClose: vi.fn(), onLinkClick: vi.fn(), onImagePaste: vi.fn(),
    getNoteContent: vi.fn(), onAdjustFontSize: vi.fn(), onAcceptSuggestion: vi.fn(),
    onRejectSuggestion: vi.fn(), onOpenNote: vi.fn(), onToggleInsight: vi.fn(),
    onContentChangeGlobal: vi.fn(),
  } as unknown as React.ComponentProps<typeof LeafPaneEditor>;
  try {
    await act(async () => root.render(React.createElement(LeafPaneEditor, props)));
    const cmDom = host.querySelector<HTMLElement>('.cm-editor')!;
    const view = EditorView.findFromDOM(cmDom)!;
    const insertAt = initial.length;
    await act(async () => {
      view.dispatch({
        changes: { from: insertAt, to: insertAt, insert: ' typed suffix' },
        selection: { anchor: insertAt + ' typed suffix'.length },
      });
    });
    expect(view.state.doc.toString()).toBe(`${initial} typed suffix`);
    expect(view.state.selection.main.head).toBe(insertAt + ' typed suffix'.length);

    // Simulate a file-watcher modify event while disk still has the older snapshot.
    await act(async () => {
      for (const listener of watcherListeners) {
        listener([{ path: 'typing.md', type: 'modify', isDirectory: false }]);
      }
      await Promise.resolve();
    });
    expect(view.state.doc.toString()).toBe(`${initial} typed suffix`);
    expect(view.state.selection.main.head).toBe(insertAt + ' typed suffix'.length);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it('uses the destination note Read mode on the first render of an image tab', async () => {
  files.set('first.md', '# First note');
  files.set('second.md', `# Second note\n\n![photo](data:image/png;base64,${'A'.repeat(100_000)})`);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const tabs = [
    { id: 'first', path: 'first.md', name: 'First', isModified: false },
    { id: 'second', path: 'second.md', name: 'Second', isModified: false },
  ];
  const getViewState = (path: string) => ({ viewMode: path === 'second.md' ? 'preview' as const : 'editor' as const });
  const props = (active: typeof tabs[number]) => ({
    leaf: { type: 'leaf' as const, id: 'leaf', tabs, activeTabId: active.id },
    activeTab: active, cachedContent: files.get(active.path), getViewState,
    theme: 'dark', settings: {}, allNoteNames: [], editorSuggestions: [], editorNextStepSuggestions: [],
    inlineAnnotation: null, showInlineInsight: false, isFocused: true,
    onTabSelect: vi.fn(), onTabClose: vi.fn(), onLinkClick: vi.fn(), onImagePaste: vi.fn(),
    getNoteContent: vi.fn(), onAdjustFontSize: vi.fn(), onAcceptSuggestion: vi.fn(),
    onRejectSuggestion: vi.fn(), onOpenNote: vi.fn(), onToggleInsight: vi.fn(),
    onContentChangeGlobal: vi.fn(),
  } as unknown as React.ComponentProps<typeof LeafPaneEditor>);
  try {
    await act(async () => root.render(React.createElement(LeafPaneEditor, props(tabs[0]))));
    expect(host.querySelector('.cm-editor')).not.toBeNull();
    await act(async () => root.render(React.createElement(LeafPaneEditor, props(tabs[1]))));
    expect(host.querySelector('.markdown-preview img')).not.toBeNull();
    expect(host.querySelector('.cm-editor')).toBeNull();
    await act(async () => root.render(React.createElement(LeafPaneEditor, props(tabs[0]))));
    expect(host.querySelector('.cm-editor')?.textContent).toContain('First note');
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it('does not erase typed text or jump cursor to top when vault watcher echoes a stale disk snapshot', async () => {
  const initial = '# Heading\n\nBody line 1\nBody line 2\nBody line 3';
  files.set('typing.md', initial);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const tab = { id: 'typing', path: 'typing.md', name: 'Typing', isModified: false };
  const props = {
    leaf: { type: 'leaf' as const, id: 'leaf', tabs: [tab], activeTabId: tab.id },
    activeTab: tab,
    cachedContent: initial,
    theme: 'dark', settings: {}, allNoteNames: [], editorSuggestions: [], editorNextStepSuggestions: [],
    inlineAnnotation: null, showInlineInsight: false, isFocused: true,
    onTabSelect: vi.fn(), onTabClose: vi.fn(), onLinkClick: vi.fn(), onImagePaste: vi.fn(),
    getNoteContent: vi.fn(), onAdjustFontSize: vi.fn(), onAcceptSuggestion: vi.fn(),
    onRejectSuggestion: vi.fn(), onOpenNote: vi.fn(), onToggleInsight: vi.fn(),
    onContentChangeGlobal: vi.fn(),
  } as unknown as React.ComponentProps<typeof LeafPaneEditor>;
  try {
    await act(async () => root.render(React.createElement(LeafPaneEditor, props)));
    const cmDom = host.querySelector<HTMLElement>('.cm-editor')!;
    const view = EditorView.findFromDOM(cmDom)!;
    const insertAt = initial.length;
    const serialize = vi.spyOn(NoteSnapshot.prototype, 'toString');
    const latest = new NoteTextRef();
    vi.mocked(props.onContentChangeGlobal).mockImplementation((_path, value) => { latest.current = value; });
    try {
      await act(async () => {
        for (const ch of ' typed suffix!') {
          const head = view.state.doc.length;
          view.dispatch({ changes: { from: head, insert: ch }, selection: { anchor: head + 1 }, userEvent: 'input.type' });
        }
        const head = view.state.doc.length;
        view.dispatch({ changes: { from: head - 1, to: head }, selection: { anchor: head - 1 }, userEvent: 'delete.backward' });
      });
      expect(serialize).not.toHaveBeenCalled();
      expect(latest.current).toBe(`${initial} typed suffix`);
      expect(serialize).toHaveBeenCalledTimes(1);
    } finally {
      serialize.mockRestore();
    }
    expect(view.state.doc.toString()).toBe(`${initial} typed suffix`);
    expect(view.state.selection.main.head).toBe(insertAt + ' typed suffix'.length);

    // Simulate a file-watcher modify event while disk still has the older snapshot.
    await act(async () => {
      for (const listener of watcherListeners) {
        listener([{ path: 'typing.md', type: 'modify', isDirectory: false }]);
      }
      await Promise.resolve();
    });
    expect(view.state.doc.toString()).toBe(`${initial} typed suffix`);
    expect(view.state.selection.main.head).toBe(insertAt + ' typed suffix'.length);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
