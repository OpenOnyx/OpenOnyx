import { javascriptLanguage, jsxLanguage, tsxLanguage, typescriptLanguage } from "@codemirror/lang-javascript";
import { cssLanguage } from "@codemirror/lang-css";
import { htmlLanguage } from "@codemirror/lang-html";
import { foldEffect, foldedRanges, syntaxTree, unfoldEffect, type Language } from "@codemirror/language";
import { WidgetType, type EditorView } from "@codemirror/view";
import { classHighlighter, highlightTree } from "@lezer/highlight";
import { ChevronDown, Copy, WrapText, createElement } from "lucide";
import { getAPI } from "../../utils/api";
import "./codeTools.css";

// Reuse the parsers already bundled by CodeMirror's Markdown support.
const languages = new Map<string, [string, Language]>([
  ["js", ["JavaScript", javascriptLanguage]], ["javascript", ["JavaScript", javascriptLanguage]],
  ["ts", ["TypeScript", typescriptLanguage]], ["typescript", ["TypeScript", typescriptLanguage]],
  ["jsx", ["JSX", jsxLanguage]], ["tsx", ["TSX", tsxLanguage]],
  ["css", ["CSS", cssLanguage]], ["html", ["HTML", htmlLanguage]],
]);
const labels = new Map([["py", "Python"], ["python", "Python"], ["json", "JSON"], ["sql", "SQL"],
  ["sh", "Shell"], ["bash", "Bash"], ["cpp", "C++"], ["rust", "Rust"], ["java", "Java"]]);

function languageKey(info: string) {
  return info.trim().split(/\s+/, 1)[0].toLowerCase();
}

export function codeLanguage(info: string) {
  return languages.get(languageKey(info))?.[1] ?? null;
}

export function highlightSnippet(code: HTMLElement, info: string) {
  const language = codeLanguage(info);
  // Preserve existing markup such as comments and plugin decorations.
  if (!language || code.childElementCount || (code.textContent?.length ?? 0) > 32_768) return;
  const text = code.textContent ?? "";
  const fragment = document.createDocumentFragment();
  let offset = 0;
  highlightTree(language.parser.parse(text), classHighlighter, (from, to, classes) => {
    if (offset < from) fragment.append(text.slice(offset, from));
    const token = document.createElement("span");
    token.className = classes;
    token.textContent = text.slice(from, to);
    fragment.append(token);
    offset = to;
  });
  if (offset < text.length) fragment.append(text.slice(offset));
  code.replaceChildren(fragment);
}

function iconButton(label: string, icon: typeof Copy) {
  const button = document.createElement("button");
  button.type = "button";
  button.setAttribute("aria-label", label);
  button.title = label;
  button.append(createElement(icon, { width: 15, height: 15, "aria-hidden": "true" }));
  return button;
}

export function codeTools(info: string, source: () => string, collapsed: boolean, toggle: () => void, wrap?: () => boolean) {
  const tools = document.createElement("span");
  tools.className = "note-code-tools";
  const key = languageKey(info);
  const language = languages.get(key)?.[0] || labels.get(key) || info.slice(0, 32) || "Code";
  const fold = iconButton("Collapse code", ChevronDown);
  fold.className = "note-code-fold";
  fold.dataset.language = language;
  const setCollapsed = (value: boolean) => {
    fold.title = value ? "Expand code" : "Collapse code";
    fold.setAttribute("aria-label", fold.title + " · " + language);
    fold.setAttribute("aria-expanded", String(!value));
  };
  setCollapsed(collapsed);
  fold.onclick = () => {
    collapsed = !collapsed;
    setCollapsed(collapsed);
    toggle();
  };
  tools.append(fold);
  if (wrap) {
    const lines = iconButton("Wrap lines", WrapText);
    lines.setAttribute("aria-pressed", "false");
    lines.onclick = () => lines.setAttribute("aria-pressed", String(wrap()));
    tools.append(lines);
  }
  const copy = iconButton("Copy code", Copy);
  copy.className = "note-code-copy";
  copy.setAttribute("aria-live", "polite");
  let timer: number | undefined;
  copy.onclick = async () => {
    try {
      await getAPI().writeClipboardText(source());
      copy.title = "Copied";
    } catch {
      copy.title = "Copy failed";
    }
    copy.setAttribute("aria-label", copy.title);
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      copy.title = "Copy code";
      copy.setAttribute("aria-label", copy.title);
    }, 1600);
  };
  tools.append(copy);
  return tools;
}

export function isCodeFolded(view: EditorView, pos: number) {
  let folded = false;
  foldedRanges(view.state).between(pos, pos, from => { if (from === pos) folded = true; });
  return folded;
}

export class CodeToolsWidget extends WidgetType {
  constructor(readonly info: string, readonly collapsed: boolean) { super(); }
  eq(other: CodeToolsWidget) { return this.info === other.info && this.collapsed === other.collapsed; }

  toDOM(view: EditorView) {
    // Look up offsets on activation. A reused widget may have moved with an edit.
    const range = () => {
      const { state } = view;
      const line = state.doc.lineAt(view.posAtDOM(tools));
      const fence = syntaxTree(state).resolve(line.from + line.text.search(/\S/), 1).parent;
      const last = fence?.lastChild;
      if (fence?.name !== "FencedCode" || last?.name !== "CodeMark" || last.from <= line.to) return null;
      return { from: line.to, to: state.doc.lineAt(last.from).to, end: state.doc.lineAt(last.from).from };
    };
    const tools: HTMLElement = codeTools(this.info, () => {
      const block = range();
      if (!block) throw new Error("Incomplete code block");
      return view.state.sliceDoc(block.from + 1, block.end);
    }, this.collapsed, () => {
      const block = range();
      if (!block) return;
      const { from, to } = block;
      const { head } = view.state.selection.main;
      const restore = tools.contains(document.activeElement);
      view.dispatch({
        effects: (this.collapsed ? unfoldEffect : foldEffect).of({ from, to }),
        ...(from < head && head < to ? { selection: { anchor: from } } : {}),
      });
      if (restore) {
        const line = view.domAtPos(from).node;
        const button = (line instanceof Element ? line : line.parentElement)?.closest(".cm-line")?.querySelector<HTMLButtonElement>(".note-code-fold");
        if (button) button.focus({ preventScroll: true });
        else view.focus();
      }
    });
    return tools;
  }
}
