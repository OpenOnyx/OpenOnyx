// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { undo } from '@codemirror/commands';
import type { EditorView } from '@codemirror/view';
import { expect, it, vi } from 'vitest';
import { Editor } from '../src/components/editor/Editor';

it('does not scan a long note for hidden suggestion widgets on every cursor move', async () => {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  let view: EditorView | null = null;
  const content = Array.from({ length: 10000 }, () => 'A plain paragraph.').join('\n');
  try {
    await act(async () => root.render(React.createElement(Editor, {
      tabs: [{ id: 'long', path: 'long.md', name: 'Long', isModified: false }],
      activeTabId: 'long', content, settings: {}, viewMode: 'editor',
      onAdjustFontSize: vi.fn(), onTabSelect: vi.fn(), onTabClose: vi.fn(),
      onContentChange: vi.fn(), onViewModeChange: vi.fn(), onLinkClick: vi.fn(),
      onEditorViewReady: (current: EditorView | null) => { view = current; },
    })));
    const position = view!.state.doc.line(9000).from;
    const readLine = vi.spyOn(view!.state.doc, 'line');
    act(() => view!.dispatch({ selection: { anchor: position } }));
    expect(readLine.mock.calls.length).toBeLessThan(500);
    readLine.mockRestore();
  } finally { await act(async () => root.unmount()); host.remove(); }
});

it('releases closed-note undo state even when its cached view was already disposed', async () => {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  let view: EditorView | null = null;
  const tabs = ['one', 'two'].map(id => ({ id, path: `${id}.md`, name: id, isModified: false }));
  const settings = {};
  const shared = { tabs, settings, viewMode: 'editor' as const, onAdjustFontSize: vi.fn(),
    onTabSelect: vi.fn(), onTabClose: vi.fn(), onContentChange: vi.fn(), onViewModeChange: vi.fn(),
    onLinkClick: vi.fn(), onEditorViewReady: (current: EditorView | null) => { view = current; } };
  try {
    await act(async () => root.render(React.createElement(Editor, { ...shared, activeTabId: 'one', content: 'alpha' })));
    act(() => view!.dispatch({ changes: { from: 5, insert: '!' } }));
    await act(async () => root.render(React.createElement(Editor, { ...shared, activeTabId: 'two', content: 'bravo' })));
    const changedSettings = {};
    await act(async () => root.render(React.createElement(Editor, { ...shared, settings: changedSettings, activeTabId: 'two', content: 'bravo' })));
    await act(async () => root.render(React.createElement(Editor, { ...shared, settings: changedSettings, tabs: [tabs[1]], activeTabId: 'two', content: 'bravo' })));
    await act(async () => root.render(React.createElement(Editor, { ...shared, activeTabId: 'one', content: 'alpha!' })));
    expect(view!.state.doc.toString()).toBe('alpha!');
    act(() => { expect(undo(view!)).toBe(false); });
  } finally { await act(async () => root.unmount()); host.remove(); }
});

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();

it('retrieves the destination before evicting views at the cache boundary', async () => {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  let view: EditorView | null = null;
  const tabs = Array.from({ length: 9 }, (_, i) => ({ id: String(i), path: `${i}.md`, name: String(i), isModified: false }));
  const props = {
    tabs, viewMode: 'editor' as const, settings: {}, onAdjustFontSize: vi.fn(), onTabSelect: vi.fn(),
    onTabClose: vi.fn(), onContentChange: vi.fn(), onViewModeChange: vi.fn(), onLinkClick: vi.fn(),
    onEditorViewReady: (current: EditorView | null) => { view = current; },
  };
  const views: EditorView[] = [];
  try {
    for (let cycle = 0; cycle < 2; cycle++) {
      for (let i = 0; i < tabs.length; i++) {
        await act(async () => root.render(React.createElement(Editor, { ...props, activeTabId: String(i), content: `Note ${i}` })));
        if (cycle === 0) views.push(view!);
        else expect(view).toBe(views[i]);
      }
    }
  } finally { await act(async () => root.unmount()); host.remove(); }
});

it('keeps five recently visited editor views warm instead of evicting each next tab', async () => {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const tabs = Array.from({ length: 5 }, (_, i) => ({ id: String(i), path: `${i}.md`, name: String(i), isModified: false }));
  const shared = { tabs, settings: {}, viewMode: 'editor' as const, onAdjustFontSize: vi.fn(), onTabSelect: vi.fn(), onTabClose: vi.fn(), onContentChange: vi.fn(), onViewModeChange: vi.fn(), onLinkClick: vi.fn() };
  const editors: Element[] = [];
  try {
    for (const tab of tabs) {
      await act(async () => root.render(React.createElement(Editor, { ...shared, activeTabId: tab.id, content: `# Note ${tab.id}` })));
      editors.push(host.querySelector('.cm-editor')!);
    }
    for (const [i, tab] of tabs.entries()) {
      await act(async () => root.render(React.createElement(Editor, { ...shared, activeTabId: tab.id, content: `# Note ${tab.id}` })));
      expect(host.querySelector('.cm-editor')).toBe(editors[i]);
      expect(host.querySelectorAll('.cm-editor')).toHaveLength(1);
    }
  } finally { await act(async () => root.unmount()); host.remove(); }
});

it('reuses the previous note state when switching back, including undo history', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let view: EditorView | null = null;
  const tabs = [
    { id: 'one', path: 'one.md', name: 'one', isModified: false },
    { id: 'two', path: 'two.md', name: 'two', isModified: false },
  ];
  const shared = {
    tabs, viewMode: 'editor' as const, onAdjustFontSize: vi.fn(), onTabSelect: vi.fn(),
    onTabClose: vi.fn(), onContentChange: vi.fn(), onViewModeChange: vi.fn(),
    onLinkClick: vi.fn(), onEditorViewReady: (current: EditorView | null) => { view = current; },
  };

  await act(async () => root.render(React.createElement(Editor, { ...shared, activeTabId: 'one', content: 'alpha' })));
  const firstView = view;
  act(() => view!.dispatch({ changes: { from: 5, insert: '!' } }));
  expect(view!.state.doc.toString()).toBe('alpha!');

  await act(async () => root.render(React.createElement(Editor, { ...shared, activeTabId: 'two', content: 'bravo' })));
  const secondView = view;
  expect(view!.state.doc.toString()).toBe('bravo');

  await act(async () => root.render(React.createElement(Editor, { ...shared, activeTabId: 'one', content: 'alpha!' })));
  expect(view).toBe(firstView);
  expect(view!.state.doc.toString()).toBe('alpha!');
  act(() => { expect(undo(view!)).toBe(true); });
  expect(view!.state.doc.toString()).toBe('alpha');

  await act(async () => root.render(React.createElement(Editor, { ...shared, activeTabId: 'two', content: 'bravo' })));
  expect(view).toBe(secondView);
  expect(view!.state.doc.toString()).toBe('bravo');
  expect(host.querySelectorAll('.cm-editor')).toHaveLength(1);
  expect(firstView!.dom.isConnected).toBe(false);
  expect(secondView!.dom.isConnected).toBe(true);

  shared.onContentChange.mockClear();
  act(() => firstView!.dispatch({ changes: { from: firstView!.state.doc.length, insert: '?' } }));
  expect(shared.onContentChange).not.toHaveBeenCalled();

  await act(async () => root.unmount());
  expect(host.querySelectorAll('.cm-editor')).toHaveLength(0);
  host.remove();
});

it('uses the active pane path even if its tab list has not caught up', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let view: EditorView | null = null;
  const shared = {
    tabs: [{ id: 'first', path: 'first.md', name: 'First', isModified: false }],
    viewMode: 'editor' as const, onAdjustFontSize: vi.fn(), onTabSelect: vi.fn(),
    onTabClose: vi.fn(), onContentChange: vi.fn(), onViewModeChange: vi.fn(),
    onLinkClick: vi.fn(), onEditorViewReady: (current: EditorView | null) => { view = current; },
  };
  await act(async () => root.render(React.createElement(Editor, {
    ...shared, activeTabId: 'first', documentPath: 'first.md', content: '# First',
  })));
  expect(view!.state.doc.toString()).toBe('# First');
  await act(async () => root.render(React.createElement(Editor, {
    ...shared, activeTabId: 'second', documentPath: 'second.md', content: '# Second',
  })));
  expect(view!.state.doc.toString()).toBe('# Second');
  expect(view!.dom.dataset.notePath).toBe('second.md');
  const visibleEditor = [...host.querySelectorAll<HTMLElement>('.cm-editor')].find(element => element.style.display !== 'none');
  expect(visibleEditor).toBe(view!.dom);
  expect(visibleEditor?.textContent).toContain('Second');
  await act(async () => root.unmount());
  host.remove();
});

it('renders an image note in Read without a duplicate hidden editor and reuses Edit on return', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let view: EditorView | null = null;
  const content = `# Images\n\n![photo](data:image/png;base64,${'A'.repeat(100_000)})`;
  const shared = {
    tabs: [{ id: 'image', path: 'image.md', name: 'Image', isModified: false }],
    activeTabId: 'image', content,
    onAdjustFontSize: vi.fn(), onTabSelect: vi.fn(), onTabClose: vi.fn(),
    onContentChange: vi.fn(), onViewModeChange: vi.fn(), onLinkClick: vi.fn(),
    onEditorViewReady: (current: EditorView | null) => { view = current; },
  };

  try {
    await act(async () => root.render(React.createElement(Editor, { ...shared, viewMode: 'preview' })));
    expect(host.querySelector('.markdown-preview img')).not.toBeNull();
    expect(host.querySelector('.cm-editor')).toBeNull();

    await act(async () => root.render(React.createElement(Editor, { ...shared, viewMode: 'editor' })));
    const imageView = view;
    expect(imageView).not.toBeNull();
    expect(host.querySelector('.cm-image-widget-image')).not.toBeNull();

    await act(async () => root.render(React.createElement(Editor, { ...shared, viewMode: 'preview' })));
    expect(host.querySelector('.cm-editor')).toBeNull();
    expect(imageView!.dom.isConnected).toBe(false);

    await act(async () => root.render(React.createElement(Editor, { ...shared, viewMode: 'editor' })));
    expect(view).toBe(imageView);
    expect(host.querySelector('.cm-image-widget-image')).not.toBeNull();
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it('shows a saved comment highlight and body in Read without an editor view', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const path = 'read-comments-integration.md';
  const content = '# Sorting\n\nQuick Sort is fast.';
  const from = content.indexOf('Quick Sort');
  localStorage.setItem(`openonyx:comments:${path}`, JSON.stringify([{
    id: 'read-comment-integration', notePath: path, from, to: from + 'Quick Sort'.length,
    selectedText: 'Quick Sort', content: 'The actual comment body',
    author: { name: 'Tester' }, createdAt: Date.now(),
  }]));
  try {
    await act(async () => root.render(React.createElement(Editor, {
      tabs: [{ id: 'read-comment', path, name: 'Sorting', isModified: false }],
      activeTabId: 'read-comment', content, viewMode: 'preview',
      onAdjustFontSize: vi.fn(), onTabSelect: vi.fn(), onTabClose: vi.fn(),
      onContentChange: vi.fn(), onViewModeChange: vi.fn(), onLinkClick: vi.fn(),
    })));
    expect(host.querySelector('.cm-editor')).toBeNull();
    expect(host.querySelector('.markdown-preview .cm-comment-highlight[data-comment-id="read-comment-integration"]')).not.toBeNull();
    const badge = host.querySelector<HTMLButtonElement>('.cm-comment-badge');
    expect(badge).not.toBeNull();
    await act(async () => badge!.click());
    expect(host.querySelector('.cm-comment-card')?.textContent).toContain('The actual comment body');
  } finally {
    await act(async () => root.unmount());
    localStorage.removeItem(`openonyx:comments:${path}`);
    host.remove();
  }
});

it('detaches image widgets when switching from an image note to a text note', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let view: EditorView | null = null;
  const tabs = [
    { id: 'image', path: 'image.md', name: 'Image', isModified: false },
    { id: 'text', path: 'text.md', name: 'Text', isModified: false },
  ];
  const shared = {
    tabs, viewMode: 'editor' as const,
    onAdjustFontSize: vi.fn(), onTabSelect: vi.fn(), onTabClose: vi.fn(),
    onContentChange: vi.fn(), onViewModeChange: vi.fn(), onLinkClick: vi.fn(),
    onEditorViewReady: (current: EditorView | null) => { view = current; },
  };
  const imageContent = `![photo](data:image/png;base64,${'A'.repeat(100_000)})`;

  try {
    await act(async () => root.render(React.createElement(Editor, {
      ...shared, activeTabId: 'image', content: imageContent,
    })));
    const imageView = view;
    expect(host.querySelector('.cm-image-widget-image')).not.toBeNull();

    await act(async () => root.render(React.createElement(Editor, {
      ...shared, activeTabId: 'text', content: '# Plain text',
    })));
    expect(imageView!.dom.isConnected).toBe(false);
    expect(host.querySelector('.cm-image-widget-image')).toBeNull();
    expect(host.querySelector('.cm-editor')?.textContent).toContain('Plain text');

    await act(async () => root.render(React.createElement(Editor, {
      ...shared, activeTabId: 'image', content: imageContent,
    })));
    expect(view).toBe(imageView);
    expect(host.querySelector('.cm-image-widget-image')).not.toBeNull();
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it('keeps mixed source bytes across cached undo, another pane and an external revision', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const tabs = ['one','two'].map(id => ({id, name:id, path:id+'.md', isModified:false}));
  const views: Array<EditorView | null> = [];
  const edited = vi.fn();
  const shared = {
    tabs, viewMode:'editor' as const, onAdjustFontSize:vi.fn(), onTabSelect:vi.fn(),
    onTabClose:vi.fn(), onContentChange:vi.fn(), onViewModeChange:vi.fn(),
    onLinkClick:vi.fn(), onLocalDocumentChange:edited,
  };
  const original = '\uFEFFa\r\nb\nc\r';
  const other = 'a\nb\r\nc\n';
  const render = (id:string, content:string) => act(async () => {
    root.render(React.createElement(React.Fragment, null, ...[0,1].map(i => React.createElement(Editor, {
      ...shared, key:i, activeTabId:i?'one':id, content:i?other:content,
      onEditorViewReady:(v:EditorView|null)=>{ views[i]=v; },
    }))));
  });
  try {
    await render('one',original);
    const first = views[0];
    act(()=>views[0]!.dispatch({changes:{from:3,to:4}}));
    const draft = edited.mock.lastCall![0];
    expect(draft.toString()).toBe('\uFEFFa\r\nbc\r');
    await render('two','two');
    act(()=>views[1]!.dispatch({changes:{from:0,insert:'Ω'}}));
    expect(edited.mock.lastCall![0].toString()).toBe('Ω'+other);
    await render('one',draft.toString());
    expect(views[0]).toBe(first);
    act(()=>{expect(undo(views[0]!)).toBe(true);});
    expect(edited.mock.lastCall![0].toString()).toBe(original);
    await render('two','two');
    await render('one',other);
    act(()=>views[0]!.dispatch({changes:{from:0,insert:'X'}}));
    expect(edited.mock.lastCall![0].toString()).toBe('X'+other);
    expect(draft.toString()).toBe('\uFEFFa\r\nbc\r');
  } finally {
    await act(async()=>root.unmount());
    host.remove();
  }
});
