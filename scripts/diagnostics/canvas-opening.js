// Production canvas smoke probe for profile-rendering.py's disposable vault.
(() => {
  Object.defineProperty(navigator, 'onLine', { get: () => false, configurable: true });
  localStorage.setItem('openonyx-settings', JSON.stringify({
    theme: 'dark', defaultView: 'editor', defaultFileToOpen: 'last-opened',
    autoUpdates: false, spellcheck: false,
  }));
  const report = payload => fetch('http://127.0.0.1:__PROFILE_PORT__/', { method: 'POST', body: JSON.stringify(payload) });
  const errors = [];
  addEventListener('error', event => errors.push(String(event.error || event.message)));
  let ticks = 0, last = performance.now(), maxGap = 0;
  setInterval(() => {
    const now = performance.now(); maxGap = Math.max(maxGap, now - last); last = now; ticks++;
  }, 50);
  async function waitFor(test, label) {
    const deadline = performance.now() + 8000;
    while (performance.now() < deadline) {
      const value = test();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw new Error(`Timed out: ${label}`);
  }
  async function main() {
    await waitFor(() => document.querySelector('.cm-editor[data-note-path="profile-0.md"]'), 'initial note');
    const vault = await window.__TAURI_INTERNALS__.invoke('current_vault');
    if (!vault.includes('/openonyx-render-profile-') || !vault.endsWith('/vault')) throw new Error('Wrong vault');
    const existing = document.querySelector('[data-tab-id="canvas-fixture"]');
    if (existing) existing.click();
    else {
      document.querySelector('.studio-dock-button[aria-label="Canvas"]').click();
      const prompt = await waitFor(() => [...document.querySelectorAll('.motion-dialog')]
        .find(dialog => dialog.textContent.includes('New Canvas')), 'new canvas prompt');
      [...prompt.querySelectorAll('button')].find(button => button.textContent === 'OK').click();
    }
    const canvas = await waitFor(() => document.querySelector('.cv-area'), 'canvas surface');
    await new Promise(resolve => setTimeout(resolve, 1500));
    const rect = canvas.getBoundingClientRect();
    await report({ canvasVisible: true, mode: existing ? 'existing' : 'new', ticks, maxGap, errors,
      nodes: document.querySelectorAll('.cv-node').length,
      summaries: document.querySelectorAll('.cv-text-summary').length,
      richPreviews: document.querySelectorAll('.cv-node .markdown-preview').length,
      canvasRect: { width: rect.width, height: rect.height },
    });
  }
  void main().catch(error => report({ error: String(error), errors, ticks, maxGap }));
})();
