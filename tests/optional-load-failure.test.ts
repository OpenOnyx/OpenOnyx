// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { createPdfViewer } from '../src/components/documents/PdfViewer';

it('surfaces a rejected PDF module request and keeps retry and unrelated editing available', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const source = new Uint8Array([37, 80, 68, 70]);
  const load = vi.fn(async () => source);
  const fail = vi.fn(() => { throw new Error('synthetic import failure'); });
  vi.doMock('pdfjs-dist/legacy/build/pdf.mjs', fail);
  const editor = document.createElement('textarea');
  editor.value = 'unsaved';
  const host = createPdfViewer({ title: 'synthetic', mode: 'full', load });
  try {
    document.body.append(editor, host);
    await vi.waitFor(() => expect(host.textContent).toContain("Couldn't load"));
    expect(fail).toHaveBeenCalled();
    expect(editor.value).toBe('unsaved');
    editor.setRangeText('!', 7, 7);
    const retry = host.querySelector<HTMLButtonElement>('.pdf-viewer-retry')!;
    expect(retry.hidden).toBe(false);
    retry.click();
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(host.textContent).toContain("Couldn't load"));
    expect(editor.value).toBe('unsaved!');
    expect([...source]).toEqual([37, 80, 68, 70]);
  } finally {
    host.dispatchEvent(new Event('pdf-viewer:dispose'));
    host.remove();
    editor.remove();
    vi.doUnmock('pdfjs-dist/legacy/build/pdf.mjs');
    vi.unstubAllGlobals();
  }
});
