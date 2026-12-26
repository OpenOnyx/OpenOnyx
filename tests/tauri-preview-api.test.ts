import { beforeEach, expect, it, vi } from 'vitest';

const core = vi.hoisted(() => ({
  getVaultPath: vi.fn(async () => null),
  getFileTree: vi.fn(async () => [
    { path: 'A.md', name: 'A.md', isDirectory: false },
    { path: 'folder', name: 'folder', isDirectory: true, children: [{ path: 'folder/B.md', name: 'B.md', isDirectory: false }] },
  ]),
  readFile: vi.fn(async (path: string) => path === 'A.md' ? '# A\n[[B]] #tag' : '# B\nexample body'),
  fileExists: vi.fn(async () => false),
  createFile: vi.fn(async () => {}),
  writeFile: vi.fn(async () => {}),
  trashFile: vi.fn(async () => {}),
}));
const selectImportFiles = vi.hoisted(() => vi.fn(async () => ['/tmp/paper.pdf']));
const invoke = vi.hoisted(() => vi.fn(async () => undefined));
const listen = vi.hoisted(() => vi.fn(async () => () => {}));
vi.mock('@tauri-apps/api/core', () => ({ invoke }));
vi.mock('@tauri-apps/api/event', () => ({ listen }));
vi.mock('../src/desktop/tauri-core-api', () => ({ createTauriCoreApi: () => core }));
vi.mock('../src/desktop/tauri-vault', () => ({ tauriVault: { selectImportFiles } }));
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({}) }));
import { createTauriPreviewApi } from '../src/desktop/tauri-preview-api';

beforeEach(() => {
  invoke.mockClear();
  listen.mockClear();
  core.trashFile.mockClear();
});

it('searches, graphs, and finds backlinks from the actual vault notes', async () => {
  const api = createTauriPreviewApi();
  expect((await api.search('example')).map((result: any) => result.path)).toContain('folder/B.md');
  expect(await api.getBacklinks('folder/B.md')).toEqual(['A.md']);
  expect(await api.getAllTags()).toEqual({ tag: ['A.md'] });
  expect((await api.getGraphData()).edges).toEqual([{ source: 'a', target: 'b' }]);
});

it('routes trash, path actions, dialogs, and renamePath to Rust commands', async () => {
  const api = createTauriPreviewApi();
  await api.trashFile('old.md');
  expect(core.trashFile).toHaveBeenCalledWith('old.md');

  await api.openPath('/vault/note.md');
  expect(invoke).toHaveBeenCalledWith('open_path', { targetPath: '/vault/note.md' });

  await api.showItemInFolder('/vault/note.md');
  expect(invoke).toHaveBeenCalledWith('show_item_in_folder', { targetPath: '/vault/note.md' });

  await api.showSaveDialog({ title: 'Save' });
  expect(invoke).toHaveBeenCalledWith('show_save_dialog', { options: { title: 'Save' } });

  await api.renamePath('/vault/a', '/vault/b');
  expect(invoke).toHaveBeenCalledWith('rename_vault_path', { oldPath: '/vault/a', newPath: '/vault/b' });
});

it('routes network, ollama, pdf export, and thoughtModel to Rust commands', async () => {
  const api = createTauriPreviewApi();
  invoke.mockResolvedValueOnce('{"ok":true}');
  await expect(api.dataFetch('https://example.com/a.json')).resolves.toBe('{"ok":true}');
  expect(invoke).toHaveBeenCalledWith('data_fetch', { url: 'https://example.com/a.json' });

  invoke.mockResolvedValueOnce({ status: 200, headers: {}, text: 'hi', json: null, bytes: [1, 2, 3] });
  const netRes = await api.networkRequest({ url: 'https://example.com' });
  expect(Array.from(new Uint8Array(netRes.arrayBuffer))).toEqual([1, 2, 3]);

  await api.ollamaRequest({ url: 'http://127.0.0.1:11434/api/tags' });
  expect(invoke).toHaveBeenCalledWith('ollama_request', { params: { url: 'http://127.0.0.1:11434/api/tags' } });

  await api.exportMarkdownPdf({ html: '<h1>Hi</h1>', defaultPath: 'hi.pdf' });
  expect(invoke).toHaveBeenCalledWith('export_markdown_pdf', { params: { html: '<h1>Hi</h1>', defaultPath: 'hi.pdf' } });

  await api.thoughtModel.health();
  expect(invoke).toHaveBeenCalledWith('thought_model_health');
});

it('creates a daily note through the scoped file API', async () => {
  const api = createTauriPreviewApi();
  const path = await api.createDailyNote();
  expect(path).toMatch(/^Daily Notes\/\d{4}-\d{2}-\d{2}\.md$/);
  expect(core.createFile).toHaveBeenCalledWith(path, expect.stringContaining('## Tasks'));
});

it('uses the native file selector for document import', async () => {
  const api = createTauriPreviewApi();
  await expect(api.showOpenDialog({ properties: ['openFile', 'multiSelections'] })).resolves.toEqual({ canceled: false, filePaths: ['/tmp/paper.pdf'] });
  expect(selectImportFiles).toHaveBeenCalled();
});

it('routes clipboard text to the native bridge', async () => {
  const api = createTauriPreviewApi();
  await api.writeClipboardText('copied text');
  expect(invoke).toHaveBeenCalledWith('clipboard_write', { text: 'copied text' });
});

it('reuses the search index and invalidates it after a note write', async () => {
  core.getFileTree.mockClear();
  const api = createTauriPreviewApi();
  await api.search('example');
  await api.search('example');
  expect(core.getFileTree).toHaveBeenCalledTimes(1);
  await api.writeFile('A.md', '# Changed');
  await api.search('example');
  expect(core.getFileTree).toHaveBeenCalledTimes(2);
});

it('bounds concurrent vault reads while preserving all indexed documents', async () => {
  core.getFileTree.mockResolvedValueOnce(Array.from({ length: 30 }, (_, i) => ({ path: `${i}.md`, name: `${i}.md`, isDirectory: false })));
  let active = 0;
  let peak = 0;
  const original = core.readFile.getMockImplementation();
  core.readFile.mockImplementation(async () => {
    active++;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, 1));
    active--;
    return '# Bounded #tag';
  });
  try {
    const api = createTauriPreviewApi();
    expect((await api.getAllTags()).tag).toHaveLength(30);
    expect(peak).toBeLessThanOrEqual(4);
  } finally { core.readFile.mockImplementation(original!); }
});

it('counts long graph chains without recursion and skips back edges through active ancestors', async () => {
  const size = 12000;
  core.getFileTree.mockResolvedValueOnce(Array.from({ length: size }, (_, i) =>
    ({ path: i + '.md', name: i + '.md', isDirectory: false })));
  const original = core.readFile.getMockImplementation();
  core.readFile.mockImplementation(async path => '[[' + ((parseInt(path) + 1) % size) + ']]');
  try {
    const graph = await createTauriPreviewApi().getGraphData();
    expect(graph.nodes[0].connections).toBe(size);
    expect(graph.nodes.at(-1)?.connections).toBe(1);
  } finally { core.readFile.mockImplementation(original!); }
});

it('keeps the Markdown index warm when a Canvas viewport is saved', async () => {
  core.getFileTree.mockClear();
  const api = createTauriPreviewApi();
  await api.getBacklinks('B.md');
  await api.writeFile('board.canvas', '{}');
  await api.getAllTags();
  expect(core.getFileTree).toHaveBeenCalledTimes(1);
});
