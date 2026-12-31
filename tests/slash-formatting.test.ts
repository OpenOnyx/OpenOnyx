// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { EditorState } from '@codemirror/state';
import { CompletionContext } from '@codemirror/autocomplete';
import { markdown } from '@codemirror/lang-markdown';
import { formatSlashCompletion } from '../src/editor/formatSlashCompletion';

const complete = (doc: string) => formatSlashCompletion(new CompletionContext(EditorState.create({ doc, extensions: [markdown()] }), doc.length, false));
describe('format insertion slash menu', () => {
  it('offers block insertion commands and filters the query', async () => {
    const result = await complete('/hea');
    expect(result?.options.map(option => option.label)).toEqual(['Heading 1', 'Heading 2', 'Heading 3']);
    expect((await complete('/'))?.options.map(option => option.label)).toContain('Code block');
  });
  it('does not offer insertion commands inside fenced code or ordinary prose', async () => {
    expect(await complete('```\n/hea')).toBeNull();
    expect(await complete('A sentence /hea')).toBeNull();
  });
  it('removes the slash query and dispatches the existing active-editor command', async () => {
    const result = await complete('/table');
    const dispatch = vi.fn(); const focus = vi.fn();
    const listener = vi.fn(); document.addEventListener('editor:format', listener);
    const option = result!.options[0];
    (option.apply as Function)({ dispatch, focus }, option, 0, 6);
    expect(dispatch).toHaveBeenCalledWith({ changes: { from: 0, to: 6, insert: '' }, selection: { anchor: 0 } });
    expect(listener.mock.calls[0][0].detail.command).toBe('table');
    document.removeEventListener('editor:format', listener);
  });
});

it.each([
  ['todo', 'Task list', 'task-list'],
  ['callout', 'Callout', 'callout'],
  ['latex', 'Equation', 'equation'],
  ['mermaid', 'Diagram', 'diagram'],
  ['photo', 'Image', 'image'],
])('filters /%s, preserves indentation and dispatches %s', async (query, label, command) => {
  const source = '  /' + query;
  const result = (await complete(source))!;
  expect(result.from).toBe(2);
  const option = result.options[0];
  expect(option.label).toBe(label);
  const dispatch = vi.fn();
  const listener = vi.fn();
  document.addEventListener('editor:format', listener, { once: true });
  (option.apply as Function)({ dispatch, focus: vi.fn() }, option, 2, source.length);
  expect(dispatch.mock.calls[0][0].changes).toEqual({ from: 2, to: source.length, insert: '' });
  expect(listener.mock.calls[0][0].detail.command).toBe(command);
});

it('does not start slash completion at the end of a long line or in a read-only note', async () => {
  expect(await complete('x'.repeat(50) + ' '.repeat(240) + '/table')).toBeNull();
  const state = EditorState.create({ doc: '/', extensions: [EditorState.readOnly.of(true)] });
  expect(await formatSlashCompletion(new CompletionContext(state, 1, false))).toBeNull();
});
