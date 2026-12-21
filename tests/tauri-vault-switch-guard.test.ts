// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { getAPI } from '../src/utils/api';

afterEach(() => { delete (window as any).electronAPI; delete (window as any).__oo_vault_path; });

it('does not write to a new vault when the vault changes during an existence check', async () => {
  let complete!: (exists: boolean) => void;
  const writeFile = vi.fn(async () => {});
  (window as any).__oo_vault_path = '/old';
  (window as any).electronAPI = { fileExists: () => new Promise<boolean>((resolve) => { complete = resolve; }), writeFile };
  const pending = getAPI().writeFile('note.md', 'old content');
  (window as any).__oo_vault_path = '/new';
  complete(true);
  await expect(pending).rejects.toThrow('Vault changed before file save');
  expect(writeFile).not.toHaveBeenCalled();
});
