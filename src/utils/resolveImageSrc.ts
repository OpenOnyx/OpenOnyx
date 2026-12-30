import { convertFileSrc } from '@tauri-apps/api/core';

/** Formats long image paths, remote URLs, and data URIs into compact UI labels. */
export function formatShortImageSrc(src: string, maxLength = 42): string {
  if (!src) return '';
  let trimmed = src.trim();
  if (trimmed.startsWith('<') && trimmed.endsWith('>')) {
    trimmed = trimmed.slice(1, -1).trim();
  }
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('data:image/') || lower.includes(';base64,')) {
    const semi = trimmed.indexOf(';');
    const comma = trimmed.indexOf(',');
    const prefix = trimmed.slice(0, semi > 0 ? semi : comma > 0 ? comma : 24);
    const payloadLen = comma >= 0 ? Math.max(0, trimmed.length - comma - 1) : 0;
    const kb = payloadLen > 0 ? Math.max(1, Math.round((payloadLen * 3) / 4 / 1024)) : 0;
    return kb > 0 ? `${prefix} (~${kb} KB)` : `${prefix};…`;
  }
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      const lastSeg = parsed.pathname.split('/').filter(Boolean).pop() || '';
      const compact = lastSeg ? `${parsed.host}/…/${lastSeg}` : parsed.host;
      if (trimmed.length <= maxLength) return trimmed;
      if (compact.length <= maxLength) return compact;
      const keep = Math.max(10, Math.floor((maxLength - 1) / 2));
      return `${compact.slice(0, keep)}…${compact.slice(-keep)}`;
    } catch {
      // fall through to path compaction
    }
  }
  if (trimmed.length <= maxLength) return trimmed;
  const parts = trimmed.split('/').filter(Boolean);
  if (parts.length >= 3) {
    const compact = `${parts[0]}/…/${parts[parts.length - 1]}`;
    if (compact.length <= maxLength) return compact;
  }
  const head = Math.max(12, Math.floor((maxLength - 1) / 2));
  const tail = Math.max(10, maxLength - head - 1);
  return `${trimmed.slice(0, head)}…${trimmed.slice(-tail)}`;
}

/**
 * Resolves a local image path to an absolute file:// URI or vault:// protocol URL
 * relative to the current vault path.
 */
export function resolveVaultImageSrc(src: string): string {
  if (!src) return src;

  let trimmed = src.trim();

  // Strip wrapping angle brackets if present e.g. <data:image/...>
  if (trimmed.startsWith('<') && trimmed.endsWith('>')) {
    trimmed = trimmed.slice(1, -1).trim();
  }

  // Handle potential typos or missing prefixes in base64 strings (e.g. "drata:image/..." or raw base64)
  if (trimmed.includes(';base64,')) {
    if (!trimmed.startsWith('data:')) {
      const base64Idx = trimmed.indexOf(';base64,');
      const mimePart = trimmed.slice(0, base64Idx);
      const colonIdx = mimePart.lastIndexOf(':');
      const mimeType = colonIdx !== -1 ? mimePart.slice(colonIdx + 1) : 'image/png';
      return `data:${mimeType};base64,${trimmed.slice(base64Idx + 8)}`;
    }
    return trimmed;
  }

  // Tauri rewrites custom protocol URLs differently on Windows and Linux.
  if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window && /^vault:\/\/local\//i.test(trimmed)) {
    try {
      return convertFileSrc(decodeURIComponent(trimmed.replace(/^vault:\/\/local\//i, '')), 'vault');
    } catch {
      return trimmed;
    }
  }

  // Return early if it's already an absolute URL, blob, data URI, file://, or vault://
  if (
    /^(https?|data|file|blob|vault):/i.test(trimmed) ||
    trimmed.startsWith('data:') ||
    trimmed.includes(':image/') ||
    trimmed.length > 500
  ) {
    return trimmed;
  }

  // Use the custom vault:// protocol which handles
  // both exact paths and filename searching across the vault
  let urlPath = trimmed.replace(/^(?:\.\/)+/, '').replace(/^\/+/, '');

  if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
    return convertFileSrc(urlPath, 'vault');
  }

  // URL encode the path segments to handle spaces properly
  // but keep slashes intact so paths work
  const segments = urlPath.split('/').map(encodeURIComponent);
  // Prepend 'local/' as the host part because custom protocols with standard: true
  // lowercase the host part. This ensures the case-sensitive filename is preserved in the path.
  return `vault://local/${segments.join('/')}`;
}

/** Cover leaves negative free space on the cropped axis and zero on the
 * other. Limit each pan to the actual overflow without measuring the DOM. */
export function imageCoverPosition(x: number, y: number): string {
  const axis = (offset: number) => `clamp(100%, 50% + ${Math.round(offset)}px, 0%)`;
  return `${axis(x)} ${axis(y)}`;
}
