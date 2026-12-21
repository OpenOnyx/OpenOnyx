import { readFileSync } from 'node:fs';
import { globSync } from 'node:fs';
import postcss from 'postcss';
import { expect, it } from 'vitest';
import { compactDocumentSelector, compactDocumentStyles, readDocumentUtilities, DOCUMENT_STYLE_CLASS } from '../scripts/build/compact-document-styles';
import { compactDocumentClassNames } from '../src/styles/documentStyleClasses';
import { documentTailwindClasses } from '../src/styles/documentTailwindClasses';
import { themeClasses } from '../src/styles/themeClasses';

const escapeClass = (value: string) => '.' + value.replace(/[^a-zA-Z0-9_-]/g, character => '\\' + character);

it('compacts every root utility while retaining native, theme, and ordinary classes', () => {
  const utilities = readDocumentUtilities();
  const sources = [documentTailwindClasses, themeClasses];
  expect(utilities).toEqual(new Set(sources.join(' ').split(/\s+/).filter(name => name.startsWith('['))));
  for (const source of sources) {
    for (const name of source.split(/\s+/).filter(name => name.startsWith('['))) {
      expect(utilities.has(name)).toBe(true);
      expect(compactDocumentSelector(escapeClass(name), utilities)).toBe(`.${DOCUMENT_STYLE_CLASS}`);
    }
  }
  const compact = compactDocumentClassNames('tauri-desktop theme-dark', ...sources);
  expect(compact.length).toBeLessThan(2000);
  expect(compact.split(' ')).toEqual(expect.arrayContaining([DOCUMENT_STYLE_CLASS, 'tauri-desktop', 'theme-dark']));
  expect(compact.split(' ').some(name => name.startsWith('['))).toBe(false);
});

it('does not rewrite quoted selector values or unrelated utilities and handles CSS escapes', () => {
  const classes = new Set(['[--x:red]']);
  const selector = `${escapeClass('[--x:red]')}[data-example="${escapeClass('[--x:red]')}"] > .other:is(.nested)`;
  expect(compactDocumentSelector(selector, classes)).toBe(`.${DOCUMENT_STYLE_CLASS}[data-example="${escapeClass('[--x:red]')}"] > .other:is(.nested)`);
  expect(compactDocumentSelector('.\\5b --x\\3a red\\5d ', classes)).toBe(`.${DOCUMENT_STYLE_CLASS}`);
});

it('preserves cascade, importance, conditions and declaration order when combining root rules', async () => {
  const utilities = Array.from(readDocumentUtilities());
  const a = escapeClass(utilities[0]), b = escapeClass(utilities[1]);
  const css = `@layer utilities { ${a}{color:red!important} ${b}{color:blue} .ordinary{color:green} ${a}{color:yellow} @media(min-width:700px){${a}{padding:1px}${b}{margin:2px}} }`;
  const { root } = await postcss([compactDocumentStyles(process.cwd())]).process(css, { from: undefined });
  const layer = root.first! as postcss.AtRule;
  expect(layer.nodes).toHaveLength(4);
  const first = layer.nodes![0] as postcss.Rule;
  expect(first.selector).toBe(`.${DOCUMENT_STYLE_CLASS}`);
  expect(first.nodes.map(node => node.toString())).toEqual(['color:red!important', 'color:blue']);
  expect((layer.nodes![1] as postcss.Rule).selector).toBe('.ordinary');
  expect((layer.nodes![2] as postcss.Rule).nodes[0].toString()).toBe('color:yellow');
  const media = layer.nodes![3] as postcss.AtRule;
  expect(media.params).toBe('(min-width:700px)');
  expect(media.nodes).toHaveLength(1);
});

it('keeps compacted utilities exclusive to document styles so local component scopes cannot change', () => {
  const utilities = readDocumentUtilities();
  const definitions = new Set(['src/styles/documentTailwindClasses.ts', 'src/styles/themeClasses.ts']);
  const collisions: string[] = [];
  for (const file of globSync('src/**/*.{ts,tsx}')) {
    if (definitions.has(file.replaceAll('\\', '/'))) continue;
    const source = readFileSync(file, 'utf8');
    for (const name of utilities) if (source.includes(name)) collisions.push(`${file}: ${name}`);
  }
  expect(collisions).toEqual([]);
});
