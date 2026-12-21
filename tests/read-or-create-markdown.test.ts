import { expect, it, vi } from 'vitest';
import { readOrCreateMarkdown } from '../src/utils/readOrCreateMarkdown';

it('reads an existing note even if the plugin index does not know about it', async () => {
  const store = { fileExists: vi.fn(async () => true), readFile: vi.fn(async () => '# Existing content'), createFile: vi.fn(async () => {}) };
  await expect(readOrCreateMarkdown(store, 'existing.md', false, '# Placeholder')).resolves.toEqual({ content: '# Existing content', created: false });
  expect(store.createFile).not.toHaveBeenCalled();
});

it('reads the actual result if another writer creates the note during creation', async () => {
  const store = { fileExists: vi.fn(async () => false), readFile: vi.fn(async () => '# External content'), createFile: vi.fn(async () => {}) };
  await expect(readOrCreateMarkdown(store, 'new.md', false, '# Placeholder')).resolves.toEqual({ content: '# External content', created: true });
});
