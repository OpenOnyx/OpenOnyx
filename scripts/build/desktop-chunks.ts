import type { Plugin } from 'vite';
import { mkdir, writeFile } from 'node:fs/promises';

// Vite supplies resolved IDs. Only the innermost dependency owns the module.
function dependency(id: string) {
  const path = id.replace(/\\/g, '/');
  if (!/^(?:[a-z]:)?\//i.test(path) || path.includes('\0')) return;
  const marker = '/node_modules/';
  const start = path.lastIndexOf(marker);
  if (start < 0) return;
  const relative = path.slice(start + marker.length);
  if (/(?:^|\/)\.{0,2}(?:\/|$)/.test(relative)) return;
  const pkg = /^((?:@[\w.-]+\/)?[\w-][\w.-]*)\/.+/.exec(relative)?.[1];
  return pkg && { pkg, file: relative.slice(pkg.length + 1) };
}

export function desktopManualChunks(id: string): string | undefined {
  if (id === '\0commonjsHelpers.js' || id === '\0vite/preload-helper.js') return 'vendor-runtime';
  const [file, query = ''] = id.split(/[?#]/, 2);
  if (/(?:^|&)(?:url|raw|worker|sharedworker)(?:=|&|$)/.test(query)) return;
  if (!/\.[cm]?[jt]sx?$/i.test(file)) return;
  const dep = dependency(file);
  if (!dep) return;
  const { pkg } = dep;

  // Keep Mermaid's dynamic renderers and their optional parsers and layouts
  // out of the common first-diagram request. Rollup follows their import edges.
  if (pkg === 'mermaid' && dep.file.startsWith('dist/chunks/')) return;
  if ((pkg === '@mermaid-js/parser' || pkg === 'cytoscape') && dep.file.startsWith('dist/')) return;

  // Shared by ordinary Markdown and optional diagram code.
  if (pkg === 'dompurify' || pkg === 'uuid') return 'vendor-shared';
  if (pkg === '@xenova/transformers' || /^onnxruntime-(?:web|common|node)$/.test(pkg)) return 'vendor-transformers';
  if (pkg === 'codemirror') return 'vendor-codemirror-legacy';
  if (pkg === '@replit/codemirror-vim') return 'vendor-vim';
  if (pkg.startsWith('@codemirror/') || pkg.startsWith('@lezer/')) return 'vendor-codemirror';
  if (pkg === 'mermaid' || pkg === '@mermaid-js/parser' || /^d3(?:-[\w-]+)?$/.test(pkg)
    || pkg === 'cytoscape' || pkg === 'dagre-d3-es') return 'vendor-diagrams';
  if (pkg === 'katex') return 'vendor-katex';
  if (['yjs', 'lib0', 'y-codemirror.next', 'y-indexeddb', 'y-protocols'].includes(pkg)) return 'vendor-yjs';
  if (pkg === 'react' || pkg === 'react-dom' || pkg === 'scheduler') return 'vendor-react';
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
