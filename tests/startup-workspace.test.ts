import { expect, it, vi } from 'vitest';
import { readStartupWorkspace, type StartupWorkspace } from '../src/utils/startupWorkspace';

const workspace: StartupWorkspace = { paneTree: { type: 'leaf', id: 'leaf', tabs: [], activeTabId: null }, activeTabId: null, focusedLeafId: 'leaf' };
function options() {
  return { getVaultPath: vi.fn(async () => '/vault'), readWorkspace: vi.fn(async () => workspace),
    readNote: vi.fn(async (path: string) => `Content: ${path}`), activePaths: () => ['a.md', 'b.md', 'a.md'],
    restoreNotes: true, isCurrent: vi.fn(() => true) };
}

it('preloads only visible notes once and returns the saved layout without a tree scan', async () => {
  const input = options();
  const result = await readStartupWorkspace(input);
  expect(result?.workspace).toBe(workspace);
  expect(result?.contents).toEqual(new Map([['a.md', 'Content: a.md'], ['b.md', 'Content: b.md']]));
  expect(input.readNote).toHaveBeenCalledTimes(2);
  expect(input.getVaultPath).toHaveBeenCalledTimes(1);
});

it('honors the new-tab preference and leaves missing note handling to the editor', async () => {
  const input = options(); input.restoreNotes = false;
  expect((await readStartupWorkspace(input))?.workspace).toBeNull();
  expect(input.readWorkspace).not.toHaveBeenCalled();
  expect(input.readNote).not.toHaveBeenCalled();
  input.restoreNotes = true; input.readNote.mockRejectedValue(new Error('Missing'));
  expect((await readStartupWorkspace(input))?.contents.size).toBe(0);
});

it('discards pending startup data when another vault is selected', async () => {
  const input = options();
  let finish!: (text: string) => void;
  input.readNote.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  input.activePaths = () => ['a.md'];
  const loading = readStartupWorkspace(input);
  await vi.waitFor(() => expect(input.readNote).toHaveBeenCalledOnce());
  input.isCurrent.mockReturnValue(false);
  finish('Old vault text');
  expect(await loading).toBeNull();
});

it('opens the vault with a fresh layout when saved workspace data is unreadable', async () => {
  const input = options();
  input.readWorkspace.mockRejectedValueOnce(new Error('Damaged JSON'));
  expect(await readStartupWorkspace(input)).toMatchObject({ vault: '/vault', workspace: null });
  input.activePaths = () => { throw new Error('Invalid pane tree'); };
  expect(await readStartupWorkspace(input)).toMatchObject({ vault: '/vault', workspace: null });
  expect(input.readNote).not.toHaveBeenCalled();
});
