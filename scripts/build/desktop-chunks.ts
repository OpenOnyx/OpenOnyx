import type { Plugin } from 'vite';
import { mkdir, writeFile } from 'node:fs/promises';

export function desktopManualChunks(id: string): string | undefined {
  // A stylesheet or URL export must not pull its package's JavaScript into
  // the entry graph (the globally imported KaTeX CSS used to do this).
  if (/\.(?:css|scss|sass|less)(?:\?|$)/.test(id) || /[?&](?:url|worker)(?:&|$)/.test(id)) return;
  // Shared helpers must not live in an optional feature chunk: otherwise even
  // the first React import pulls that entire feature into the startup graph.
  if (id.includes('commonjsHelpers') || id.includes('vite/preload-helper')) return 'vendor-runtime';
  if (!id.includes('node_modules')) return;
  // Both Markdown and Mermaid use these. Giving them to Mermaid would make
  // ordinary notes import the diagram engine just to sanitize HTML or make IDs.
  if (/[/\\]node_modules[/\\](?:dompurify|uuid)[/\\]/.test(id)) return 'vendor-shared';
  if (id.includes('@xenova') || id.includes('onnxruntime')) return 'vendor-transformers';
  if (/[/\\]node_modules[/\\]codemirror[/\\]/.test(id)) return 'vendor-codemirror-legacy';
  if (id.includes('@replit/codemirror-vim')) return 'vendor-vim';
  if (id.includes('@codemirror') || id.includes('@lezer')) return 'vendor-codemirror';
  if (id.includes('mermaid') || id.includes('d3') || id.includes('cytoscape') || id.includes('dagre')) return 'vendor-diagrams';
  if (id.includes('katex')) return 'vendor-katex';
  if (/[/\\]node_modules[/\\](?:yjs|y-[^/\\]+|lib0)[/\\]/.test(id)) return 'vendor-yjs';
  if (id.includes('react')) return 'vendor-react';
}

export function startupBundleAudit(): Plugin {
  return {
    name: 'openonyx-startup-bundle-audit',
    async generateBundle(_options, bundle) {
      if (process.env.OPENONYX_BUNDLE_AUDIT !== '1') return;
      const chunks = Object.values(bundle).filter(item => item.type === 'chunk').map(chunk => ({
        file: chunk.fileName, entry: chunk.isEntry, imports: chunk.imports,
        dynamicImports: chunk.dynamicImports, bytes: Buffer.byteLength(chunk.code),
        modules: Object.entries(chunk.modules).map(([id, info]) => ({ id: id.replace(process.cwd(), '$PROJECT'), bytes: info.renderedLength }))
          .sort((a, b) => b.bytes - a.bytes),
      }));
      // Diagnostic module inventories are build artifacts, not desktop assets.
      await mkdir('scratch/bundle', { recursive: true });
      await writeFile('scratch/bundle/startup-analysis.json', JSON.stringify(chunks, null, 2));
    },
  };
}
