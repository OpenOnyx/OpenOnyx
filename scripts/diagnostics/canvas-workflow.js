// Create, edit, save and reopen a canvas, strictly inside the disposable vault.
(() => {
  Object.defineProperty(navigator, 'onLine', { get: () => false, configurable: true });
  localStorage.setItem('openonyx-settings', JSON.stringify({ theme: 'dark', defaultView: 'editor',
    defaultFileToOpen: 'last-opened', autoUpdates: false, spellcheck: false }));
  const report = payload => fetch('http://127.0.0.1:__PROFILE_PORT__/', { method: 'POST', body: JSON.stringify(payload) });
  const pause = () => new Promise(resolve => setTimeout(resolve, 50));
  async function waitFor(test, label) {
    const deadline = performance.now() + 8000;
    while (performance.now() < deadline) {
      const value = test(); if (value) return value;
      await pause();
    }
    throw new Error(`Timed out: ${label}`);
  }
  async function main() {
    await waitFor(() => document.querySelector('.cm-editor[data-note-path="profile-0.md"]'), 'initial note');
    const expectedVault = await window.__TAURI_INTERNALS__.invoke('current_vault');
    if (!expectedVault.includes('/openonyx-render-profile-') || !expectedVault.endsWith('/vault')) throw new Error('Wrong vault');
    document.querySelector('.studio-dock-button[aria-label="Canvas"]').click();
    const prompt = await waitFor(() => [...document.querySelectorAll('.motion-dialog')]
      .find(dialog => dialog.textContent.includes('New Canvas')), 'new canvas prompt');
    [...prompt.querySelectorAll('button')].find(button => button.textContent === 'OK').click();
    await waitFor(() => document.querySelector('.cv-area'), 'canvas');
    const canvasTab = document.querySelector('[role="tab"][aria-selected="true"]').dataset.tabId;
    const card = await waitFor(() => {
      const node = document.querySelector('.cv-node-text');
      if (node) return node;
      document.querySelector('.cv-add-btn[data-tooltip="New text card"],.cv-add-btn[title="New text card"]')?.click();
    }, 'new text card');
    card.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    const textarea = await waitFor(() => document.querySelector('.cv-text-edit'), 'text editing');
    const content = '# Canvas round-trip\n\n' + 'Full source beyond the overview thumbnail. '.repeat(25);
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(textarea, content);
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    await pause();
    textarea.focus(); textarea.blur();
    let saved = false;
    const deadline = performance.now() + 6000;
    while (performance.now() < deadline) {
      const bytes = await window.__TAURI_INTERNALS__.invoke('read_note', { path: 'Untitled canvas.canvas', expectedVault });
      const document = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes)));
      if (document.nodes.some(node => node.text === content)) { saved = true; break; }
      await pause();
    }
    if (!saved) throw new Error('Full edited text did not reach disk');
    document.querySelector('[data-tab-id="profile-0"]').click();
    await waitFor(() => document.querySelector('.cm-editor[data-note-path="profile-0.md"]'), 'return to note');
    document.querySelector(`[data-tab-id="${CSS.escape(canvasTab)}"]`).click();
    const reopened = await waitFor(() => document.querySelector('.cv-node-text'), 'reopened card');
    reopened.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await waitFor(() => document.querySelector('.cv-text-edit')?.value === content, 'complete reopened text');
    await report({ newCanvas: true, editSavedToDisk: true, reopenedWithFullText: true, textLength: content.length });
  }
  void main().catch(error => report({ error: String(error) }));
})();
