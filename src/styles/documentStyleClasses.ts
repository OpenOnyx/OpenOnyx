export const DOCUMENT_STYLE_CLASS = 'oo-document-root';

/** Paired with the PostCSS document style transform in vite.config.ts. */
export function compactDocumentClassNames(...sources: string[]): string {
  const classes = new Set([DOCUMENT_STYLE_CLASS]);
  for (const source of sources) {
    for (const name of source.split(/\s+/)) {
      if (name && !name.startsWith('[')) classes.add(name);
    }
  }
  return Array.from(classes).join(' ');
}
