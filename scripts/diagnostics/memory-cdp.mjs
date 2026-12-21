// Attach only to the isolated Electron instance's loopback debugging port.
// Install the same document-start probe used by WebKit, reload, then detach.
import fs from 'node:fs';
const [port, scriptPath] = process.argv.slice(2);
let page;
for (let attempt = 0; attempt < 200; attempt++) {
  try {
    const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    page = pages.find(candidate => candidate.type === 'page' && candidate.url.startsWith('file:'));
    if (page) break;
  } catch {}
  await new Promise(resolve => setTimeout(resolve, 50));
}
if (!page) throw new Error('Isolated Electron debugging target did not appear');
const socket = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  socket.addEventListener('open', resolve, { once: true });
  socket.addEventListener('error', reject, { once: true });
});
let sequence = 0;
const pending = new Map();
socket.addEventListener('message', event => {
  const message = JSON.parse(event.data);
  const callback = pending.get(message.id);
  if (!callback) return;
  pending.delete(message.id);
  if (message.error) callback.reject(new Error(JSON.stringify(message.error)));
  else callback.resolve(message.result);
});
function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
}
await send('Page.enable');
await send('Page.addScriptToEvaluateOnNewDocument', { source: fs.readFileSync(scriptPath, 'utf8') });
await send('Page.reload', { ignoreCache: true });
// Registrations belong to this debugging session. Wait until the new document
// actually ran the script before detaching; reload's reply alone is too early.
for (let attempt = 0; attempt < 200; attempt++) {
  await new Promise(resolve => setTimeout(resolve, 50));
  try {
    const result = await send('Runtime.evaluate', { expression: 'window.__openonyxMemoryProbeInstalled === true', returnByValue: true });
    if (result.result.value === true) break;
    if (attempt === 199) throw new Error('Memory probe did not run after reload');
  } catch (error) {
    if (attempt === 199) throw error;
  }
}
socket.close();
