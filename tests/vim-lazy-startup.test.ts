// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import type { EditorView } from '@codemirror/view';

const runtime = vi.hoisted(() => ({ imports: 0, toggle: vi.fn() }));
vi.mock('../src/editor/vimRuntime', () => { runtime.imports++; return { toggleVimMode: runtime.toggle }; });
import { toggleVimMode } from '../src/editor/vimExtension';

it('leaves the Vim runtime unloaded for normal editing and honors a disable while enabling is pending', async () => {
  const dom = document.createElement('div'); document.body.append(dom);
  const view = { dom, dispatch: vi.fn() } as unknown as EditorView;
  try {
    await toggleVimMode(view, false);
    expect(runtime.imports).toBe(0);
    const enabling = toggleVimMode(view, true);
    await toggleVimMode(view, false);
    await enabling;
    expect(runtime.toggle).not.toHaveBeenCalled();
    await toggleVimMode(view, true);
    expect(runtime.toggle).toHaveBeenCalledExactlyOnceWith(view, true);
    runtime.toggle.mockClear();
    dom.remove();
    await toggleVimMode(view, true);
    expect(runtime.toggle).not.toHaveBeenCalled();
  } finally { dom.remove(); }
});
