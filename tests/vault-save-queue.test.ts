import { expect, it, vi } from 'vitest';
import { createVaultSaveQueue } from '../src/utils/vaultSaveQueue';

it('keeps same-note writes ordered while another note can save independently', async () => {
  let finish!: () => void;
  const write = vi.fn(async (_vault: string, path: string, content: string) => {
    if (path === 'note.md' && content === 'old') await new Promise<void>(resolve => { finish = resolve; });
  });
  const save = createVaultSaveQueue(write);
  const first = save('/a', 'note.md', 'old');
  const second = save('/a', 'note.md', 'new');
  await save('/a', 'other.md', 'independent');
  expect(write.mock.calls.map(call => call[2])).toEqual(['old', 'independent']);
  finish();
  await Promise.all([first, second]);
  expect(write.mock.calls.map(call => call[2])).toEqual(['old', 'independent', 'new']);
});

it('captures each vault at enqueue time and continues after a failed save', async () => {
  let fail!: (error: Error) => void;
  const write = vi.fn(async (_vault: string, _path: string, _content: string) => {});
  write.mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }));
  const save = createVaultSaveQueue(write);
  const first = save('/a', 'note.md', 'failing');
  const rejected = expect(first).rejects.toThrow('full');
  const retry = save('/a', 'note.md', 'retry');
  await save('/b', 'note.md', 'other vault');
  fail(new Error('disk full'));
  await rejected;
  await retry;
  expect(write.mock.calls).toEqual([
    ['/a', 'note.md', 'failing'], ['/b', 'note.md', 'other vault'], ['/a', 'note.md', 'retry'],
  ]);
});
