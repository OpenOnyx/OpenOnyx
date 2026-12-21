// Injected only by the optional render-profiling Rust feature and an explicit
// loopback receiver port. Uses synthetic profile-* tabs; reports timings only.
(async () => {
  if (window.__openonyxRenderProfileStarted) return;
  window.__openonyxRenderProfileStarted = true;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const frame = () => new Promise(requestAnimationFrame);
  const summarize = (values) => {
    const sorted = [...values].sort((a, b) => a - b);
    return { count: values.length, medianMs: sorted[Math.floor(sorted.length / 2)], p95Ms: sorted[Math.ceil(sorted.length * .95) - 1], maxMs: sorted[sorted.length - 1] };
  };
  const report = (result) => fetch('http://127.0.0.1:__PROFILE_PORT__/', { method: 'POST', body: JSON.stringify(result) });
  const intervals = [];
  const switching = [];
  const handlerTimes = [], selectionTimes = [], newEditors = [];
  const knownEditors = new WeakSet();
  let currentIndex = -1;
  try {
    for (let i = 0; i < 300 && !document.querySelector('[data-tab-id="profile-0"]'); i++) await sleep(100);
    if (!document.querySelector('[data-tab-id="profile-0"]')) throw new Error('Synthetic tabs were not restored');
    await sleep(__PROFILE_SETTLE_MS__);
    const marker = document.createElement('div');
    marker.style.cssText = 'position:fixed;top:60px;left:10px;width:12px;height:12px;background:#5eead4;z-index:2147483647;pointer-events:none;will-change:transform;contain:strict';
    document.body.append(marker);
    await report({ phase: 'frames-start' });
    let previous = await frame();
    let focusedThroughoutFrames = document.hasFocus();
    for (let i = 0; i < 240; i++) {
      const now = await frame(); intervals.push(now - previous); previous = now;
      focusedThroughoutFrames &&= document.hasFocus();
      marker.style.transform = `translateX(${i % 100}px)`;
    }
    await report({ phase: 'frames-end' });
    marker.remove();
    for (let i = 0; i < __PROFILE_TAB_SWITCH_COUNT__; i++) {
      const index = (i + 1) % 5; currentIndex = index;
      const start = performance.now();
      document.querySelector(`[data-tab-id="profile-${index}"]`).click();
      handlerTimes.push(performance.now() - start);
      let selectionTime;
      let ready = false;
      for (let attempt = 0; attempt < 300; attempt++) {
        await frame();
        const editor = document.querySelector(`.cm-editor[data-note-path="profile-${index}.md"]`);
        if (selectionTime === undefined && document.querySelector(`[data-tab-id="profile-${index}"]`)?.getAttribute('aria-selected') === 'true') selectionTime = performance.now() - start;
        if (editor?.getClientRects().length && editor.textContent.includes(`PROFILE_NOTE_${index}`)) { ready = true; break; }
      }
      if (!ready) throw new Error('Tab content did not become visible');
      await frame();
      switching.push(performance.now() - start);
      selectionTimes.push(selectionTime);
      const editor = document.querySelector(`.cm-editor[data-note-path="profile-${index}.md"]`);
      newEditors.push(!knownEditors.has(editor)); knownEditors.add(editor);
      await sleep(75);
    }
    await report({ visibility: document.visibilityState, focusedThroughoutFrames, devicePixelRatio, frameIntervals: summarize(intervals), callbackRateHz: 1000 / (intervals.reduce((sum, n) => sum + n, 0) / intervals.length), clickToContentAndFrame: summarize(switching), warmSwitches: summarize(switching.slice(5)), handlerTimes: summarize(handlerTimes), selectionTimes: summarize(selectionTimes), newEditors: newEditors.filter(Boolean).length });
  } catch (error) { await report({ error: String(error), currentIndex, frameIntervals: summarize(intervals), switching: summarize(switching), selectedTab: document.querySelector('.titlebar-tab[aria-selected="true"]')?.dataset.tabId, editors: [...document.querySelectorAll('.cm-editor')].map(e => ({ path: e.dataset.notePath, visible: !!e.getClientRects().length, marker: e.textContent.match(/PROFILE_NOTE_[0-4]/)?.[0], height: e.getBoundingClientRect().height })) }); }
})();
