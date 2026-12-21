// Injected at document start by the isolated native startup probe, before any
// application modules. The edit and readback use the harness's disposable note.
(() => {
  const launchUnixMs = __PROFILE_LAUNCH_UNIX_MS__;
  const stages = { documentStartMs: performance.now() };
  const sinceLaunch = now => performance.timeOrigin + now - launchUnixMs;
  const report = result => fetch('http://127.0.0.1:__PROFILE_PORT__/', {
    method: 'POST', body: JSON.stringify(result),
  });
  addEventListener('DOMContentLoaded', () => { stages.domContentLoadedMs = performance.now(); }, { once: true });
  let checking = false;
  addEventListener('error', event => {
    if (!checking && event.message) void report({ error: event.message, stages });
  });
  const check = async () => {
    if (checking) return;
    if (stages.shellMs === undefined && document.querySelector('.studio-app')) stages.shellMs = performance.now();
    const content = document.querySelector('.cm-editor[data-note-path="profile-0.md"] .cm-content');
    const view = content?.cmView?.rootView?.view;
    if (!view || content.getAttribute('contenteditable') !== 'true' || !view.state.doc.toString().includes('PROFILE_NOTE_0')) return;
    checking = true;
    observer.disconnect();
    try {
      stages.noteDOMMs = performance.now();
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const marker = '\nSTARTUP_PROBE_EDIT';
      const editStart = performance.now();
      view.dispatch({ changes: { from: view.state.doc.length, insert: marker }, userEvent: 'input.type' });
      stages.editAcceptedMs = performance.now();
      const editDispatchMs = stages.editAcceptedMs - editStart;
      if (!view.state.doc.toString().endsWith(marker)) throw new Error('First edit was not accepted');
      // Read the file through the native path validator after the UI saves it.
      let saved = false;
      const expectedVault = await window.__TAURI_INTERNALS__.invoke('current_vault');
      for (let i = 0; i < 60; i++) {
        const bytes = await window.__TAURI_INTERNALS__.invoke('read_note', { path: 'profile-0.md', expectedVault });
        const text = new TextDecoder().decode(new Uint8Array(bytes));
        if (typeof text === 'string' && text.endsWith(marker)) { saved = true; break; }
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      stages.saveReadbackMs = performance.now();
      await report({ stages, launchToEditableMs: sinceLaunch(stages.editAcceptedMs),
        launchToDocumentMs: sinceLaunch(stages.documentStartMs), editDispatchMs, saved,
        viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio, visibility: document.visibilityState },
        resources: performance.getEntriesByType('resource').filter(r => /\.(js|css)(\?|$)/.test(r.name))
          .map(r => ({ file: r.name.split('/').at(-1), startMs: r.startTime, durationMs: r.duration })),
        ...(saved ? {} : { error: 'First edit did not reach the disposable vault file' }) });
    } catch (error) { await report({ error: String(error), stages }); }
  };
  const observer = new MutationObserver(check);
  observer.observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['contenteditable', 'data-note-path'] });
  void check();
})();
