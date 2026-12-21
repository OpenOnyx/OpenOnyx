import { mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build, normalizePath } from 'vite';
import { expect, it } from 'vitest';
import { compactDocumentRuntime } from '../scripts/build/compact-document-styles';
import { compactDocumentClassNames } from '../src/styles/documentStyleClasses';
import { documentTailwindClasses } from '../src/styles/documentTailwindClasses';
import { themeClasses } from '../src/styles/themeClasses';

it('ships the same active root classes without the discarded utility definitions', async () => {
  const root = process.cwd();
  const scratch = path.join(root, 'scratch'); await mkdir(scratch, { recursive: true });
  const directory = await mkdtemp(path.join(scratch, 'document-build-test-'));
  try {
    const input = path.join(directory, 'source.mjs');
    const source = ['documentTailwindClasses', 'themeClasses'].map(name =>
      `export {${name}} from ${JSON.stringify(normalizePath(path.join(root, 'src/styles', name + '.ts')))};`).join('\n');
    await writeFile(input, source);
    const built = await build({ configFile: false, logLevel: 'silent', plugins: [compactDocumentRuntime(root)],
      build: { write: false, rollupOptions: { input, preserveEntrySignatures: 'strict', output: { entryFileNames: 'entry.mjs' } } },
    });
    if (!('output' in built)) throw new Error('Expected one production bundle');
    const chunk = built.output.find(item => item.type === 'chunk' && item.isEntry);
    if (!chunk || chunk.type !== 'chunk') throw new Error('Missing entry chunk');
    expect(Buffer.byteLength(chunk.code)).toBeLessThan(5000);
    expect(chunk.code).not.toContain('[--');
    const file = path.join(directory, 'entry.mjs'); await writeFile(file, chunk.code);
    const actual = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e',
      `const c=await import(${JSON.stringify(pathToFileURL(file).href)}); console.log(JSON.stringify([c.documentTailwindClasses,c.themeClasses]));`,
    ], { encoding: 'utf8' }));
    expect(actual).toEqual([compactDocumentClassNames(documentTailwindClasses), compactDocumentClassNames(themeClasses)]);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
