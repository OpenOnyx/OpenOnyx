// Local, opt-in scroll probe. The Python harness creates all notes/profiles;
// native-wheel-probe.c delivers trusted GDK input only to that app's own view.
(async () => {
  const report = (body) => fetch('http://127.0.0.1:__PROFILE_PORT__/', { method: 'POST', body: JSON.stringify(body) });
  const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));
  const frame = () => new Promise(requestAnimationFrame);
  const summary = (values) => {
    const sorted = [...values].sort((a, b) => a - b);
    return { count: values.length, medianMs: sorted[Math.floor(sorted.length / 2)],
      p95Ms: sorted[Math.ceil(sorted.length * .95) - 1], maxMs: sorted.at(-1) };
  };
  const samples = [];
  let timings = {};
  const wrap = (object, method, name) => {
    if (!object || typeof object[method] !== 'function') return;
    const original = object[method];
    object[method] = function (...args) {
      const start = performance.now();
      try { return original.apply(this, args); }
      finally {
        const elapsed = performance.now() - start;
        const metric = timings[name] ||= { count: 0, totalMs: 0, maxMs: 0 };
        metric.count++; metric.totalMs += elapsed; metric.maxMs = Math.max(metric.maxMs, elapsed);
      }
    };
  };
  try {
    for (let i = 0; i < 300 && !document.querySelector('[data-tab-id="profile-0"]'); i++) await sleep(100);
    if (!document.querySelector('[data-tab-id="profile-0"]')) throw new Error('Synthetic note was not restored');
    await sleep(__PROFILE_SETTLE_MS__);
    const view = document.querySelector('.cm-content')?.cmView?.rootView?.view;
    for (const method of ['measure', 'updatePlugins', 'update', 'dispatchTransactions']) wrap(view, method, `view.${method}`);
    for (const method of ['measure', 'updateForViewport']) wrap(view?.viewState, method, `viewState.${method}`);
    for (const method of ['update', 'measureVisibleLineHeights']) wrap(view?.docView, method, `docView.${method}`);
    for (let i = 0; i < (view?.plugins?.length || 0); i++) {
      for (const method of ['update', 'buildDecorations']) wrap(view.plugins[i].value, method, `plugin${i}.${method}`);
    }
    for (const mode of ['editor', 'preview']) {
      const toggle = document.querySelector(`button[aria-label="${mode === 'editor' ? 'Editing' : 'Reading'} view"]`);
      if (toggle) toggle.click();
      await sleep(500);
      const scroller = document.querySelector(mode === 'editor' ? '.cm-editor[data-note-path="profile-0.md"] .cm-scroller' : '.editor-preview-scroller');
      if (!scroller || !scroller.getClientRects().length) throw new Error(`${mode} scroller is missing`);
      // Smooth-axis input is simulated GDK input, not a physical touchpad test.
      for (const input of ['wheel', 'smooth-axis-slow', 'smooth-axis-fast', 'programmatic']) {
        const phase = `${mode}-${input}`;
        scroller.scrollTo({ top: 0, behavior: 'instant' });
        await sleep(400);
        const rect = scroller.getBoundingClientRect();
        const wheel = input === 'programmatic' ? { mode: 'stop' } : {
          mode: input === 'wheel' ? 'wheel' : 'touchpad',
          x: rect.left + Math.min(120, rect.width / 2), y: rect.top + Math.min(200, rect.height / 2),
          count: input === 'wheel' ? 60 : 600, period: input === 'wheel' ? 40 : 4,
          delta: input === 'smooth-axis-fast' ? .3 : .1,
        };
        let wheelEvents = 0, handledWheelEvents = 0, scrollEvents = 0, trustedWheelEvents = 0, layoutReads = 0;
        const onWheel = (event) => { wheelEvents++; if (event.defaultPrevented) handledWheelEvents++; if (event.isTrusted) trustedWheelEvents++; };
        const onScroll = () => scrollEvents++;
        scroller.addEventListener('wheel', onWheel, { passive: true });
        scroller.addEventListener('scroll', onScroll, { passive: true });
        const getRect = Element.prototype.getBoundingClientRect;
        Element.prototype.getBoundingClientRect = function (...args) { layoutReads++; return getRect.apply(this, args); };
        const intervals = [], changes = [];
        timings = {};
        let first, previous, previousTop = scroller.scrollTop, lastForegroundSignal = -Infinity;
        await report({ phase: phase + '-start', wheel });
        try {
          for (;;) {
            const now = await frame();
            if (first === undefined) first = now;
            if (previous !== undefined) intervals.push(now - previous);
            if (input === 'programmatic') {
              // Match scroll velocity across builds regardless of their frame rate.
              // A zero-delta synthetic input keeps the app's normal foreground
              // priority active, as real wheel input does, without moving content.
              if (now - lastForegroundSignal >= 250) {
                scroller.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 0 }));
                lastForegroundSignal = now;
              }
              scroller.scrollTo({ top: 2000 * (now - first) / 1000, behavior: 'instant' });
            }
            const top = scroller.scrollTop;
            if (top !== previousTop) changes.push(now);
            previousTop = top; previous = now;
            if (now - first >= 3000) break;
          }
        } finally {
          Element.prototype.getBoundingClientRect = getRect;
          scroller.removeEventListener('wheel', onWheel);
          scroller.removeEventListener('scroll', onScroll);
          await report({ phase: phase + '-end', wheel: { mode: 'stop' } });
        }
        samples.push({ phase, callbackHz: 1000 * intervals.length / intervals.reduce((a,b) => a+b, 0),
          frameIntervals: summary(intervals), changedPositions: changes.length,
          positionChangeHz: changes.length > 1 ? 1000 * (changes.length - 1) / (changes.at(-1) - changes[0]) : null,
          positionIntervals: summary(changes.slice(1).map((t,i) => t - changes[i])),
          wheelEvents, handledWheelEvents, trustedWheelEvents, scrollEvents, layoutReads,
          top: scroller.scrollTop, maxScroll: scroller.scrollHeight - scroller.clientHeight,
          reachedBottom: scroller.scrollTop >= scroller.scrollHeight - scroller.clientHeight - 2,
          programmaticPixelsPerSecond: input === 'programmatic' ? 2000 : undefined,
          unexpectedPhysicalWheel: input === 'programmatic' && trustedWheelEvents > 0,
          scrollBehavior: getComputedStyle(scroller).scrollBehavior, focused: document.hasFocus(), timings });
      }
    }
    await report({ samples, rootClassLength: document.documentElement.className.length,
      viewport: { width: innerWidth, height: innerHeight, devicePixelRatio } });
  } catch (error) { await report({ error: String(error), samples }); }
})();
