// A real tab title with descenders/accents in the disposable native fixture.
(() => {
  const REQUIRE_FIXED_LAYOUT = true;
  Object.defineProperty(navigator, 'onLine', { get: () => false, configurable: true });
  localStorage.setItem('openonyx-settings', JSON.stringify({
    theme: 'dark', defaultView: 'editor', defaultFileToOpen: 'last-opened',
    autoUpdates: false, spellcheck: false,
  }));
  const report = payload => fetch('http://127.0.0.1:__PROFILE_PORT__/', {
    method: 'POST', body: JSON.stringify(payload),
  });
  async function main() {
    const deadline = performance.now() + 8000;
    while (!document.querySelector('.cm-editor[data-note-path="profile-0.md"]')) {
      if (performance.now() > deadline) throw new Error('Fixture not ready');
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    await document.fonts.ready;
    await new Promise(resolve => setTimeout(resolve, 300));
    const tab = document.querySelector('[role="tab"]');
    const title = tab.querySelector('.studio-tab-title') || tab.querySelector('.tab-inner > span:last-of-type');
    const style = getComputedStyle(title);
    const rect = title.getBoundingClientRect();
    const inner = tab.querySelector('.tab-inner').getBoundingClientRect();
    const context = document.createElement('canvas').getContext('2d');
    context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const text = context.measureText(title.textContent);
    const glyphHeight = text.actualBoundingBoxAscent + text.actualBoundingBoxDescent;
    const metrics = {
      title: title.textContent, fontFamily: style.fontFamily, fontSize: style.fontSize,
      fontWeight: style.fontWeight, lineHeight: style.lineHeight,
      labelHeight: rect.height, glyphHeight, glyphDescent: text.actualBoundingBoxDescent,
      spaceAbove: rect.top - inner.top, spaceBelow: inner.bottom - rect.bottom,
      textOverflow: style.textOverflow,
    };
    const checks = {
      uiFont: style.fontFamily === getComputedStyle(document.querySelector('.titlebar')).fontFamily && style.fontFamily.startsWith('Inter'),
      comfortableLineBox: parseFloat(style.lineHeight) >= parseFloat(style.fontSize) + 6,
      glyphClearance: rect.height >= glyphHeight + 4,
      verticallyCentered: Math.abs(metrics.spaceAbove - metrics.spaceBelow) < 1,
      ellipsisPreserved: style.textOverflow === 'ellipsis' && style.whiteSpace === 'nowrap',
      descendersMeasured: text.actualBoundingBoxDescent > 0,
    };
    if (REQUIRE_FIXED_LAYOUT && Object.values(checks).some(value => !value)) {
      await report({ error: 'Tab typography regression', checks, metrics });
      return;
    }
    await report({ checks, metrics, viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio } });
  }
  void main().catch(error => report({ error: String(error) }));
})();
