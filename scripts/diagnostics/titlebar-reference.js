// Run with profile-rendering.py and its document-start probe. No personal profile.
(() => {
  Object.defineProperty(navigator, 'onLine', { get: () => false, configurable: true });
  localStorage.setItem('openonyx-settings', JSON.stringify({
    theme: 'dark', defaultView: 'editor', defaultFileToOpen: 'last-opened',
    autoUpdates: false, spellcheck: false,
  }));
  const report = payload => fetch('http://127.0.0.1:__PROFILE_PORT__/', {
    method: 'POST', body: JSON.stringify(payload),
  });
  const pause = () => new Promise(resolve => setTimeout(resolve, 50));
  async function waitFor(test, label) {
    const deadline = performance.now() + 8000;
    while (performance.now() < deadline) {
      if (test()) return;
      await pause();
    }
    throw new Error(`Timed out: ${label}`);
  }
  async function main() {
    await waitFor(() => document.querySelector('.cm-editor[data-note-path="profile-0.md"]'), 'fixture');
    const vault = await window.__TAURI_INTERNALS__.invoke('current_vault');
    if (!vault.includes('/openonyx-render-profile-') || !vault.endsWith('/vault')) {
      throw new Error('Expected the disposable profiling vault');
    }
    await pause(); await pause();
    for (const id of ['profile-1', 'profile-2']) {
      document.querySelector(`[data-tab-id="${id}"]`).click();
      await waitFor(() => document.querySelector(`.cm-editor[data-note-path="${id}.md"]`), id);
    }
    // Let the short entrance animation finish before judging color and geometry.
    await new Promise(resolve => setTimeout(resolve, 300));
    const titlebar = document.querySelector('.titlebar');
    const active = document.querySelector('[role="tab"][aria-selected="true"]');
    const slot = active.parentElement;
    const style = getComputedStyle(active);
    const divider = getComputedStyle(titlebar, '::after');
    const checks = {
      firstTabInset: document.querySelector('[role="tab"]').getBoundingClientRect().left - titlebar.getBoundingClientRect().left >= 16,
      thirdTabSelected: active.dataset.tabId === 'profile-2',
      compactStrip: getComputedStyle(titlebar).height === '40px',
      selectedShape: style.height === '36px' && style.borderTopLeftRadius === '10px' && style.borderBottomLeftRadius === '0px',
      lowerCurves: getComputedStyle(slot, '::before').borderBottomRightRadius === '10px' && getComputedStyle(slot, '::after').borderBottomLeftRadius === '10px',
      visibleCloseButtons: [...document.querySelectorAll('[role="tab"] button')].every(button => getComputedStyle(button).opacity === '1'),
      singleDivider: getComputedStyle(titlebar).borderBottomWidth === '0px' && divider.bottom === '0px' && divider.height === '1px',
      surfaceMatchesEditor: getComputedStyle(titlebar).backgroundColor === getComputedStyle(document.querySelector('.main-content')).backgroundColor,
      inactiveSeparator: getComputedStyle(document.querySelector('[data-tab-id="profile-1"]').parentElement, '::before').width === '1px',
    };
    if (Object.values(checks).some(value => !value)) throw new Error(JSON.stringify(checks));
    await report({ checks, viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio },
      tabWidths: [...document.querySelectorAll('[role="tab"]')].map(tab => tab.getBoundingClientRect().width),
      theme: document.documentElement.dataset.theme,
    });
  }
  void main().catch(error => report({ error: String(error) }));
})();
