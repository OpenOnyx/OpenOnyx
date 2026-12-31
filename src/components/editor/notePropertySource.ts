import type { Text } from "@codemirror/state";

// Only replace a leading, bounded mapping. Horizontal rules, unfinished
// headers and documents without YAML remain ordinary editable Markdown.
const limit = 65536;
const keyLine = /^([\p{L}\p{N}_][\p{L}\p{N}_ .-]*?)\s*:(?:[ \t]+|$)/u;

export function propertyHeader(source: string) {
  if (!/^\uFEFF?---[ \t]*[\r\n]/.test(source)) return;
  const header = /^\uFEFF?---[ \t]*(?:\r\n?|\n)([\s\S]*?)^(?:---|\.\.\.)[ \t]*(?:\r\n?|\n|$)/m.exec(source.slice(0, limit + 1));
  if (!header || header[0].length > limit) return;
  const lines = header[1].split(/\r\n?|\n/);
  const first = lines.find(line => line.trim() && !line.trimStart().startsWith("#"));
  if (first && !keyLine.test(first)) return;
  return { raw: header[0], lines: lines.slice(0, -1) };
}

export function propertyLayout(doc: Text) {
  if (doc.length < 7 || doc.sliceString(0, 3) !== "---") return;
  const header = propertyHeader(doc.sliceString(0, Math.min(doc.length, limit + 1)));
  if (!header) return;
  const from = header.raw.length;
  const first = doc.lineAt(from);
  let title = first;
  while (title.number < doc.lines && !title.text.trim()) title = doc.line(title.number + 1);
  const next = title.number < doc.lines ? doc.line(title.number + 1) : null;
  const anchor = /^ {0,3}#(?:\s|$)/.test(title.text) ? title.to
    : next && /^ {0,3}=+\s*$/.test(next.text) ? next.to : from;
  return { from, anchor, inspectTo: next?.to ?? title.to };
}

interface Token { from: number; to: number; raw: string; value: string }
type Style = "plain" | "flow" | "block";
export interface NoteProperty {
  key: string;
  kind: "text" | "tags" | "related" | "date" | "status" | "checkbox" | "number" | "source";
  style: Style;
  tokens: Token[];
  at: number;
  indent?: string;
}

function scalar(raw: string, from: number): Token | undefined {
  let value = raw;
  if (/^'(?:[^']|'')*'$/.test(raw)) value = raw.slice(1, -1).replace(/''/g, "'");
  else if (raw.startsWith('"')) {
    try { value = JSON.parse(raw); } catch { return; }
  } else if (!/^\[\[[^\[\]]+\]\]$/.test(raw) &&
    (/^['!&*|>{%@#]/.test(raw) || /[\[\]{}]|:\s/.test(raw))) return;
  if (/[\r\n\0]/.test(value)) return;
  return { raw, from, to: from + raw.length, value };
}

// Find value boundaries without consuming comments, separators or spaces.
// Nested collections, anchors, aliases and multiline values stay in Source.
function valueText(line: string) {
  let quote = "";
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (quote === '"' && c === "\\") i++;
      else if (c === quote && line[i + 1] === "'" && quote === "'") i++;
      else if (c === quote) quote = "";
    } else if ((c === "'" || c === '"') && (!i || /[\s[,]/.test(line[i - 1]))) quote = c;
    else if (c === "#" && (!i || /\s/.test(line[i - 1]))) return line.slice(0, i).trimEnd();
  }
  return quote ? undefined : line.trimEnd();
}

function property(key: string, value: string | undefined, at: number, body: { line: string; start: number }[]): NoteProperty {
  const source: NoteProperty = { key, kind: "source", tokens: [], style: "plain", at };
  const tokens: Token[] = [];
  let style: Style = "plain", indent: string | undefined;
  if (value === undefined) return source;
  if (body.length) {
    if (value) return source;
    style = "block";
    for (const { line, start } of body) {
      const prefix = /^ *- +/.exec(line)?.[0];
      if (!prefix || (indent && indent !== prefix)) return source;
      indent = prefix;
      const raw = valueText(line.slice(prefix.length));
      const token = raw && scalar(raw, start + prefix.length);
      if (!token) return source;
      tokens.push(token);
    }
  } else if (value.startsWith("[") && !value.startsWith("[[") && value.endsWith("]")) {
    style = "flow";
    at++;
    const inner = value.slice(1, -1);
    if (inner.trim()) {
      let start = 0;
      for (const part of inner.split(",")) {
        const raw = part.trim();
        const token = raw && scalar(raw, at + start + part.indexOf(raw));
        if (!token) return source;
        tokens.push(token);
        start += part.length + 1;
      }
    }
  } else {
    const token = scalar(value, at);
    if (!token) return source;
    tokens.push(token);
  }
  const name = key.toLowerCase().replace(/[ _-]/g, "");
  const one = style === "plain" ? tokens[0] : undefined;
  const related = /^(related(notes)?|links?|parent)$/.test(name) || tokens.some(t => /^\[\[.+\]\]$/.test(t.value));
  const tags = /^(tags?|aliases)$/.test(name);
  const kind = related ? "related" : tags ? "tags" : !one ? "source"
    : /^(true|false)$/i.test(one.raw) ? "checkbox"
    : /^-?\d+(?:\.\d+)?$/.test(one.raw) ? "number"
    : /^\d{4}-\d{2}-\d{2}$/.test(one.value) ? "date"
    : name === "status" ? "status" : "text";
  if ((related || tags) && tokens.some(token => token.value.includes(","))) return source;
  return { key, kind, style, tokens, at, indent };
}

export function noteProperties(header: string) {
  const text = header.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const lines = propertyHeader(text)?.lines ?? [];
  const fields: NoteProperty[] = [];
  let cursor = text.indexOf("\n") + 1;
  for (let i = 0; i < lines.length;) {
    const line = lines[i++];
    const start = cursor;
    cursor += line.length + 1;
    const match = keyLine.exec(line);
    if (!match) continue;
    const body = [];
    while (i < lines.length && /^(?:\s|#|- |$)/.test(lines[i])) {
      const child = lines[i++];
      if (child.trim() && !child.trimStart().startsWith("#")) body.push({ line: child, start: cursor });
      cursor += child.length + 1;
    }
    const field = property(match[1], valueText(line.slice(match[0].length)), start + match[0].length, body);
    // A bare key followed by a comment needs a separating space on insertion.
    if (field.tokens[0]?.raw === "" && line.includes("#")) field.kind = "source";
    fields.push(field);
  }
  const names = new Set<string>();
  const duplicates = new Set<string>();
  for (const field of fields) {
    if (names.has(field.key)) duplicates.add(field.key);
    names.add(field.key);
  }
  for (const field of fields) if (duplicates.has(field.key)) field.kind = "source";
  return { fields, end: cursor };
}

function encode(value: string, old = "") {
  if (/[\r\n\0]/.test(value)) throw new Error("Use one line for each property.");
  if (old.startsWith("'")) return "'" + value.replace(/'/g, "''") + "'";
  if (old.startsWith('"') || !/^[\p{L}\p{N}_][\p{L}\p{N} ._/-]*$/u.test(value)
    || /^(?:true|false|yes|no|null|off|on|[-+]?[0-9.eE]+)$/i.test(value)) return JSON.stringify(value);
  return value;
}

export function addProperty(header: string, key: string, value: string) {
  const { fields, end } = noteProperties(header);
  if (!propertyHeader(header) || !/^[\p{L}][\p{L}\p{N} _-]*$/u.test(key) ||
    fields.some(field => field.key.toLowerCase() === key.toLowerCase())) throw new Error("Choose a unique property name.");
  return [{ from: end, to: end, insert: key + ": " + encode(value) + "\n" }];
}

export function propertyChanges(header: string, field: NoteProperty, value: string) {
  const { tokens, kind, style, at } = field;
  if (kind === "source") throw new Error("Edit this value in Source.");
  const values = kind === "tags" || kind === "related" ? value.split(",").map(item => item.trim()).filter(Boolean) : [value];
  const encoded = values.map((item, index) => {
    const token = tokens[index];
    if (item === token?.value) return token.raw;
    if (kind === "checkbox") {
      if (item !== "true" && item !== "false") throw new Error("Choose true or false.");
      return item;
    }
    if (kind === "number") {
      if (!/^-?\d+(?:\.\d+)?$/.test(item)) throw new Error("Enter a number.");
      return item;
    }
    if (kind === "related" && !/^\[\[.+\]\]$/.test(item)) item = "[[" + item + "]]";
    return encode(item, token?.raw);
  });
  const text = header.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  if (style === "plain") {
    const token = tokens[0];
    const replacement = encoded.length === 1 ? encoded[0] : "[" + encoded.join(", ") + "]";
    const insert = (!token.raw && text[at - 1] === ":" ? " " : "") + replacement;
    return insert === token.raw ? [] : [{ from: token.from, to: token.to, insert }];
  }
  const changes = tokens.flatMap((token, i) => i < encoded.length && token.raw !== encoded[i]
    ? [{ from: token.from, to: token.to, insert: encoded[i] }] : []);
  const last = tokens[tokens.length - 1];
  if (encoded.length > tokens.length) {
    const extra = encoded.slice(tokens.length);
    const from = style === "block" ? text.indexOf("\n", last.to) : last?.to ?? at;
    const insert = style === "block" ? extra.map(item => "\n" + field.indent + item).join("")
      : (tokens.length ? ", " : "") + extra.join(", ");
    changes.push({ from, to: from, insert });
  } else if (encoded.length < tokens.length && style === "block") {
    if (!encoded.length) {
      const insert = (text[at - 1] === ":" ? " " : "") + "[]" + (text[at] === "#" ? " " : "");
      changes.push({ from: at, to: at, insert });
    }
    for (const token of tokens.slice(encoded.length)) {
      const from = text.lastIndexOf("\n", token.from) + 1;
      const to = text.indexOf("\n", token.to) + 1;
      if (!to || text.slice(token.to, to).trim()) throw new Error("Remove commented items in Source to keep their comments.");
      changes.push({ from, to, insert: "" });
    }
  } else if (encoded.length < tokens.length) {
    changes.push({ from: encoded.length ? tokens[encoded.length - 1].to : tokens[0].from, to: last.to, insert: "" });
  }
  return changes;
}
