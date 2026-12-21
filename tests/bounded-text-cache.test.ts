import { expect, it } from 'vitest';
import { BoundedTextCache } from '../src/utils/boundedTextCache';

it('evicts the least recently used text by bytes even below the entry limit', () => {
  const cache = new BoundedTextCache({ maxBytes: 16, maxEntries: 32 });
  cache.set('a', 'aaaa'); cache.set('b', 'bbbb');
  expect(cache.get('a')).toBe('aaaa');
  cache.set('c', 'cccc');
  expect([...cache.keys()]).toEqual(['a', 'c']);
  expect(cache.retainedBytes).toBe(16);
});

it('counts replacements, removals, empty strings and clearing correctly', () => {
  const cache = new BoundedTextCache({ maxBytes: 16, maxEntries: 2 });
  cache.set('a', 'aaaa'); cache.set('a', 'a'); cache.set('empty', '');
  expect(cache.retainedBytes).toBe(2);
  cache.delete('a'); cache.delete('a');
  expect(cache.retainedBytes).toBe(0);
  cache.set('b', 'b'); cache.set('c', 'c');
  expect(cache.has('empty')).toBe(false);
  cache.clear();
  expect(cache.size).toBe(0); expect(cache.retainedBytes).toBe(0);
});

it('protects unsaved edits even when they exceed the text budget', () => {
  const unsaved = new Set(['dirty']);
  const cache = new BoundedTextCache({ maxBytes: 8, maxEntries: 2, protect: path => unsaved.has(path) });
  cache.set('dirty', 'unsaved edit'); cache.set('clean', 'clean'); cache.set('next', 'next');
  expect(cache.get('dirty')).toBe('unsaved edit');
  expect(cache.has('clean')).toBe(false);
  unsaved.clear();
  cache.set('last', 'last');
  expect(cache.has('dirty')).toBe(false);
  expect(cache.retainedBytes).toBe(8);
});

it('allows the latest oversized note, then releases it once another note is cached', () => {
  const cache = new BoundedTextCache({ maxBytes: 8, maxEntries: 2 });
  cache.set('big', 'a large note');
  expect(cache.get('big')).toBe('a large note');
  cache.set('small', 'ok');
  expect(cache.has('big')).toBe(false);
  expect(cache.retainedBytes).toBe(4);
});
