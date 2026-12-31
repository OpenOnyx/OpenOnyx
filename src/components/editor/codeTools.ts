import { foldEffect, foldedRanges, syntaxTree, unfoldEffect } from "@codemirror/language";
import { WidgetType, EditorView } from "@codemirror/view";
import { classHighlighter, highlightTree } from "@lezer/highlight";
import { Check, ChevronDown, Copy, ListOrdered, Maximize2, WrapText, createElement } from "lucide";
import { getAPI } from "../../utils/api";
import { codeLanguage, languageLabel } from "./codeLanguages";
import { setCodeDisplay, type CodeDisplay, type CodeRequest } from "./codeFence";
import "./codeTools.css";

// Number only logical lines. Empty, aria-hidden markers and syntax spans never
// add text to selections, clipboard content or the note itself.
export function highlightSnippet(code: HTMLElement, info: string, numbers = false) {
  const text = code.textContent ?? "";
  const fragment = document.createDocumentFragment();
  const language = codeLanguage(info);
  let offset = 0;
  let line = 1;
  function marker() {
    const mark = document.createElement("span");
    mark.dataset.codeLine = String(line++);
    mark.setAttribute("aria-hidden", "true");
    fragment.append(mark);
  }
  function append(to: number, classes?: string) {
    const value = text.slice(offset, to);
    offset = to;
    const parts = numbers ? value.split("\n") : [value];
    parts.forEach((part, index) => {
      if (index) {
        fragment.append("\n");
        if (index < parts.length - 1 || part.length || to < text.length) marker();
      }
      if (!part) return;
      if (!classes) fragment.append(part);
      else {
        const token = document.createElement("span");
        token.className = classes;
        token.textContent = part;
        fragment.append(token);
      }
    });
  }
  if (numbers) marker();
  if (language && text.length <= 32_768) {
    highlightTree(language.parser.parse(text), classHighlighter, (from, to, classes) => {
      if (offset < from) append(from);
      append(to, classes);
    });
  }
  if (offset < text.length) append(text.length);
  code.classList.toggle("note-code-numbered", numbers);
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

interface CodeOptions extends CodeDisplay {
  collapsed: boolean;
  toggle: () => void;
  change: (display: CodeDisplay) => void;
  chooseLanguage: boolean;
  line?: () => number | undefined;
  numberable?: boolean;
  expandable?: boolean;
}

export function codeTools(info: string, source: () => string, options: CodeOptions) {
  const tools = document.createElement("span");
  tools.className = "note-code-tools";
  tools.setAttribute("role", "group");
  tools.setAttribute("aria-label", "Code block controls");
  let { collapsed, wrap, numbers } = options;
  const name = languageLabel(info);
  const fold = iconButton("Collapse code", ChevronDown);
  fold.className = "note-code-fold";
  fold.dataset.language = name;
  const setCollapsed = () => {
    fold.title = collapsed ? "Expand code" : "Collapse code";
    fold.setAttribute("aria-label", fold.title + " · " + name);
    fold.setAttribute("aria-expanded", String(!collapsed));
  };
  setCollapsed();
  fold.onclick = () => {
    collapsed = !collapsed;
    setCollapsed();
    options.toggle();
  };
  tools.append(fold);

  function open(action: CodeRequest["action"], opener: HTMLButtonElement) {
    const line = options.line?.();
    if (options.line && line === undefined) return;
    const detail: CodeRequest = { action, opener, text: source(), info, line, wrap, numbers };
    opener.dispatchEvent(new CustomEvent("studio:code-workspace", { bubbles: true, detail }));
  }
  const language = iconButton("Choose language", ChevronDown);
  language.className = "note-code-language";
  language.dataset.language = name;
  language.setAttribute("aria-label", "Choose language · " + name);
  language.setAttribute("aria-haspopup", "dialog");
  language.disabled = !options.chooseLanguage;
  if (language.disabled) language.title = name;
  language.onclick = () => open("language", language);
  tools.append(language);

  const lines = iconButton("Show line numbers", ListOrdered);
  lines.setAttribute("aria-pressed", String(numbers));
  lines.onclick = () => {
    numbers = !numbers;
    lines.setAttribute("aria-pressed", String(numbers));
    options.change({ wrap, numbers });
  };
  if (options.numberable !== false) tools.append(lines);
  const wrapping = iconButton("Wrap lines", WrapText);
  wrapping.setAttribute("aria-pressed", String(wrap));
  wrapping.onclick = () => {
    wrap = !wrap;
    wrapping.setAttribute("aria-pressed", String(wrap));
    options.change({ wrap, numbers });
  };
  const expand = iconButton("Expand code block", Maximize2);
  expand.setAttribute("aria-haspopup", "dialog");
  expand.onclick = () => open("expand", expand);

  const copy = iconButton("Copy code", Copy);
  copy.className = "note-code-copy";
  copy.setAttribute("aria-live", "polite");
  let timer: number | undefined;
  copy.onclick = async () => {
    try {
      await getAPI().writeClipboardText(source());
      copy.title = "Copied";
      copy.replaceChildren(createElement(Check, { width: 15, height: 15, "aria-hidden": "true" }));
    } catch {
      copy.title = "Copy failed";
    }
    copy.setAttribute("aria-label", copy.title);
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      copy.title = "Copy code";
      copy.setAttribute("aria-label", copy.title);
      copy.replaceChildren(createElement(Copy, { width: 15, height: 15, "aria-hidden": "true" }));
    }, 1600);
  };
  tools.append(wrapping);
  if (options.expandable !== false) tools.append(expand);
  tools.append(copy);
  return tools;
}

// CM renders each code line as a sibling. Reveal controls for the hovered
// block only, without wrapping editable lines or touching document state.
function headerAt(target: EventTarget | null) {
  if (!(target instanceof Element)) return null;
  let line: Element | null = target.closest(".cm-live-codeblock-line");
  while (line?.classList.contains("cm-live-codeblock-line")) {
    if (line.classList.contains("cm-live-codeblock-first")) return line.querySelector(".note-code-tools");
    line = line.previousElementSibling;
  }
  return null;
}

export const codeHover = EditorView.domEventObservers({
  mouseover(event) {
    const header = headerAt(event.target);
    header?.setAttribute("data-hover", "");
  },
  mouseout(event) {
    const header = headerAt(event.target);
    if (header && header !== headerAt(event.relatedTarget)) header.removeAttribute("data-hover");
  },
});

export function isCodeFolded(view: EditorView, pos: number) {
  let folded = false;
  foldedRanges(view.state).between(pos, pos, from => { if (from === pos) folded = true; });
  return folded;
}

export class CodeToolsWidget extends WidgetType {
  constructor(readonly info: string, readonly collapsed: boolean, readonly display: CodeDisplay) { super(); }
  eq(other: CodeToolsWidget) {
    return this.info === other.info && this.collapsed === other.collapsed &&
      this.display.numbers === other.display.numbers && this.display.wrap === other.display.wrap;
  }

  toDOM(view: EditorView) {
    // Look up offsets on activation. A reused widget may have moved with an edit.
    const range = () => {
      const { state } = view;
      const line = state.doc.lineAt(view.posAtDOM(tools));
      const fence = syntaxTree(state).resolve(line.from + line.text.search(/\S/), 1).parent;
      const last = fence?.lastChild;
      if (fence?.name !== "FencedCode" || last?.name !== "CodeMark" || last.from <= line.to) return null;
      return { line, from: line.to, to: state.doc.lineAt(last.from).to, end: state.doc.lineAt(last.from).from };
    };
    const update = (effect?: CodeDisplay) => {
      const block = range();
      if (!block) return;
      const { from, to, line } = block;
      const { head } = view.state.selection.main;
      const restore = Array.from(tools.querySelectorAll("button")).findIndex(b => b === document.activeElement);
      view.dispatch(effect ? {
        effects: setCodeDisplay.of({ at: line.from, value: effect }),
      } : {
        effects: (this.collapsed ? unfoldEffect : foldEffect).of({ from, to }),
        ...(from < head && head < to ? { selection: { anchor: from } } : {}),
      });
      if (restore !== -1) {
        const node = view.domAtPos(from).node;
        const parent = (node instanceof Element ? node : node.parentElement)?.closest(".cm-line");
        const button = parent?.querySelectorAll<HTMLButtonElement>(".note-code-tools button")[restore];
        if (button) button.focus({ preventScroll: true });
        else view.focus();
      }
    };
    const tools: HTMLElement = codeTools(this.info, () => {
      const block = range();
      if (!block) throw new Error("Incomplete code block");
      return view.state.sliceDoc(block.from + 1, block.end);
    }, {
      ...this.display,
      collapsed: this.collapsed,
      toggle: () => update(),
      change: update,
      line: () => range()?.line.number,
      chooseLanguage: !view.state.readOnly && view.state.facet(EditorView.editable),
    });
    return tools;
  }
}
