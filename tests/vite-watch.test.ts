import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createServer } from 'vite';
import { expect, it } from 'vitest';
import config from '../vite.config';

it('watches renderer sources without watching Tauri build artifacts', async () => {
  const scratch = path.join(process.cwd(), 'scratch');
  await mkdir(scratch, { recursive: true });
  const root = await mkdtemp(path.join(scratch, 'vite-watch-'));
  try {
    const files = ['src/main.ts', 'src-tauri/target/debug/deps/app_lib.dll', '.tauri-dist/index.html'];
    for (const file of files) {
      const target = path.join(root, file);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, '');
    }

    const server = await createServer({
      configFile: false,
      root,
      logLevel: 'silent',
      optimizeDeps: { noDiscovery: true, include: [] },
      server: { middlewareMode: true, ws: false, watch: { ...config.server?.watch, usePolling: true } },
    });
    try {
      await expect.poll(() => server.watcher.getWatched()[path.join(root, 'src')]).toContain('main.ts');
      const watched = server.watcher.getWatched();
      expect(watched[root]).toContain('src');
      expect(watched[root]).not.toContain('src-tauri');
      expect(watched[root]).not.toContain('.tauri-dist');
    } finally {
      await server.close();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
