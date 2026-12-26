import { DraftStatus } from '../src/context/DraftStatus';
import { createHash } from 'node:crypto';
import { EditorState, type Transaction } from '@codemirror/state';
import { expect, test } from 'vitest';
import { sourceDocument, sourceString, replaceSource } from '../src/utils/sourceFormat';
import { NoteSnapshot, BoundedTextCache, NoteTextRef } from '../src/utils/boundedTextCache';
import { history, undo, redo } from '@codemirror/commands';
import { createVaultSaveQueue } from '../src/utils/vaultSaveQueue';

function exact(actual: string, expected: string) {
  const hash = (value: string) => createHash('sha256').update(value).digest('hex');
  expect(hash(actual)).toBe(hash(expected));
  expect(Buffer.from(actual).equals(Buffer.from(expected))).toBe(true);
}

test('autosave and reversal preserve all 1760 CRLF separators', () => {
  const source = Array.from({ length: 1761 }, (_, i) => 'café 中文 ' + i).join('\r\n');
  const loaded = load(source);
  const edited = loaded.update({ changes: { from: 0, insert: 'Ω' } }).state;
  exact(NoteSnapshot.fromState(edited).toString(), 'Ω' + source);
  const restored = edited.update({ changes: { from: 0, to: 1 } }).state;
  exact(NoteSnapshot.fromState(restored).toString(), source);
});

function load(source: string) {
  const { doc, extension } = sourceDocument(source);
  return EditorState.create({ doc, extensions: [extension, history()] });
}


const samples = ['', 'no terminator', '\n', '\r\n', 'a\rb\r', 'a\nb\n', 'a\r\nb\r\n',
  'a\r\nb\nc\rd', 'a\nb\r\nc\n', '\uFEFF', '\uFEFF👩🏽‍💻\r\nनमस्ते\ncafé\r'];

test.each(samples)('load, edit, cache, save and reopen %j', source => {
  const original = load(source);
  exact(sourceString(original), source);
  const end = original.doc.length;
  const first = original.update({ changes: { from: end, insert: '👩🏽‍💻' } }).state;
  const draft = NoteSnapshot.fromState(first);
  const cache = new BoundedTextCache({ maxEntries: 2, maxBytes: 4000 });
  cache.set('note', draft);
  const latest = first.update({ changes: { from: end, to: first.doc.length } }).state;
  const manual = new NoteTextRef();
  manual.current = NoteSnapshot.fromState(latest);
  exact(manual.current, source);
  exact(cache.get('note')!, source + '👩🏽‍💻');
  exact(sourceString(load(manual.current)), source);
  cache.delete('note');
  expect(cache.retainedBytes).toBe(0);
});

test.each(['\n', '\r\n', '\r'])('new lines inherit the first separator %j', sep => {
  const state = load('a'+sep+'b'+sep+'c');
  const pasted = state.update({changes: {from: 1, insert: 'X\nY\r\nZ'}}).state;
  exact(sourceString(pasted), ['aX','Y','Z','b','c'].join(sep));
  const erased = pasted.update({changes:{from:2,to:3}}).state;
  exact(sourceString(erased), ['aXY','Z','b','c'].join(sep));
});

test('disjoint edits splice only the affected separators and support undo and redo', () => {
  const source = 'a\r\nb\nc\rd\ne';
  let state = load(source);
  const target = {get state() { return state; }, dispatch(tr: Transaction) { state = tr.state; }};
  state = state.update({changes:[{from:0,to:2,insert:'Ω\nΣ\n'},{from:5,to:6,insert:'X'}]}).state;
  const changed = 'Ω\r\nΣ\r\nb\ncXd\ne';
  exact(sourceString(state),changed);
  expect(undo(target)).toBe(true);
  exact(sourceString(state),source);
  expect(redo(target)).toBe(true);
  exact(sourceString(state),changed);
});

test('joined backspaces restore exact mixed sequences including the final newline', () => {
  const source = 'a\r\nb\nc\r';
  let state = load(source);
  const target = {get state() { return state; }, dispatch(tr: Transaction) { state = tr.state; }};
  for (let i=0;i<4;i++) state = state.update({changes:{from:state.doc.length-1,to:state.doc.length},userEvent:'delete.backward'}).state;
  exact(sourceString(state),'a\r\n');
  expect(undo(target)).toBe(true);
  exact(sourceString(state),source);
  expect(redo(target)).toBe(true);
  exact(sourceString(state),'a\r\n');
});

test('external reload changes only the destination pane, including identical logical text', () => {
  const original = load('a\r\nb\nc');
  const pending = NoteSnapshot.fromState(original);
  const other = original.update(replaceSource(original,'a\nb\r\nc')).state;
  const swapped = other.update(replaceSource(other,'\uFEFFz\r\n')).state;
  exact(sourceString(other),'a\nb\r\nc');
  exact(sourceString(swapped),'\uFEFFz\r\n');
  exact(pending.toString(),'a\r\nb\nc');
});

test('failed writes and same-path switches retain their original immutable revision', async () => {
  const values: string[] = [];
  let fail!: () => void;
  const queue = createVaultSaveQueue<NoteSnapshot>(async (vault, path, snapshot) => {
    if (!values.length) {
      values.push('pending');
      await new Promise<void>((_, reject) => { fail = () => reject(new Error('full')); });
    }
    values.push(vault + path + snapshot.toString());
  });
  const old = load('a\nb\r\n');
  const draft = NoteSnapshot.fromState(old.update({changes:{from:0,insert:'Ω'}}).state);
  const failed = expect(queue('A','note',draft)).rejects.toThrow('full');
  const retry = queue('A','note',draft);
  await queue('B','note',NoteSnapshot.fromState(load('x\r')));
  fail();
  await Promise.all([failed,retry]);
  exact(values[1],'Bnotex\r');
  exact(values[2],'AnoteΩa\nb\r\n');
});

test.each(samples)('stale completion cannot displace a recoverable draft %j', source => {
  const drafts = new DraftStatus();
  const original = load(source);
  const first = NoteSnapshot.fromState(original);
  const edited = original.update({changes:{from:original.doc.length,insert:'Ω'}}).state;
  const latest = NoteSnapshot.fromState(edited);
  drafts.edit('note', first);
  drafts.edit('note', latest);
  drafts.saved('note', first);
  drafts.retain([{ id:'note' }]);
  const reopened = load(drafts.get('note')!.toString());
  exact(sourceString(reopened), source+'Ω');
  drafts.saved('note', latest);
  expect(drafts.get('note')).toBeUndefined();
});

test.each(samples)('same-path A → B → A survives eviction and retry %j', async source => {
  const path = '中文/👩🏽‍💻.md';
  const other = '\uFEFFother\r\n';
  const committed = new Map([['A', source], ['B', other]]);
  const cache = new BoundedTextCache({ maxEntries: 1, maxBytes: 4096 });
  const disk = (vault: string) => load(committed.get(vault)!);
  const first = disk('A');
  const secondPane = disk('A');
  const edited = first.update({ changes: { from: first.doc.length, insert: 'Ω' } }).state;
  const pending = NoteSnapshot.fromState(edited);
  let fail = true;
  const save = createVaultSaveQueue<NoteSnapshot>(async (vault, key, snapshot) => {
    expect(key).toBe(path);
    if (fail) {
      fail = false;
      throw new Error('simulated failure');
    }
    committed.set(vault, snapshot.toString());
  });
  cache.set('A', pending);
  await expect(save('A', path, pending)).rejects.toThrow('simulated failure');
  exact(cache.get('A')!, source + 'Ω');
  cache.set('B', NoteSnapshot.fromState(disk('B')));
  expect(cache.has('A')).toBe(false);
  exact(cache.get('B')!, other);
  exact(sourceString(secondPane), source);
  exact(sourceString(disk('A')), source);
  await save('A', path, pending);
  exact(sourceString(disk('A')), source + 'Ω');
  exact(sourceString(disk('B')), other);
});
