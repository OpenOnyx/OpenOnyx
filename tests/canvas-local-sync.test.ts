// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as Y from 'yjs';

const mocks = vi.hoisted(() => ({ channel: vi.fn(), send: vi.fn(async (_message: { event: string }) => ({})), write: vi.fn(async (_path: string, _content: string) => {}), remove: vi.fn() }));
vi.mock('../src/lib/supabase', () => ({ isSupabaseConfigured: true, supabase: { channel: mocks.channel, removeChannel: mocks.remove } }));
vi.mock('../src/lib/auth', () => ({ authManager: { getUserId: () => 'test-user' } }));
vi.mock('../src/lib/localdb', () => ({ localDB: { getSpace: async () => undefined } }));
vi.mock('../src/lib/privateCrypto', () => ({ isPrivateCloudSpace: () => false, privateCrypto: {} }));
vi.mock('../src/lib/syncEngine', () => ({ normalizeSyncPath: (path: string) => path }));
vi.mock('../src/utils/api', () => ({ getAPI: () => ({ readFile: async () => '{"nodes":[],"edges":[],"openonyxCanvasViewportV1":{"x":10,"y":20,"zoom":1}}', writeFile: mocks.write }) }));
import { SupabaseProvider } from '../src/lib/supabaseProvider';

let doc: Y.Doc;
let provider: SupabaseProvider;
beforeEach(() => {
  vi.useFakeTimers(); vi.clearAllMocks();
  const channel = { on: () => channel, send: mocks.send, subscribe: (callback: (state: string) => void) => { callback('SUBSCRIBED'); return channel; } };
  mocks.channel.mockReturnValue(channel);
  doc = new Y.Doc();
});
afterEach(() => { provider?.disconnect(); doc.destroy(); vi.useRealTimers(); });
function create(spaceId: string) {
  provider = new SupabaseProvider(doc, { spaceId, notePath: 'Test.canvas', clientId: 'test', user: { id: 'test-user', name: 'Test', email: '', color: '#000' } });
}

it('does not connect or retain cloud packets for local canvas edits, and still saves the full document', async () => {
  create('local');
  await provider.connect();
  expect(mocks.channel).not.toHaveBeenCalled();
  const node = new Y.Map<unknown>([['id', 'n1'], ['type', 'text'], ['text', 'Before']]);
  doc.getMap('nodes').set('n1', node);
  for (let i = 0; i < 100; i++) node.set('text', `Full text ${i}`);
  expect(Reflect.get(provider, 'pendingUpdates')).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(501);
  expect(mocks.write).toHaveBeenCalledTimes(1);
  const saved = JSON.parse(mocks.write.mock.calls[0][1]);
  expect(saved.nodes[0].text).toBe('Full text 99');
  expect(saved.openonyxCanvasViewportV1).toEqual({ x: 10, y: 20, zoom: 1 });
  expect(mocks.send).not.toHaveBeenCalled();
});

it('continues batching updates for a connected cloud canvas', async () => {
  create('cloud-space');
  await provider.connect();
  doc.getMap('nodes').set('n1', new Y.Map([['id', 'n1'], ['type', 'text'], ['text', 'Cloud edit']]));
  await vi.advanceTimersByTimeAsync(51);
  expect(mocks.send.mock.calls.some(([message]) => message.event === 'yjs-update')).toBe(true);
  expect(Reflect.get(provider, 'pendingUpdates')).toHaveLength(0);
});
