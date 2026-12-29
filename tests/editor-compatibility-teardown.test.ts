// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Editor } from '../src/components/editor/Editor';
import { OOApp } from '../src/lib/obsidian-api/app';
import { MarkdownView } from '../src/lib/obsidian-api/workspace';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();

const win = window as any;
const roots = new Map<Root, HTMLElement>();
let app: OOApp;
let previous: unknown[];

beforeEach(() => {
  previous = [win.__oo_app, win.app, win.__oo_active_file];
  app = new OOApp();
});

afterEach(async () => {
  for (const [root, host] of roots) {
    await act(async () => root.unmount());
    host.remove();
  }
  roots.clear();
  vi.restoreAllMocks();
  [win.__oo_app, win.app, win.__oo_active_file] = previous;
});

async function mountEditor(id: string, onReady?: () => void) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  roots.set(root, host);
  const props = {
    tabs: [{ id, name: id, path: id + '.md', isModified: false }],
    activeTabId: id, content: id, settings: {},
    onAdjustFontSize: vi.fn(), onTabSelect: vi.fn(), onTabClose: vi.fn(),
    onContentChange: vi.fn(), onViewModeChange: vi.fn(), onLinkClick: vi.fn(),
    onEditorViewReady: (view: unknown) => { if (view) onReady?.(); },
  };
  const render = async (viewMode: 'editor' | 'preview') => {
    await act(async () => root.render(React.createElement(Editor, { ...props, viewMode })));
  };
  await render('editor');
  const editor = app.workspace.activeEditor.editor;
  expect(host.contains(editor.cm.dom)).toBe(true);
  const close = async () => { await act(async () => root.render(null)); };
  return { editor, render, close };
}

it('releases the last destroyed editor through every surviving Markdown view alias', async () => {
  const leaf = app.workspace.getMainLeaf();
  const view = leaf.view as InstanceType<typeof MarkdownView>;
  const { editor, close } = await mountEditor('one');
  const sourceMode = view.sourceMode;
  expect(view._editor).toBe(editor);
  expect(sourceMode.cmEditor).toBe(editor);
  expect(sourceMode.editor).toBe(editor);
  await close();
  expect(editor.cm.destroyed).toBe(true);
  expect(app.workspace.activeEditor).toBeNull();
  expect(app.workspace.getMainLeaf().view).toBe(view);
  expect(view._editor === null).toBe(true);
  expect(view.editor.cm).not.toBe(editor.cm);
  expect(sourceMode.cmEditor.cm).not.toBe(editor.cm);
  expect(sourceMode.editor.cm).not.toBe(editor.cm);
});

it('unbinds an inactive cached editor and rebinds it when editing resumes', async () => {
  const view = app.workspace.getMainLeaf().view as InstanceType<typeof MarkdownView>;
  const { editor, render } = await mountEditor('one');
  await render('preview');
  expect(editor.cm.destroyed).toBe(false);
  expect(app.workspace.activeEditor).toBeNull();
  expect(view._editor === null).toBe(true);
  await render('editor');
  expect(app.workspace.activeEditor.editor).toBe(editor);
  expect(view.sourceMode.cmEditor).toBe(editor);
});

it('preserves a newer editor bound to the same view when the old pane closes', async () => {
  const view = app.workspace.getMainLeaf().view as InstanceType<typeof MarkdownView>;
  const first = await mountEditor('one');
  const second = await mountEditor('two');
  expect(second.editor).not.toBe(first.editor);
  await first.close();
  expect(app.workspace.activeEditor.editor).toBe(second.editor);
  expect(view._editor).toBe(second.editor);
  expect(view.sourceMode.cmEditor).toBe(second.editor);
  expect(second.editor.cm.state.doc.toString()).toBe('two');
});

it('cleans the originally bound view without resolving a new leaf on teardown', async () => {
  const leaf = app.workspace.getMainLeaf();
  const original = leaf.view as InstanceType<typeof MarkdownView>;
  const first = await mountEditor('one');
  const replacement = new MarkdownView(leaf);
  leaf.view = replacement;
  const second = await mountEditor('two');
  const resolveLeaf = vi.spyOn(app.workspace, 'getMainLeaf');
  await first.close();
  expect(resolveLeaf).not.toHaveBeenCalled();
  expect(original._editor === null).toBe(true);
  expect(replacement._editor).toBe(second.editor);
  expect(app.workspace.activeEditor.editor).toBe(second.editor);
});

it('releases the previous binding if the view changes during editor activation', async () => {
  const leaf = app.workspace.getMainLeaf();
  const original = leaf.view as InstanceType<typeof MarkdownView>;
  const replacement = new MarkdownView(leaf);
  const { editor, close } = await mountEditor('one', () => {
    expect(original._editor).toBe(app.workspace.activeEditor.editor);
    leaf.view = replacement;
  });
  expect(replacement._editor).toBe(editor);
  expect(original._editor === null).toBe(true);
  await close();
  expect(replacement._editor === null).toBe(true);
});
