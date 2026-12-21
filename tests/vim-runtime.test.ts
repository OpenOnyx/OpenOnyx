// @vitest-environment jsdom
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { expect, it, vi } from 'vitest';
import { toggleVimMode, vimCompartment } from '../src/editor/vimExtension';

Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();

it('loads real Vim editing and save commands on demand, then returns to normal editing', async () => {
  const host = document.createElement('div'); document.body.append(host);
  const view = new EditorView({ parent: host, state: EditorState.create({ doc: 'alpha beta', extensions: [vimCompartment.of([])] }) });
  const save = vi.fn(); window.addEventListener('oo:save', save);
  try {
    await toggleVimMode(view, true);
    const { Vim, getCM } = await import('@replit/codemirror-vim');
    const cm = getCM(view)!;
    expect(cm).toBeDefined();
    Vim.handleKey(cm, 'x');
    expect(view.state.doc.toString()).toBe('lpha beta');
    Vim.handleEx(cm, 'w');
    expect(save).toHaveBeenCalledOnce();
    await toggleVimMode(view, false);
    view.dispatch({ changes: { from: 0, insert: 'A' } });
    expect(view.state.doc.toString()).toBe('Alpha beta');
  } finally {
    window.removeEventListener('oo:save', save); view.destroy(); host.remove();
  }
});
