// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
const convert = vi.hoisted(() => vi.fn((path: string, protocol: string) => `${protocol}:converted:${path}`));
vi.mock('@tauri-apps/api/core', () => ({ convertFileSrc: convert }));
import { resolveVaultImageSrc } from '../src/utils/resolveImageSrc';
afterEach(() => { delete (window as any).__TAURI_INTERNALS__; convert.mockClear(); });
it('uses the Tauri custom protocol for relative and legacy image URLs', () => {
  (window as any).__TAURI_INTERNALS__ = {};
  expect(resolveVaultImageSrc('attachments/my photo.png')).toBe('vault:converted:attachments/my photo.png');
  expect(resolveVaultImageSrc('vault://local/attachments/my%20photo.png')).toBe('vault:converted:attachments/my photo.png');
});
