// @vitest-environment jsdom
import { EditorView } from '@codemirror/view';
import { expect, it, vi } from 'vitest';
import { headingFold } from '../src/utils/headingFold';

Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();

it('keeps a collapsed section anchored after text is inserted above it and expands its placeholder', () => {
  const host = document.createElement('div'); document.body.append(host);
  const content = '# First\nhidden body\n# Second\nvisible body';
  const view = new EditorView({ parent: host, doc: content, extensions: headingFold() });
  try {
    const marker = host.querySelector<HTMLElement>('.cm-foldGutter .fold-marker')!;
    expect(marker).not.toBeNull();
    marker.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
    expect(host.querySelector('.fold-placeholder')).not.toBeNull();
    expect(view.contentDOM.textContent).not.toContain('hidden body');
    view.dispatch({ changes: { from: 0, insert: 'Introduction\n' } });
    expect(view.contentDOM.textContent).toContain('First');
    expect(view.contentDOM.textContent).not.toContain('hidden body');
    const placeholder = host.querySelector<HTMLElement>('[aria-label="Expand folded section"]')!;
    expect(placeholder).not.toBeNull();
    placeholder.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(host.querySelector('.fold-placeholder')).toBeNull();
    expect(view.contentDOM.textContent).toContain('hidden body');
    expect(view.state.doc.toString()).toBe('Introduction\n' + content);
  } finally { view.destroy(); host.remove(); }
});

it('updates visible fold markers without reading every line on each edit', () => {
  const host = document.createElement('div');
  document.body.append(host);
  const view = new EditorView({ parent: host, doc: 'Title\nbody\n'.repeat(5000), extensions: headingFold() });
  try {
    const prototype = Object.getPrototypeOf(view.state.doc);
    const line = vi.spyOn(prototype, 'line');
    view.dispatch({ changes: { from: 0, insert: '# ' } });
    expect(host.querySelector('.fold-marker')).not.toBeNull();
    expect(line.mock.calls.length).toBeLessThan(500);
    view.dispatch({ changes: { from: 0, to: 2 } });
    expect(host.querySelector('.fold-marker')).toBeNull();
  } finally { vi.restoreAllMocks(); view.destroy(); host.remove(); }
});
