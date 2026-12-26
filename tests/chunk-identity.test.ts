import { expect, it } from 'vitest';
import { desktopManualChunks as chunk } from '../scripts/build/desktop-chunks';

const prefixes = ['neutral', 'react-tauri-optimization', 'codemirror-workspace', 'yjs-project',
  'vendor-shared', 'pdf-workspace', '@codemirror', '@lezer', '@xenova', 'onnxruntime',
  'katex', 'mermaid', 'd3', 'cytoscape', 'dagre', 'commonjsHelpers', 'vite/preload-helper'];
const groups: Record<string, string[]> = {
  react: ['react', 'react-dom', 'scheduler'],
  shared: ['uuid', 'dompurify'],
  transformers: ['@xenova/transformers', 'onnxruntime-web', 'onnxruntime-common', 'onnxruntime-node'],
  codemirror: ['@codemirror/view', '@lezer/common'],
  'codemirror-legacy': ['codemirror'],
  vim: ['@replit/codemirror-vim'],
  diagrams: ['mermaid', '@mermaid-js/parser', 'd3', 'd3-force', 'cytoscape', 'dagre-d3-es'],
  katex: ['katex'],
  yjs: ['lib0', 'yjs', 'y-protocols', 'y-codemirror.next', 'y-indexeddb'],
};

it.each(['pdfjs-dist/legacy/build/pdf.mjs', 'elkjs/lib/elk.bundled.js'])('keeps %s automatic in React-named checkouts', dep => {
  expect(chunk('/neutral/node_modules/' + dep)).toBeUndefined();
  expect(chunk('/react-tauri-optimization/node_modules/' + dep)).toBeUndefined();
});

it.each(prefixes)('routes only dependency identities under %s', prefix => {
  for (const win of [false, true]) {
    const id = (s: string) => {
      const path = '/' + prefix + '/node_modules/' + s;
      return win ? 'C:' + path.replaceAll('/', '\\') : path;
    };
    for (const [group, packages] of Object.entries(groups)) {
      for (const pkg of packages) {
        expect(chunk(id(pkg + '/index.js?v=react'))).toBe('vendor-' + group);
      }
    }
    for (const pkg of ['lucide-react', 'reactive', 'react-colorful', '@other/react', 'unrelated',
      'mermaidish', 'y-fiction', 'pdfjs-dist', 'elkjs', 'some-d3', 'react/node_modules/unknown']) {
      expect(chunk(id(pkg + '/react/katex/mermaid.js'))).toBeUndefined();
    }
    expect(chunk(id('uuid/node_modules/yjs/dist/index.js'))).toBe('vendor-yjs');
    expect(chunk(id('.pnpm/react@19/node_modules/react/index.js'))).toBe('vendor-react');
  }
});

it('distinguishes runtime virtual IDs from filenames and excludes non-code exports', () => {
  for (const id of ['\0commonjsHelpers.js', '\0vite/preload-helper.js']) expect(chunk(id)).toBe('vendor-runtime');
  for (const id of ['src/react.ts', '/react/node_modules-mock/react/index.js', 'virtual:/node_modules/react/x.js',
    '\0unrelated/node_modules/react/x.js', '/src/commonjsHelpers.js', '/src/vite/preload-helper.js',
    '/node_modules/', '/node_modules/@codemirror/', '/node_modules/react/../other.js', '/node_modules/react/',
    '/node_modules/react/index.js?worker&inline', '/node_modules/react/foo.js?v=1&url',
    '/node_modules/react/worker.js?sharedworker', '/node_modules/react/index.js?raw', '/node_modules/react/icon.svg',
    '/node_modules/react/a.scss?inline', '/node_modules/react/a.less', '/node_modules/katex/a.css',
    '/src/index.js?import=/node_modules/react/file.js']) expect(chunk(id)).toBeUndefined();
});
