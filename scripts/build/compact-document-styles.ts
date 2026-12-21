import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'postcss';
import type { Plugin as VitePlugin } from 'vite';
import ts from 'typescript';

export const DOCUMENT_STYLE_CLASS = 'oo-document-root';
const DOCUMENT_STYLE_FILES = ['src/styles/documentTailwindClasses.ts', 'src/styles/themeClasses.ts'];
const DOCUMENT_STYLE_EXPORTS = ['documentTailwindClasses', 'themeClasses'];

function readExport(file: string, exportedName: string): string {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const bindings = new Map<string, ts.Expression>();
  const aliases = new Map<string, string>();
  for (const statement of source.statements) {
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name) && declaration.initializer) bindings.set(declaration.name.text, declaration.initializer);
      }
    } else if (ts.isExportDeclaration(statement) && statement.exportClause && ts.isNamedExports(statement.exportClause)) {
      for (const item of statement.exportClause.elements) aliases.set(item.name.text, (item.propertyName || item.name).text);
    }
  }
  // Evaluate only the data format these files use, without executing source.
  const evaluate = (node: ts.Expression | undefined): string | string[] => {
    if (node) {
      if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
      if (ts.isIdentifier(node)) return evaluate(bindings.get(node.text));
      if (ts.isArrayLiteralExpression(node)) return node.elements.map(element => {
        const value = evaluate(element);
        if (typeof value !== 'string') throw new Error(`Nested document style array in ${file}`);
        return value;
      });
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'join') {
        const values = evaluate(node.expression.expression);
        const separator = evaluate(node.arguments[0]);
        if (Array.isArray(values) && typeof separator === 'string') return values.join(separator);
      }
    }
    throw new Error(`Document styles must use string literals, arrays and joins: ${file}`);
  };
  const value = evaluate(bindings.get(aliases.get(exportedName) || exportedName));
  if (typeof value !== 'string') throw new Error(`Expected exported document style string: ${file}`);
  return value;
}

export function readDocumentUtilities(rootDir = process.cwd()): Set<string> {
  // Use only the actual exports: unused theme definitions must stay inactive.
  const values = DOCUMENT_STYLE_FILES.map((file, i) => readExport(path.join(rootDir, file), DOCUMENT_STYLE_EXPORTS[i]));
  return new Set(values.join(' ').split(/\s+/).filter(name => name.startsWith('[')));
}

/** CSS still scans the original definitions. Only the shipped JavaScript uses
 * compact classes, avoiding parsing and splitting the discarded utility data. */
export function compactDocumentRuntime(rootDir: string): VitePlugin {
  const files = DOCUMENT_STYLE_FILES.map(file => path.resolve(rootDir, file));
  return {
    name: 'openonyx-document-runtime',
    apply: 'build',
    enforce: 'pre',
    transform(_code, id) {
      const index = files.findIndex(file => id.replace(/\\/g, '/') === file.replace(/\\/g, '/'));
      if (index === -1) return;
      const exportedName = DOCUMENT_STYLE_EXPORTS[index];
      const ordinary = readExport(files[index], exportedName).split(/\s+/).filter(name => name && !name.startsWith('['));
      const classes = Array.from(new Set([DOCUMENT_STYLE_CLASS, ...ordinary])).join(' ');
      return { code: `export const ${exportedName} = ${JSON.stringify(classes)};`, map: null };
    },
  };
}

/** Replace only complete class tokens, leaving quoted attribute values alone. */
export function compactDocumentSelector(selector: string, classes: Set<string>): string {
  return selector.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\.((?:\\(?:[\da-fA-F]{1,6}[ \t\r\n\f]?|[^\r\n\f])|[-\w\u0080-\uffff])+)/g, (match, name?: string) => {
    if (!name) return match;
    const decoded = name.replace(/\\([\da-fA-F]{1,6})[ \t\r\n\f]?|\\([^\r\n\f])/g, (_: string, hex?: string, escaped?: string) => {
      if (!hex) return escaped!;
      const code = parseInt(hex, 16);
      return code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff) ? '\ufffd' : String.fromCodePoint(code);
    });
    return classes.has(decoded) ? `.${DOCUMENT_STYLE_CLASS}` : match;
  });
}

/** These utilities are all attached to html; retain their one-class specificity
 * without making every DOM style lookup traverse a 200 KB root class list.
 * Keep source theme definitions intact and let Tailwind produce the declarations.
 */
export function compactDocumentStyles(rootDir: string): Plugin {
  let classes = new Set<string>();
  let version = '';
  return {
    postcssPlugin: 'openonyx-document-styles',
    Once(root, { result }) {
      const nextVersion = DOCUMENT_STYLE_FILES.map(file => statSync(path.join(rootDir, file)).mtimeMs).join(':');
      if (nextVersion !== version) {
        classes = readDocumentUtilities(rootDir);
        version = nextVersion;
      }
      for (const file of DOCUMENT_STYLE_FILES) result.messages.push({ type: 'dependency', plugin: 'openonyx-document-styles', file: path.join(rootDir, file) });
      root.walkRules(rule => { rule.selector = compactDocumentSelector(rule.selector, classes); });
      // Only merge adjacent identical selectors, inside the same cascade layer
      // and conditional rule. Declaration order and !important stay intact.
      root.walkRules(rule => {
        const previous = rule.prev();
        if (previous?.type === 'rule' && previous.selector === rule.selector) {
          previous.append(rule.nodes);
          rule.remove();
        }
      });
    },
  };
}
