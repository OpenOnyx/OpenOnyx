// @vitest-environment jsdom
import { createHash } from 'node:crypto';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { redo, undo } from '@codemirror/commands';
import type { EditorView } from '@codemirror/view';
import { expect, it, vi } from 'vitest';
import { Editor } from '../src/components/editor/Editor';
import { BoundedTextCache, NoteSnapshot } from '../src/utils/boundedTextCache';
import { sourceString } from '../src/utils/sourceFormat';

it('keeps selection and histories local and rejects incompatible cached views', async () => {
  // JSDOM has no layout. Exercise state and selection, never pixel geometry.
  const range = Range.prototype;
  const layout = ['getClientRects', 'getBoundingClientRect'].filter(key => !(key in range));
  for (const key of layout) Object.defineProperty(range, key, {
    configurable: true, value: () => key === 'getClientRects' ? [] : new DOMRect(),
  });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let current: EditorView | null = null;
  const view = () => current!;
  const tabs = ['a','b'].map(id => ({id,name:id,path:id+'.md',isModified:false}));
  const cache = new BoundedTextCache({maxEntries: 2, maxBytes: 4096});
  const original = '\uFEFFa\r\nb\nc\r';
  const external = 'a\nb\rc\r\n';
  cache.set('a.md', original).set('b.md','b');
  let settings = {};
  const props = {
    tabs, viewMode: 'editor' as const, onAdjustFontSize:vi.fn(), onTabSelect:vi.fn(),
    onTabClose:vi.fn(), onContentChange:vi.fn(), onViewModeChange:vi.fn(),
    onLinkClick:vi.fn(), onEditorViewReady:(v:EditorView|null)=>{current=v;},
  };
  async function show(id:string, content:string, readOnly=false) {
    await act(async () => root.render(React.createElement(Editor, {
      ...props, activeTabId:id, settings, content, readOnly,
      sourceCache: cache,
    })));
    exact(content);
  }
  function exact(text:string) {
    const actual = NoteSnapshot.fromState(view().state).toString();
    expect(Buffer.from(actual)).toEqual(Buffer.from(text));
    const hash = (s:string)=>createHash('sha256').update(s).digest('hex');
    expect(hash(actual)).toBe(hash(text));
  }
  try {
    await show('a', original);
    const first = view();
    act(()=>first.dispatch({selection:{anchor:3,head:1}}));
    await show('b','b');
    await show('a',original);
    expect(view()).toBe(first);
    expect(view().state.selection.main).toMatchObject({anchor:3,head:1});
    act(()=>first.dispatch({changes:{from:1,to:2,insert:'Ω'}}));
    const changed = '\uFEFFaΩb\nc\r';
    exact(changed);
    cache.set('a.md', NoteSnapshot.fromState(first.state));
    await show('b','b');
    await show('a',changed);
    expect(view()).toBe(first);
    act(()=>{expect(undo(first)).toBe(true);});
    exact(original);
    act(()=>{expect(redo(first)).toBe(true);});
    exact(changed);
    act(()=>{expect(undo(first)).toBe(true);});
    await show('b','b');
    await show('a',external);
    const second = view();
    expect(second).not.toBe(first);
    expect(sourceString(first.state)).toBe(original);
    cache.set('a.md',external);
    await show('b','b');
    await show('a',external,true);
    expect(view()).not.toBe(second);
    const third = view();
    await show('b','b');
    settings = {...settings};
    await show('a',external,true);
    expect(view()).not.toBe(third);

    // A temporary settings identity change clears views but retains the
    // matching state, including history. A plugin reload clears both.
    await show('b', 'b');
    await show('a', external);
    const saved = view();
    act(()=>saved.dispatch({changes:{from:0,insert:'Z'}}));
    const withEdit = 'Z'+external;
    cache.set('a.md', withEdit);
    await show('b','b');
    const compatible = settings;
    settings = {...settings};
    await show('b','b');
    settings = compatible;
    await show('a',withEdit);
    expect(view()).not.toBe(saved);
    act(()=>{expect(undo(view())).toBe(true);});
    exact(external);
    act(()=>{expect(redo(view())).toBe(true);});
    exact(withEdit);
    await show('b','b');
    act(()=>{window.dispatchEvent(new Event('obsidian:editor-extensions-changed'));});
    await show('a',withEdit);
    act(()=>{expect(undo(view())).toBe(false);});
    exact(withEdit);
  } finally {
    await act(async()=>root.unmount());
    host.remove();
    for (const key of layout) Reflect.deleteProperty(range, key);
  }
});
