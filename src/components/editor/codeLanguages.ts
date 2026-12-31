import { javascriptLanguage, jsxLanguage, tsxLanguage, typescriptLanguage } from "@codemirror/lang-javascript";
import { cssLanguage } from "@codemirror/lang-css";
import { htmlLanguage } from "@codemirror/lang-html";
import { StreamLanguage, type Language } from "@codemirror/language";

// Small offline tokenizers for common snippets without a bundled grammar.
// Both CodeMirror and Read use the same parser. No evaluation or downloads.
function tokens(name: string, comment: RegExp, keywords: string) {
  const words = new Set(keywords.split(" "));
  return StreamLanguage.define({
    name,
    token(stream) {
      if (stream.eatSpace()) return null;
      if (stream.match(comment)) { stream.skipToEnd(); return "comment"; }
      if (stream.match(/^(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')/)) return "string";
      if (stream.match(/^(?:0x[\da-f]+|\d+(?:\.\d+)?)/i)) return "number";
      if (stream.match(/^[\w$]+/)) return words.has(stream.current().toLowerCase()) ? "keyword" : null;
      stream.next();
      return null;
    },
  });
}

const python = tokens("python", /^#/, "and as assert async await break class continue def del elif else except false finally for from global if import in is lambda match case none nonlocal not or pass raise return true try while with yield");
const shell = tokens("shell", /^#/, "if then else elif fi do done for while in case esac function return echo export local set unset exit");
const sql = tokens("sql", /^--/, "select from where as order by asc desc group join left right inner outer on distinct count sum avg insert into values update set delete create table alter drop and or not null union limit having case when then else end");
const cLike = tokens("c-like", /^\/\//, "int char double void string bool boolean let mut struct auto const class public private protected static include package using namespace return fn func for while do if else switch case break continue true false null import use enum match impl new try catch finally throw interface extends");

export const codeLanguages: { key: string; name: string; parser: Language | null; aliases?: string[] }[] = [
  { key: "text", name: "Plain text", parser: null, aliases: ["txt", "plaintext"] },
  { key: "js", name: "JavaScript", parser: javascriptLanguage, aliases: ["javascript", "mjs", "cjs"] },
  { key: "ts", name: "TypeScript", parser: typescriptLanguage, aliases: ["typescript"] },
  { key: "jsx", name: "JSX", parser: jsxLanguage },
  { key: "tsx", name: "TSX", parser: tsxLanguage },
  { key: "css", name: "CSS", parser: cssLanguage },
  { key: "html", name: "HTML", parser: htmlLanguage },
  { key: "json", name: "JSON", parser: javascriptLanguage },
  { key: "python", name: "Python", parser: python, aliases: ["py"] },
  { key: "sql", name: "SQL", parser: sql },
  { key: "bash", name: "Bash", parser: shell },
  { key: "sh", name: "Shell", parser: shell, aliases: ["shell", "zsh"] },
  { key: "c", name: "C", parser: cLike },
  { key: "cpp", name: "C++", parser: cLike, aliases: ["c++"] },
  { key: "go", name: "Go", parser: cLike },
  { key: "java", name: "Java", parser: cLike },
  { key: "rust", name: "Rust", parser: cLike, aliases: ["rs"] },
];

const byKey = new Map(codeLanguages.flatMap(entry =>
  [entry.key, ...entry.aliases ?? []].map(key => [key, entry] as const)));

export function languageEntry(info: string) {
  return byKey.get(info.trim().split(/\s+/, 1)[0].toLowerCase() || "text");
}

export function codeLanguage(info: string) {
  return languageEntry(info)?.parser ?? null;
}

export function languageLabel(info: string) {
  return languageEntry(info)?.name ?? info.slice(0, 32);
}
