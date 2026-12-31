// @vitest-environment jsdom
import React, { act } from 'react';
import { readFileSync } from 'node:fs';
import { createRoot } from 'react-dom/client';
import { Decoration, EditorView, runScopeHandlers } from '@codemirror/view';
import { expect, it, vi } from 'vitest';
import { Editor } from '../src/components/editor/Editor';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();

it('uses one layout rule for Read and Edit column typography', () => {
  const css = readFileSync('src/styles/studio.css', 'utf8');
  const sharedRule = css.match(/\.studio-app \.cm-content,\s*\.studio-app \.markdown-preview\s*\{([^}]+)\}/)?.[1];
  expect(sharedRule).toContain('max-width: var(--reading-view-width, 800px)');
  expect(css).not.toMatch(/\.studio-app \.cm-heading-1\s*\{[^}]*max-width/s);
  expect(css).not.toMatch(/\.studio-app \.markdown-preview h1\s*\{[^}]*max-width/s);
  expect(sharedRule).toContain('padding: 80px 40px 80px');
  expect(sharedRule).toContain('line-height: 1.6');
  expect(sharedRule).toContain('font-family: var(--font-family)');
  expect(sharedRule).toContain('font-size: var(--preview-font-size, 17px)');
  expect(css).toMatch(/\.studio-app \.cm-content\s*\{\s*padding-top: calc\(80px - 1\.5em\) !important;/);
  expect(css).toMatch(/\.studio-app \.cm-scroller,\s*\.studio-app \.editor-preview-scroller\s*\{\s*scrollbar-gutter: stable both-edges;/);
  expect(css).toMatch(/\.studio-app \.cm-live-blank-line\s*\{\s*display: block !important;\s*line-height: var\(--studio-paragraph-gap\) !important;\s*min-height: 1lh;/);
  expect(css).toMatch(/\.studio-app \.markdown-preview h1,\s*\.studio-app \.cm-heading-1\s*\{/);
  expect(css).toMatch(/\.studio-app \.markdown-preview h2,\s*\.studio-app \.cm-heading-2\s*\{/);
});

it('allows selection to start in the note scroller while table controls remain unselectable', () => {
  const css = readFileSync('src/tailwind.css', 'utf8');
  const style = document.createElement('style');
  style.textContent = css.slice(css.indexOf('body {'), css.indexOf('.app-tooltip {'));
  document.head.append(style);
  const scroller = document.createElement('div');
  scroller.className = 'editor-preview-scroller';
  scroller.innerHTML = '<div class="markdown-preview">......</div><div class="cm-live-table-controls"><button>+ Row</button></div>';
  document.body.append(scroller);
  try {
    expect(getComputedStyle(scroller).userSelect).toBe('text');
    expect(getComputedStyle(scroller.querySelector('.markdown-preview')!).userSelect).toBe('text');
    expect(getComputedStyle(scroller.querySelector('button')!).userSelect).toBe('none');
  } finally {
    scroller.remove();
    style.remove();
  }
});

it('includes paragraph and heading gaps in the editor line boxes used for scrolling', async () => {
  const host = document.createElement('div');
  host.className = 'studio-app';
  document.body.append(host);
  const root = createRoot(host);
  // This section has the note rules before the container-query overrides.
  const css = readFileSync('src/styles/studio.css', 'utf8');
  const style = document.createElement('style');
  style.textContent = css.slice(css.indexOf('.studio-app .cm-editor {'), css.indexOf('.studio-panel {'));
  document.head.append(style);
  try {
    await act(async () => root.render(React.createElement(Editor, {
      tabs: [{ id: 'spacing', path: 'spacing.md', name: 'Spacing', isModified: false }],
      activeTabId: 'spacing', documentPath: 'spacing.md', content: '# Heading\n\nParagraph.\n\n## Section\n\nMore text.', viewMode: 'editor',
      onAdjustFontSize: vi.fn(), onTabSelect: vi.fn(), onTabClose: vi.fn(),
      onContentChange: vi.fn(), onViewModeChange: vi.fn(), onLinkClick: vi.fn(),
    })));
    const note = host.querySelector('.cm-editor')!;
    expect(getComputedStyle(note).contain).toBe('size layout style');
    expect(getComputedStyle(host.querySelector('.cm-content')!).contain).not.toContain('size');
    const paragraph = getComputedStyle(host.querySelector('.cm-live-paragraph-end')!);
    expect(paragraph.marginBottom).toBe('0px');
    expect(paragraph.paddingBottom).toBe('14px');
    expect(host.querySelector('.cm-live-paragraph-line')!.classList.contains('cm-live-paragraph-end')).toBe(false);
    expect(getComputedStyle(host.querySelector('.cm-live-blank-line')!).display).toBe('block');
    for (const selector of ['.cm-heading-1', '.cm-heading-2']) {
      const heading = getComputedStyle(host.querySelector(selector)!);
      expect(heading.marginTop).toBe('0px');
      expect(heading.marginBottom).toBe('0px');
    }
  } finally {
    await act(async () => root.unmount());
    host.remove(); style.remove();
  }
});

it('retains unchanged hidden Markdown and rule widgets when the cursor moves on the same line', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let view: EditorView | null = null;
  const content = '# Heading\n\nA **bold** word and [[Link]].\n\n---\n\nMore *emphasis*.';
  try {
    await act(async () => root.render(React.createElement(Editor, {
      tabs: [{ id: 'widgets', path: 'widgets.md', name: 'Widgets', isModified: false }],
      activeTabId: 'widgets', documentPath: 'widgets.md', content, viewMode: 'editor',
      onAdjustFontSize: vi.fn(), onTabSelect: vi.fn(), onTabClose: vi.fn(),
      onContentChange: vi.fn(), onViewModeChange: vi.fn(), onLinkClick: vi.fn(),
      onEditorViewReady: (current: EditorView | null) => { view = current; },
    })));
    const selector = '.cm-live-hidden-mark, .cm-live-horizontal-rule';
    const before = [...host.querySelectorAll(selector)];
    expect(before.length).toBeGreaterThan(4);
    await act(async () => { view!.dispatch({ selection: { anchor: 1 } }); });
    const after = [...host.querySelectorAll(selector)];
    expect(after).toHaveLength(before.length);
    after.forEach((node, index) => expect(node).toBe(before[index]));
    expect(view!.state.doc.toString()).toBe(content);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it('renders and preserves column alignment when a table cell is edited', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let view: EditorView | null = null;
  try {
    await act(async () => root.render(React.createElement(Editor, {
      tabs: [{ id: 'table', path: 'table.md', name: 'Table', isModified: false }],
      activeTabId: 'table', documentPath: 'table.md', content: '| A | B |\n| :---: | ---: |\n| one | two |\n\nText', viewMode: 'editor',
      onAdjustFontSize: vi.fn(), onTabSelect: vi.fn(), onTabClose: vi.fn(),
      onContentChange: vi.fn(), onViewModeChange: vi.fn(), onLinkClick: vi.fn(),
      onEditorViewReady: (current: EditorView | null) => { view = current; },
    })));
    const cells = host.querySelectorAll<HTMLTableCellElement>('.cm-live-table tbody td');
    expect(cells[0].style.textAlign).toBe('center');
    expect(cells[1].style.textAlign).toBe('right');
    await act(async () => { cells[0].textContent = 'changed'; cells[0].dispatchEvent(new Event('input', { bubbles: true })); });
    expect(view!.state.doc.toString()).toContain('| :---: | ---: |');
    expect(view!.state.doc.toString()).toContain('changed');
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it('keeps a text-height table caret and edits only the active cell across keyboard navigation', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let view: EditorView | null = null;
  const content = 'Before\n| A | B |\n| :---: | ---: |\n| one | __two__  |\nAfter';
  try {
    await act(async () => root.render(React.createElement(Editor, {
      tabs: [{ id: 'table', path: 'table.md', name: 'Table', isModified: false }],
      activeTabId: 'table', documentPath: 'table.md', content, viewMode: 'editor',
      onAdjustFontSize: vi.fn(), onTabSelect: vi.fn(), onTabClose: vi.fn(),
      onContentChange: vi.fn(), onViewModeChange: vi.fn(), onLinkClick: vi.fn(),
      onEditorViewReady: (current: EditorView | null) => { view = current; },
    })));
    const wrapper = host.querySelector<HTMLElement>('.cm-live-table-wrapper')!;
    wrapper.style.fontSize = '16px';
    wrapper.getBoundingClientRect = () => new DOMRect(10, 20, 400, 270);
    wrapper.querySelector('tr')!.getBoundingClientRect = () => new DOMRect(10, 20, 400, 40);
    const header = view!.state.doc.line(2);
    for (const pos of [header.from, header.to]) {
      const rect = view!.coordsAtPos(pos)!;
      expect(rect.bottom - rect.top).toBe(20);
    }
    const [a, b, first, second] = wrapper.querySelectorAll<HTMLTableCellElement>('th,td');
    const press = async (key: string, shiftKey = false) => act(async () => {
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true }));
    });
    await act(async () => {
      first.focus();
      first.textContent = 'draft';
      first.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true }));
      expect(view!.state.doc.toString()).toBe(content);
      first.textContent = 'a|b';
      first.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
      first.textContent += 'c';
      first.dispatchEvent(new InputEvent('input', { bubbles: true }));
    });
    expect(document.activeElement).toBe(first);
    first.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true, cancelable: true }));
    expect(window.getSelection()?.toString()).toBe('a|bc');
    expect(view!.state.doc.toString()).toBe(content.replace('one', 'a\\|bc'));
    await press('Tab');
    expect(document.activeElement).toBe(second);
    await press('Enter', true);
    expect(document.activeElement).toBe(b);
    await press('Tab', true);
    expect(document.activeElement).toBe(a);
    await press('ArrowUp');
    expect(view!.state.selection.main.head).toBe('Before'.length);
    await act(async () => second.focus());
    await press('Enter');
    expect(document.activeElement).toBe(wrapper.querySelector('tr:last-child td:last-child'));
    expect(view!.state.doc.toString()).toContain('|  |  |\nAfter');
    await press('ArrowDown');
    expect(view!.state.selection.main.head).toBe(view!.state.doc.line(6).from);
    await act(async () => wrapper.querySelector<HTMLButtonElement>('[aria-label="Add column to the right"]')!.click());
    expect(document.activeElement).toBe(wrapper.querySelector('th:last-child'));
    expect(view!.state.doc.toString()).toContain('| :---: | ---: | --- |');
    expect(view!.state.doc.toString()).toContain('__two__');
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it('keeps underline tags paired on Enter in a rendered heading and leaves code examples alone', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let view!: EditorView;
  const title = '# <u>Prepositions</u>';
  const content = title + '\n\n## <u>North Sea</u>\n\n~~~\n' + title + '\n~~~';
  try {
    await act(async () => root.render(React.createElement(Editor, {
      tabs: [{ id: 'h', path: 'h.md', name: 'Heading', isModified: false }],
      activeTabId: 'h', documentPath: 'h.md', content, viewMode: 'editor',
      onAdjustFontSize: vi.fn(), onTabSelect: vi.fn(), onTabClose: vi.fn(),
      onContentChange: vi.fn(), onViewModeChange: vi.fn(), onLinkClick: vi.fn(),
      onEditorViewReady: (editor: EditorView | null) => { if (editor) view = editor; },
    })));
    const enter = (anchor: number) => act(() => {
      view.dispatch({ selection: { anchor } });
      expect(runScopeHandlers(view, new KeyboardEvent('keydown', { key: 'Enter' }), 'editor')).toBe(true);
    });
    enter(title.indexOf('</u>'));
    expect(view.state.doc.line(1).text).toBe(title);
    expect(view.state.selection.main.head).toBe(title.length + 1);
    const aligned = title + ' <!-- align:center -->';
    act(() => { view.dispatch({ changes: { from: 0, to: title.length, insert: aligned } }); });
    enter(title.indexOf('</u>'));
    expect(view.state.doc.line(1).text).toBe(aligned);
    expect(view.state.selection.main.head).toBe(aligned.length + 1);
    enter(view.state.doc.toString().indexOf(' Sea'));
    expect(view.state.doc.toString()).toContain('## <u>North</u>\n<u> Sea</u>');
    expect(view.state.sliceDoc(view.state.selection.main.head, view.state.selection.main.head + 4)).toBe(' Sea');
    enter(view.state.doc.toString().lastIndexOf('</u>'));
    expect(view.state.doc.toString()).toContain('~~~\n# <u>Prepositions\n</u>');
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it('places end suggestions in a separate block from the last editable line', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(React.createElement(Editor, {
      tabs: [{ id: 'end', path: 'end.md', name: 'End', isModified: false }],
      activeTabId: 'end', documentPath: 'end.md', content: '......\nlast line', viewMode: 'editor',
      suggestions: [{ path: 'related.md', title: 'Related', similarity: 0.8, type: 'related', typeLabel: 'Related', typeSymbol: '↔', reason: '', isLinked: false, group: 'broader', sharedConcepts: [] }],
      nextStepSuggestions: [{ path: 'next.md', title: 'Next', similarity: 0.8, type: 'related', typeLabel: 'Related', typeSymbol: '↔', reason: '', isLinked: false, group: 'broader', sharedConcepts: [] }],
      onAdjustFontSize: vi.fn(), onTabSelect: vi.fn(), onTabClose: vi.fn(),
      onContentChange: vi.fn(), onViewModeChange: vi.fn(), onLinkClick: vi.fn(),
    })));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 750)); });
    const widget = host.querySelector('.editor-virtual-end-suggestions');
    expect(widget).not.toBeNull();
    expect(widget!.closest('.cm-line')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it('lets configured themes and wallpaper reach the studio', () => {
  const css = readFileSync('src/styles/studio.css', 'utf8');
  expect(css).not.toMatch(/\.studio-app\s*\.app-wallpaper-layer\s*\{\s*display:\s*none/);
  expect(css).not.toMatch(/--bg-primary\s*:\s*#[0-9a-f]+\s*!important/i);
  expect(css).not.toMatch(/--text-primary\s*:\s*#[0-9a-f]+\s*!important/i);
});

it('marks headings, paragraph gaps, lists, and quotes for Read-style live layout', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let view: EditorView | null = null;
  const originalRect = HTMLElement.prototype.getBoundingClientRect;
  const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function () {
    return this.classList.contains('cm-gutters') ? new DOMRect(0, 0, 18, 100) : originalRect.call(this);
  });

  try {
    await act(async () => root.render(React.createElement(Editor, {
      tabs: [{ id: 'note', path: 'note.md', name: 'Note', isModified: false }],
      activeTabId: 'note',
      documentPath: 'note.md',
      content: '# Title\n\nFirst paragraph.\n\nSecond paragraph.\n\n## Section\n\n- Item one\n- Item two\n\n> Quoted text\n\n![figure](data:image/png;base64,aGVsbG8=)\n\n```ts\nconst value = 1;\n```',
      viewMode: 'editor',
      onAdjustFontSize: vi.fn(), onTabSelect: vi.fn(), onTabClose: vi.fn(),
      onContentChange: vi.fn(), onViewModeChange: vi.fn(), onLinkClick: vi.fn(),
      onEditorViewReady: (current: EditorView | null) => { view = current; },
    })));

    expect(host.querySelector('.cm-heading-1')).not.toBeNull();
    expect(host.querySelectorAll('.cm-heading-1 > .cm-widgetBuffer')).toHaveLength(2);
    expect(host.querySelector('.cm-heading-1')?.textContent).toBe('Title');
    expect(view!.state.doc.line(1).text).toBe('# Title');
    expect(host.querySelector('.cm-heading-2')).not.toBeNull();
    expect(host.querySelectorAll('.cm-live-blank-line').length).toBeGreaterThan(0);
    expect(host.querySelector('.cm-live-paragraph-end + .cm-live-blank-line')).toBeNull();
    expect(host.querySelectorAll('.cm-live-paragraph-line').length).toBeGreaterThan(0);
    expect(host.querySelector('.cm-live-list-first')).not.toBeNull();
    expect(host.querySelector('.cm-live-list-last')).not.toBeNull();
    expect(host.querySelector('.cm-live-list-first')?.textContent).toBe('•Item one');
    expect(host.querySelector('.cm-live-blockquote-first')).not.toBeNull();
    expect(host.querySelector('.cm-live-codeblock-first')).not.toBeNull();
    expect(host.querySelector('.cm-live-codeblock-last')).not.toBeNull();
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(view!.scrollDOM.style.paddingInlineEnd).toBe('18px');
    });
    expect(host.querySelector('.cm-image-widget')?.parentElement?.classList.contains('cm-live-image-line')).toBe(true);
    expect(host.querySelector('.cm-live-image-line > .cm-widgetBuffer')).not.toBeNull();
    expect(host.querySelector('.cm-image-widget')?.parentElement?.classList.contains('cm-live-paragraph-end')).toBe(false);
    expect(host.querySelector('.cm-heading-1')?.classList.contains('cm-live-paragraph-end')).toBe(false);

    const hiddenBlankCount = host.querySelectorAll('.cm-live-blank-line').length;
    for (const backwards of [false, true]) {
      act(() => view!.dispatch({ selection: { anchor: 0 } }));
      act(() => view!.dom.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 })));
      const blank = view!.state.doc.line(2).from;
      act(() => view!.dispatch({ selection: backwards ? { anchor: blank, head: 0 } : { anchor: 0, head: blank } }));
      expect(host.querySelector('.cm-live-blank-line.cm-live-blank-active')).toBeNull();
      act(() => window.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, button: 0 })));
      expect(host.querySelector('.cm-live-blank-line.cm-live-blank-active')).not.toBeNull();
    }
    act(() => view!.dispatch({ selection: { anchor: view!.state.doc.line(2).from } }));
    expect(host.querySelectorAll('.cm-live-blank-line')).toHaveLength(hiddenBlankCount);
    expect(host.querySelector('.cm-live-blank-line.cm-live-blank-active')).not.toBeNull();
    act(() => view!.dispatch({ selection: { anchor: 0 } }));
    expect(host.querySelectorAll('.cm-live-blank-line')).toHaveLength(hiddenBlankCount);
    act(() => view!.dispatch({ changes: { from: 2, to: 7, insert: 'Heading' } }));
    expect(view!.state.doc.line(1).text).toBe('# Heading');
    expect(host.querySelector('.cm-heading-1')?.textContent).toBe('Heading');
  } finally {
    await act(async () => root.unmount());
    rectSpy.mockRestore();
    host.remove();
  }
});

it('keeps common inline formats rendered while their text is edited', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let view: EditorView | null = null;

  try {
    await act(async () => root.render(React.createElement(Editor, {
      tabs: [{ id: 'formats', path: 'formats.md', name: 'Formats', isModified: false }],
      activeTabId: 'formats', documentPath: 'formats.md',
      content: '# Formats\n\nUse **bold**, *italic*, ~~strike~~, `code`, and [links](https://example.com).\n\n1. First\n2. Second\n\n- [ ] Task\n\n> Quote\n\n---\n\n| Name | Value |\n| --- | --- |\n| A | B |',
      viewMode: 'editor',
      onAdjustFontSize: vi.fn(), onTabSelect: vi.fn(), onTabClose: vi.fn(),
      onContentChange: vi.fn(), onViewModeChange: vi.fn(), onLinkClick: vi.fn(),
      onEditorViewReady: (current: EditorView | null) => { view = current; },
    })));

    const paragraph = host.querySelector('.cm-live-paragraph-line');
    expect(paragraph?.querySelector('.cm-live-strong')?.textContent).toBe('bold');
    expect(paragraph?.querySelector('.cm-live-emphasis')?.textContent).toBe('italic');
    expect(paragraph?.querySelector('.cm-live-strike')?.textContent).toBe('strike');
    expect(paragraph?.querySelector('.cm-live-code')?.textContent).toBe('code');
    expect(paragraph?.querySelector('.cm-live-link')?.textContent).toBe('links');
    expect(paragraph?.textContent).not.toContain('**');
    expect(paragraph?.classList.contains('cm-live-inactive-paragraph')).toBe(true);
    expect(host.querySelector('.cm-live-list-first')?.textContent).toBe('1.First');
    expect(host.querySelector('.cm-live-blockquote-first')?.textContent).toBe('Quote');
    expect(host.querySelector('.cm-live-rule-line hr.cm-live-horizontal-rule')).not.toBeNull();
    expect(host.querySelector('.cm-live-task-checkbox')).not.toBeNull();
    expect(host.querySelector('.cm-live-table')).not.toBeNull();

    const task = host.querySelector<HTMLInputElement>('.cm-live-task-checkbox')!;
    const focusEditor = vi.spyOn(view!, 'focus');
    act(() => { task.focus(); task.click(); });
    expect(view!.state.doc.toString()).toContain('- [x] Task');
    expect(task.checked).toBe(true);
    expect(document.activeElement).toBe(task);
    act(() => task.click());
    expect(view!.state.doc.toString()).toContain('- [ ] Task');
    expect(task.checked).toBe(false);
    expect(focusEditor).not.toHaveBeenCalled();
    focusEditor.mockRestore();

    const boldFrom = view!.state.doc.line(3).from + view!.state.doc.line(3).text.indexOf('bold');
    act(() => view!.dispatch({ selection: { anchor: boldFrom + 2 } }));
    expect(host.querySelector('.cm-live-paragraph-line')?.textContent).not.toContain('**');
    expect(host.querySelector('.cm-live-paragraph-line')?.classList.contains('cm-live-inactive-paragraph')).toBe(false);
    expect(host.querySelector('.cm-live-strong')?.textContent).toBe('bold');
    act(() => view!.dispatch({ changes: { from: boldFrom, to: boldFrom + 4, insert: 'stronger' } }));
    expect(view!.state.doc.line(3).text).toContain('**stronger**');
    expect(host.querySelector('.cm-live-strong')?.textContent).toBe('stronger');

    act(() => view!.dispatch({ selection: { anchor: view!.state.doc.line(5).from + 3 } }));
    expect(host.querySelector('.cm-live-list-first')?.textContent).toBe('1.First');
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it('loads callout math on demand without changing the editable Markdown source', async () => {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const content = 'Intro\n\n> [!note] Formula\n> $x^2 + 1$\n\nAfter';
  let view: EditorView | null = null;
  try {
    await act(async () => root.render(React.createElement(Editor, {
      tabs: [{ id: 'math-callout', path: 'math-callout.md', name: 'Math', isModified: false }],
      activeTabId: 'math-callout', documentPath: 'math-callout.md', content, viewMode: 'editor',
      onAdjustFontSize: vi.fn(), onTabSelect: vi.fn(), onTabClose: vi.fn(),
      onContentChange: vi.fn(), onViewModeChange: vi.fn(), onLinkClick: vi.fn(),
      onEditorViewReady: (current: EditorView | null) => { view = current; },
    })));
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(host.querySelector('.callout-content .katex')).not.toBeNull();
    });
    expect(view!.state.doc.toString()).toBe(content);
  } finally { await act(async () => root.unmount()); host.remove(); }
});

it('matches Read mode typography, nested list indentation, collapsed gaps, and active codeblock styling in Edit mode', async () => {
  const host = document.createElement('div');
  host.className = 'studio-app';
  document.body.append(host);
  const root = createRoot(host);
  const css = readFileSync('src/styles/studio.css', 'utf8');
  const style = document.createElement('style');
  style.textContent = css.slice(css.indexOf('.studio-app .markdown-preview h1,'), css.indexOf('.studio-panel {'));
  document.head.append(style);
  let view: EditorView | null = null;
  const content = [
    '# H1',
    '',
    'Paragraph text.',
    '',
    '## H2',
    '',
    '### H3',
    '',
    '- Root item',
    '  - Two-space child',
    '    - Grandchild',
    '',
    '```ts',
    'const x = 1;',
    '```',
    '',
    '2. **Searching Algorithms**',
    '   - Child bullet',
    '   10) Nested',
    '123. Longer marker',
  ].join('\n');

  try {
    await act(async () => root.render(React.createElement(Editor, {
      tabs: [{ id: 'parity-all', path: 'parity-all.md', name: 'Parity', isModified: false }],
      activeTabId: 'parity-all', documentPath: 'parity-all.md', content, viewMode: 'editor',
      onAdjustFontSize: vi.fn(), onTabSelect: vi.fn(), onTabClose: vi.fn(),
      onContentChange: vi.fn(), onViewModeChange: vi.fn(), onLinkClick: vi.fn(),
      onEditorViewReady: (current: EditorView | null) => { view = current; },
    })));

    // Collapsed block gap parity: Paragraph (14px) + H2 top (10px) = 24px matching Read's collapsed H2 margin.
    const h2 = host.querySelector<HTMLElement>('.cm-heading-2')!;
    expect(h2.className).toContain('cm-live-after-p');
    expect(getComputedStyle(h2).paddingTop).toBe('10px');
    expect(getComputedStyle(host.querySelector('.cm-heading-3')!).fontSize).toContain('1.37em');

    // True list nesting depth for 2-space indents, Read-mode 1.5rem steps, and bullet glyphs.
    const listLines = [...host.querySelectorAll<HTMLElement>('.cm-live-list-unordered')];
    expect(listLines).toHaveLength(4);
    expect(listLines[3].classList.contains('cm-live-under-ordered')).toBe(true);
    expect(listLines[3].style.getPropertyValue('--ordered-parents')).toBe('1');
    expect(listLines[0].classList.contains('cm-live-indent-0')).toBe(true);
    expect(listLines[1].classList.contains('cm-live-indent-1')).toBe(true);
    expect(listLines[2].classList.contains('cm-live-indent-2')).toBe(true);
    expect(getComputedStyle(listLines[0]).paddingLeft).toBe('1.5rem');
    expect(getComputedStyle(listLines[1]).paddingLeft).toBe('3rem');
    expect(getComputedStyle(listLines[2]).paddingLeft).toBe('4.5rem');
    expect(listLines[0].querySelector('.cm-live-list-marker')?.textContent).toBe('•');
    expect(listLines[1].querySelector('.cm-live-list-marker')?.textContent).toBe('◦');
    expect(listLines[2].querySelector('.cm-live-list-marker')?.textContent).toBe('▪');

    const ordered = [...host.querySelectorAll<HTMLElement>('.cm-live-list-ordered')];
    expect(ordered.map(line => line.style.getPropertyValue('--list-depth'))).toEqual(['0', '1', '0']);
    expect(ordered.map(line => line.style.getPropertyValue('--list-digits'))).toEqual(['2ch', '2ch', '3ch']);
    const markers = ordered.map(line => line.querySelector<HTMLElement>('.cm-live-list-marker')!);
    expect(markers.map(marker => marker.textContent)).toEqual(['2.', '10)', '123.']);
    for (const marker of markers) expect(getComputedStyle(marker).whiteSpace).toBe('nowrap');
    expect(view!.state.doc.toString()).toBe(content);

    const fold = () => host.querySelector<HTMLButtonElement>('.note-code-fold')!;
    expect(fold().dataset.language).toBe('TypeScript');
    await act(async () => fold().click());
    expect(fold().getAttribute('aria-expanded')).toBe('false');
    expect(host.querySelector('.cm-content')!.textContent).not.toContain('const x = 1;');
    await act(async () => fold().click());
    expect(fold().getAttribute('aria-expanded')).toBe('true');
    expect(view!.state.doc.toString()).toBe(content);

    // Code block keeps Read-mode styling even when cursor is placed inside it.
    const codeLinePos = view!.state.doc.line(14).from + 2;
    await act(async () => { view!.dispatch({ selection: { anchor: codeLinePos } }); });
    const codeLines = [...host.querySelectorAll<HTMLElement>('.cm-live-codeblock-line')];
    expect(codeLines.length).toBeGreaterThanOrEqual(3);
    expect(codeLines.some(el => el.textContent === 'const x = 1;')).toBe(true);
    expect(getComputedStyle(codeLines[1]).fontSize).toBe('0.9em');

    // Interactive atomicRanges skips hidden markdown syntax like '# ' so cursor stays visible on text.
    const atomicSets = view!.state.facet(EditorView.atomicRanges).map(fn => fn(view!));
    const atomicRanges: Array<[number, number]> = [];
    for (const set of atomicSets) {
      set.between(0, view!.state.doc.length, (from, to) => { atomicRanges.push([from, to]); });
    }
    expect(atomicRanges.some(([from, to]) => from === 0 && to === 2)).toBe(true);
    expect(css).not.toMatch(/\.cm-live-(?:list-line|task-line|list-first|list-last|blockquote-first|blockquote-last|codeblock-last|image-line)\s*\{[^}]*margin-(?:top|bottom|block):\s+(?!0\b)/);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    style.remove();
  }
});

it('does not jump cursor back to 0 when content updates after user typing starts on an empty note', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let view: EditorView | null = null;
  const props = {
    tabs: [{ id: 'empty', path: 'empty.md', name: 'Empty', isModified: false }],
    activeTabId: 'empty',
    documentPath: 'empty.md',
    viewMode: 'editor' as const,
    getViewState: () => ({ cursor: 0, scroll: 0 }),
    onAdjustFontSize: vi.fn(),
    onTabSelect: vi.fn(),
    onTabClose: vi.fn(),
    onContentChange: vi.fn(),
    onViewModeChange: vi.fn(),
    onLinkClick: vi.fn(),
    onEditorViewReady: (current: EditorView | null) => { view = current; },
  };
  try {
    await act(async () => root.render(React.createElement(Editor, { ...props, content: '' })));
    await act(async () => {
      view!.dispatch({
        changes: { from: 0, to: 0, insert: 'Hello' },
        selection: { anchor: 5 },
      });
    });
    expect(view!.state.selection.main.head).toBe(5);
    await act(async () => root.render(React.createElement(Editor, { ...props, content: 'Hello' })));
    expect(view!.state.selection.main.head).toBe(5);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it('maps existing inline formatting for plain prefix and trailing edits and restores caret buffers on selection', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const content = 'Title\n\nSome text with **bold** and [[Note]] links.';
  let view: EditorView | null = null;
  const mark = vi.spyOn(Decoration, 'mark');
  try {
    await act(async () => root.render(React.createElement(Editor, {
      tabs: [{ id: 'mapped', path: 'mapped.md', name: 'Mapped', isModified: false }],
      activeTabId: 'mapped', documentPath: 'mapped.md', content, viewMode: 'editor',
      onAdjustFontSize: vi.fn(), onTabSelect: vi.fn(), onTabClose: vi.fn(),
      onContentChange: vi.fn(), onViewModeChange: vi.fn(), onLinkClick: vi.fn(),
      onEditorViewReady: (current: EditorView | null) => { view = current; },
    })));
    const editor = view! as EditorView;
    const buffer = () => host.querySelector('.cm-live-paragraph-line .cm-live-hidden-mark + .cm-widgetBuffer')!;
    expect(getComputedStyle(buffer()).display).toBe('none');
    const pos = content.indexOf('text') + 2;
    act(() => editor.dispatch({ selection: { anchor: pos } }));
    expect(getComputedStyle(buffer()).display).not.toBe('none');
    mark.mockClear();
    act(() => editor.dispatch({ ...editor.state.replaceSelection('a'), userEvent: 'input.type' }));
    expect(mark.mock.calls.some(([spec]) => spec?.class === 'cm-live-strong')).toBe(false);
    const bold = host.querySelector('.cm-live-strong')!;
    expect(editor.posAtDOM(bold)).toBe(content.indexOf('bold') + 1);
    expect(editor.posAtDOM(host.querySelector('.cm-live-wikilink')!)).toBe(content.indexOf('Note') + 1);
    act(() => editor.dispatch({ changes: { from: pos, to: pos + 1 }, userEvent: 'delete.backward' }));
    expect(editor.posAtDOM(host.querySelector('.cm-live-strong')!)).toBe(content.indexOf('bold'));
    expect(editor.state.doc.toString()).toBe(content);
    act(() => editor.dispatch({ selection: { anchor: content.length } }));
    mark.mockClear();
    act(() => {
      for (const ch of ' More words') {
        editor.dispatch({ ...editor.state.replaceSelection(ch), userEvent: 'input.type' });
      }
      editor.dispatch({ changes: { from: content.length, to: editor.state.doc.length }, userEvent: 'delete.backward' });
    });
    expect(mark.mock.calls.some(([spec]) => spec?.class === 'cm-live-strong')).toBe(false);
    expect(editor.state.doc.toString()).toBe(content);
    expect(editor.posAtDOM(host.querySelector('.cm-live-wikilink')!)).toBe(content.indexOf('Note'));
    act(() => editor.dispatch({ selection: { anchor: pos } }));
    act(() => editor.dispatch({ ...editor.state.replaceSelection('**new**'), userEvent: 'input.type' }));
    expect([...host.querySelectorAll('.cm-live-strong')].map(node => node.textContent)).toEqual(['new', 'bold']);
  } finally {
    mark.mockRestore();
    await act(async () => root.unmount());
    host.remove();
  }
});

it('leaves Ctrl/Cmd+Shift+F to vault search and keeps Ctrl+F local', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(React.createElement(Editor, {
      tabs: [{ id: 'find', path: 'note.md', name: 'Note', isModified: false }],
      activeTabId: 'find', documentPath: 'note.md', content: 'Find me', viewMode: 'editor',
      onAdjustFontSize: vi.fn(), onTabSelect: vi.fn(), onTabClose: vi.fn(),
      onContentChange: vi.fn(), onViewModeChange: vi.fn(), onLinkClick: vi.fn(),
    })));
    const press = (modifiers: KeyboardEventInit) => act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', bubbles: true, ...modifiers }));
    });
    press({ ctrlKey: true, shiftKey: true });
    press({ metaKey: true, shiftKey: true });
    expect(host.querySelector('input[placeholder="Find"]')).toBeNull();
    press({ ctrlKey: true });
    expect(host.querySelector('input[placeholder="Find"]')).not.toBeNull();
  } finally { act(() => root.unmount()); host.remove(); }
});
