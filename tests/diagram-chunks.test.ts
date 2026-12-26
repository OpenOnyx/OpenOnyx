import { expect, it } from 'vitest';
import { desktopManualChunks as chunk } from '../scripts/build/desktop-chunks';

it('leaves optional diagram implementations to their native import boundaries', () => {
  for (const prefix of ['/neutral', '/react-tauri-optimization', 'C:/mermaid/node_modules/outer']) {
    const id = (file: string) => (prefix + '/node_modules/' + file)
      .replaceAll('/', prefix.startsWith('C:') ? '\\' : '/');
    for (const file of [
      'mermaid/dist/chunks/mermaid.core/elk-HASH.mjs',
      'mermaid/dist/chunks/mermaid.core/sequenceDiagram-HASH.mjs?v=1',
      '@mermaid-js/parser/dist/mermaid-parser.core.mjs',
      'cytoscape/dist/cytoscape.esm.mjs',
      'cytoscape-fcose/cytoscape-fcose.js',
      'cytoscape-cose-bilkent/cytoscape-cose-bilkent.js',
    ]) expect(chunk(id(file))).toBeUndefined();
    expect(chunk(id('mermaid/dist/mermaid.core.mjs'))).toBe('vendor-diagrams');
    expect(chunk(id('mermaid/dist/chunks/node_modules/react/index.js'))).toBe('vendor-react');
  }
});
