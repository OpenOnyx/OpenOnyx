// Native document-start check, used only with the isolated profiling harness.
(() => {
  Object.defineProperty(navigator, 'onLine', { get: () => false, configurable: true });
  localStorage.setItem('openonyx-settings', JSON.stringify({
    theme: 'light', defaultView: 'editor', defaultFileToOpen: 'last-opened',
    autoUpdates: false, spellcheck: false,
  }));
  const report = payload => fetch('http://127.0.0.1:__PROFILE_PORT__/', {
    method: 'POST', body: JSON.stringify(payload),
  });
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
    await waitFor(() => document.querySelector('.cm-editor[data-note-path="profile-0.md"]'), 'fixture');
    const vault = await window.__TAURI_INTERNALS__.invoke('current_vault');
    if (!vault.includes('/openonyx-render-profile-') || !vault.endsWith('/vault')) {
      throw new Error('Expected the disposable profiling vault');
    }
    const toolbar = await waitFor(() => document.querySelector('[aria-label="Dock"]'), 'dock');
    const buttons = [...toolbar.querySelectorAll('button')];
    const more = toolbar.querySelector('[aria-label="More tools"]');
    more.click();
    await waitFor(() => document.querySelector('[role="dialog"][aria-label="Tools"]'), 'tool picker');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await waitFor(() => !document.querySelector('[role="dialog"][aria-label="Tools"]'), 'dismissed picker');
    const focusRestored = document.activeElement === more;
    const visibleTooltip = label => {
      const tooltip = document.querySelector('#openonyx-tooltip.is-visible');
      return tooltip?.textContent === label && getComputedStyle(tooltip).opacity === '1' ? tooltip : null;
    };
    const library = toolbar.querySelector('[aria-label="Library"]');
    library.focus();
    await waitFor(() => visibleTooltip('Library'), 'keyboard tooltip');
    library.blur();
    const search = toolbar.querySelector('[aria-label="Search"]');
    // Start the same delegated hover path used by physical pointer input.
    search.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }));
    const tooltip = await waitFor(() => visibleTooltip('Search'), 'hover tooltip');
    const styles = getComputedStyle(toolbar);
    const checks = {
      iconOnly: buttons.every(button => button.textContent.trim() === '' && button.getAttribute('aria-label')),
      iconSize: buttons.every(button => getComputedStyle(button.querySelector('svg')).width === '22px'),
      equalTargets: buttons.every(button => button.getBoundingClientRect().width === 48 && button.getBoundingClientRect().height === 48),
      roundedSurface: styles.borderRadius === '17px' && toolbar.getBoundingClientRect().height === 62,
      opaqueSurface: styles.backgroundColor.startsWith('rgb('),
      noSeparators: buttons.every(button => {
        const separator = getComputedStyle(button, '::before');
        return separator.content === 'none' || separator.display === 'none';
      }),
      toolPicker: focusRestored,
      keyboardTooltip: true,
      hoverTooltip: tooltip.dataset.placement === 'top' && tooltip.getBoundingClientRect().bottom < search.getBoundingClientRect().top,
    };
    if (Object.values(checks).some(value => !value)) throw new Error(JSON.stringify(checks));
    const rect = toolbar.getBoundingClientRect();
    await report({ checks, theme: document.documentElement.dataset.theme,
      labels: buttons.map(button => button.getAttribute('aria-label')),
      dock: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
      viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio },
    });
  }
  void main().catch(error => report({ error: String(error), diagnostics: {
    focusedElement: document.activeElement?.getAttribute('aria-label') || document.activeElement?.tagName,
    tooltip: document.querySelector('#openonyx-tooltip')?.outerHTML,
  } }));
})();
