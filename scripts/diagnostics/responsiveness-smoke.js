// Document-start probe for profile-rendering.py's synthetic, disposable vault.
(() => {
  Object.defineProperty(navigator, 'onLine', { get: () => false, configurable: true });
  localStorage.setItem('openonyx-settings', JSON.stringify({
    theme: 'light', defaultView: 'editor', defaultFileToOpen: 'last-opened',
    autoUpdates: false, spellcheck: false,
  }));
  const checks = {};
  const frame = () => new Promise(resolve => {
    // Keep the diagnostic timeout effective if an occluded webview pauses RAF.
    const timer = setTimeout(resolve, 100);
    requestAnimationFrame(() => { clearTimeout(timer); resolve(); });
  });
  const report = payload => fetch('http://127.0.0.1:__PROFILE_PORT__/', {
    method: 'POST', body: JSON.stringify(payload),
  });
  const currentView = path => document.querySelector(`.cm-editor[data-note-path="${path}"] .cm-content`)?.cmView?.rootView?.view;
  async function waitFor(test, label, timeout = 6000) {
    const deadline = performance.now() + timeout;
    while (performance.now() < deadline) {
      const value = test();
      if (value) return value;
      await frame();
    }
    throw new Error(`Timed out: ${label}`);
  }
  function saveKey(view) {
    view.contentDOM.dispatchEvent(new KeyboardEvent('keydown', {
      key: 's', code: 'KeyS', ctrlKey: true, bubbles: true, cancelable: true,
    }));
  }
  async function main() {
    const first = await waitFor(() => currentView('profile-0.md'), 'first editable note');
    await frame(); await frame();
    const expectedVault = await window.__TAURI_INTERNALS__.invoke('current_vault');
    if (!expectedVault.includes('/openonyx-render-profile-') || !expectedVault.endsWith('/vault')) {
      throw new Error('Refusing to edit outside the harness fixture');
    }
    const titlebar = document.querySelector('.titlebar');
    const mainContent = document.querySelector('.main-content');
    const chrome = getComputedStyle(titlebar);
    const divider = getComputedStyle(titlebar, '::after');
    const styles = {
      titlebarBackground: chrome.backgroundColor,
      editorBackground: getComputedStyle(mainContent).backgroundColor,
      titlebarHeight: chrome.height, borderBottom: chrome.borderBottomWidth,
      dividerHeight: divider.height, dividerBottom: divider.bottom,
    };
    checks.flatTitlebar = styles.titlebarBackground === styles.editorBackground &&
      styles.borderBottom === '0px' && styles.dividerHeight === '1px' && styles.dividerBottom === '0px';
    if (!checks.flatTitlebar) throw new Error('Title bar surface/divider mismatch');
    const original = first.state.doc.toString();
    const marker = '\nRESPONSIVENESS_SAVE_PROBE';
    const edited = original + marker;
    first.dispatch({ changes: { from: first.state.doc.length, insert: marker }, userEvent: 'input.type' });
    const saveStarted = performance.now();
    // Same turn as typing: this must not depend on the visual debounce.
    saveKey(first);
    let saved = false;
    while (performance.now() - saveStarted < 1400) {
      const bytes = await window.__TAURI_INTERNALS__.invoke('read_note', { path: 'profile-0.md', expectedVault });
      if (new TextDecoder().decode(new Uint8Array(bytes)) === edited) { saved = true; break; }
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    checks.immediateSave = saved;
    const saveReadbackMs = performance.now() - saveStarted;
    if (!saved) throw new Error('Ctrl+S did not persist the latest text before autosave');
    document.querySelector('[data-tab-id="profile-1"]').click();
    await waitFor(() => currentView('profile-1.md')?.state.doc.toString().includes('PROFILE_NOTE_1'), 'second note');
    document.querySelector('[data-tab-id="profile-0"]').click();
    await waitFor(() => {
      const view = currentView('profile-0.md');
      return view?.state.doc.toString() === edited ? view : null;
    }, 'saved note reopening');
    checks.tabReopenPreservesEdit = true;
    document.querySelector('[aria-label="Reading view"]').click();
    await waitFor(() => !currentView('profile-0.md') && document.querySelector('.markdown-preview')?.textContent.includes('RESPONSIVENESS_SAVE_PROBE'), 'reading mode');
    checks.readingMode = true;
    document.querySelector('[aria-label="Editing view"]').click();
    await waitFor(() => currentView('profile-0.md')?.state.doc.toString() === edited, 'editing mode restoration');
    checks.editingMode = true;
    await report({ checks, styles, saveReadbackMs, viewport: {
      width: innerWidth, height: innerHeight, dpr: devicePixelRatio, visibility: document.visibilityState,
    } });
  }
  void main().catch(error => report({ checks, error: String(error) }));
})();
