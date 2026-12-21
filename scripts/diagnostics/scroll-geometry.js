// Opt-in geometry regression for the harness's synthetic paragraph/heading vault.
// Compare actual rendered lines with CodeMirror's virtual document position map.
(async () => {
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const report = body => fetch('http://127.0.0.1:__PROFILE_PORT__/', {
    method: 'POST', body: JSON.stringify(body),
  });
  try {
    for (let i = 0; i < 300 && !document.querySelector('.cm-content'); i++) await sleep(100);
    await sleep(__PROFILE_SETTLE_MS__);
    const view = document.querySelector('.cm-content')?.cmView?.rootView?.view;
    if (!view) throw new Error('Synthetic note editor was not restored');
    const samples = [];
    for (const requestedTop of [0, 5000]) {
      view.scrollDOM.scrollTo({ top: requestedTop, behavior: 'instant' });
      await sleep(600);
      const geometry = await new Promise(resolve => view.requestMeasure({
        read: current => {
          const origin = current.documentTop;
          const hostRect = current.dom.parentElement.getBoundingClientRect();
          const contentRect = current.contentDOM.getBoundingClientRect();
          const columnCenterOffsetPx = contentRect.left + contentRect.width / 2 - hostRect.left - hostRect.width / 2;
          const lines = [...current.contentDOM.querySelectorAll('.cm-line')].flatMap(node => {
            const rect = node.getBoundingClientRect();
            if (!rect.height) return []; // Hidden blank lines have no visible box.
            const pos = current.posAtDOM(node);
            const block = current.lineBlockAt(pos);
            return [{
              line: current.state.doc.lineAt(pos).number,
              topError: rect.top - origin - block.top,
              heightError: rect.height - block.height,
            }];
          });
          return { lines, columnCenterOffsetPx };
        },
        write: resolve,
      }));
      samples.push({
        requestedTop, scrollTop: view.scrollDOM.scrollTop, count: geometry.lines.length,
        maxTopError: Math.max(...geometry.lines.map(line => Math.abs(line.topError))),
        maxHeightError: Math.max(...geometry.lines.map(line => Math.abs(line.heightError))),
        columnCenterOffsetPx: geometry.columnCenterOffsetPx,
        first: geometry.lines.slice(0, 4),
      });
    }
    const passed = samples.every(sample => sample.count > 0 && sample.maxTopError <= 1 && sample.maxHeightError <= 1 && Math.abs(sample.columnCenterOffsetPx) <= 1);
    await report({ passed, samples, ...(passed ? {} : { error: 'Editor line geometry or column alignment exceeds one CSS pixel' }) });
  } catch (error) {
    await report({ error: String(error) });
  }
})();
