import { createRequire } from 'node:module';
import { mkdtemp, writeFile, readFile, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const { buildAppsAuth } = createRequire(import.meta.url)('../scripts/build-app-auth.cjs');
const clientId = 'distribution.apps.googleusercontent.com';

it('builds native distributor identity into src-tauri/apps-auth.json without bundling tokens or secrets', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'openonyx-app-auth-'));
  try {
    await mkdir(join(directory, 'src-tauri'), { recursive: true });
    await writeFile(
      join(directory, '.env.local'),
      `OPENONYX_GOOGLE_CLIENT_ID=${clientId}\nOPENONYX_GOOGLE_CLIENT_SECRET=desktop-public-compatibility\nOPENONYX_PASSWORD_STORE=gnome-libsecret\nACCESS_TOKEN=private-access\nREFRESH_TOKEN=private-refresh\nUNRELATED_SECRET=private\n`,
    );
    const file = buildAppsAuth(directory, {}, true);
    expect(file).toBe(join(directory, 'src-tauri', 'apps-auth.json'));
    const config = JSON.parse(await readFile(file, 'utf8'));
    expect(config).toEqual({ version: 1, googleDrive: { clientId } });
    const serialized = await readFile(file, 'utf8');
    expect(serialized).not.toContain('clientSecret');
    expect(serialized).not.toContain('client_secret');
    expect(serialized).not.toContain('desktop-public-compatibility');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

it('fails distribution builds missing app identity and allows honest unconfigured development builds', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'openonyx-app-auth-'));
  try {
    expect(() => buildAppsAuth(directory, {}, true)).toThrow('Distribution requires');
    const file = buildAppsAuth(directory, {});
    const config = JSON.parse(await readFile(file, 'utf8'));
    expect(config).toEqual({ version: 1, googleDrive: { clientId: '' } });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

it('packages only the public broker URL and rejects unsafe endpoint configuration', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'openonyx-app-auth-'));
  try {
    const tokenBrokerUrl = 'https://project.supabase.co/functions/v1/google-drive-auth';
    const file = buildAppsAuth(
      directory,
      { OPENONYX_GOOGLE_CLIENT_ID: clientId, VITE_SUPABASE_URL: 'https://project.supabase.co/' },
      true,
    );
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({
      version: 1,
      googleDrive: { clientId, tokenBrokerUrl },
    });
    expect(() =>
      buildAppsAuth(directory, {
        OPENONYX_GOOGLE_CLIENT_ID: clientId,
        OPENONYX_GOOGLE_TOKEN_BROKER_URL: 'https://evil.example/token',
      }),
    ).toThrow('service URL');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
