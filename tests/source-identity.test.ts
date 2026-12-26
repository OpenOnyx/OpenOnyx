import { createHash } from 'node:crypto';
import { EditorState } from '@codemirror/state';
import { expect, it, vi } from 'vitest';
import { BoundedTextCache, NoteSnapshot } from '../src/utils/boundedTextCache';
import { replaceSource, sourceDocument, sourceString, sourceValue } from '../src/utils/sourceFormat';

const name = 'same.md';
const cache = () => new BoundedTextCache({ maxBytes: 4096, maxEntries: 2 });
function load(text: string) {
  const { doc, extension } = sourceDocument(text);
  return EditorState.create({ doc, extensions: extension });
}
function exact(actual: string, expected: string) {
  expect(Buffer.from(actual)).toEqual(Buffer.from(expected));
  const hash = (s: string) => createHash('sha256').update(s).digest('hex');
  expect(hash(actual)).toBe(hash(expected));
}

for (const source of ['', '\uFEFF', 'a\nb', 'a\rb', 'a\r\nb', 'a\r\nb\nc\r', '\uFEFFa\r\n👩🏽‍💻é\n', 'a\nb\n']) {
  it('requires exact source on load and replacement '+JSON.stringify(source), () => {
    const owner = cache().set(name, source);
    const state = load(source);
    expect(owner.matchesSource(name, state, source)).toBe(true);
    owner.confirm(name, source);
    expect(owner.matchesSource(name, state, source)).toBe(true);
    exact(owner.get(name)!, source);
    exact(NoteSnapshot.fromState(state).toString(), source);
    const selected = state.update({selection: { anchor: state.doc.length }}).state;
    expect(owner.matchesSource(name, selected, source)).toBe(true);
    const changed = selected.update({changes: {from: 0, insert: 'Ω'}}).state;
    expect(sourceValue(changed)).toBe(sourceValue(state));
    expect(owner.matchesSource(name, changed, source)).toBe(false);
    const next = source.startsWith('\uFEFF') ? source.slice(1) : '\uFEFF'+source;
    expect(owner.matchesSource(name, state, next)).toBe(false);
    const remote = selected.update(replaceSource(selected, next)).state;
    expect(owner.matchesSource(name, remote, source)).toBe(false);
    owner.set(name, next);
    expect(owner.matchesSource(name, remote, next)).toBe(true);
    exact(sourceString(remote), next);
    exact(owner.get(name)!, next);
  });
}

it('cannot reuse the same Text with a different physical format', () => {
  for (const pair of [['a\nb','a\r\nb'],['a\rb','a\nb'],['a\r\nb\r\nc','a\r\nb\nc'],['','\uFEFF']]) {
    const [before, after] = pair;
    const owner = cache().set(name, before);
    const original = load(before);
    expect(owner.matchesSource(name, original, before)).toBe(true);
    const alternate = EditorState.create({doc: original.doc, extensions: sourceDocument(after).extension});
    expect(alternate.doc).toBe(original.doc);
    expect(owner.matchesSource(name, alternate, before)).toBe(false);
    exact(sourceString(alternate), after);
  }
});

it('avoids repeat joins only for a proven pair within its current bounded entry', () => {
  const source = 'one\r\ntwo';
  const state = load(source);
  const spy = vi.spyOn(state.doc, 'sliceString');
  try {
    const a = cache().set(name, source);
    const check = (owner: BoundedTextCache, joins: number) => {
      spy.mockClear();
      expect(owner.matchesSource(name, state, source)).toBe(true);
      expect(spy).toHaveBeenCalledTimes(joins);
    };
    check(a, 1);
    a.confirm(name, source);
    check(a, 0);
    check(cache().set(name, source), 1);
    check(a.set(name, source), 1);
    check(a.set(name, NoteSnapshot.fromState(state)), 1);
    check(a, 1);
    a.set(name, source);
    check(a, 1);
    a.set('b', 'b').set('c','c');
    expect(a.has(name)).toBe(false);
    check(a, 1);
    expect(a.has(name)).toBe(false);
    a.clear();
    check(a.set(name, source), 1);
    a.confirm(name, 'changed');
    expect(a.get(name)).toBe('changed');
    expect(a.matchesSource(name, state, 'changed')).toBe(false);
  } finally { spy.mockRestore(); }
});
