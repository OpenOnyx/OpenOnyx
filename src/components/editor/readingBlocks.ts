import { createElement, Maximize2 } from "lucide";
import { getAPI } from "../../utils/api";
import "./readingBlocks.css";
import { codeTools, highlightSnippet } from "./codeTools";

function action(label: string, handler: (button: HTMLButtonElement) => void) {
  const button = document.createElement("button");
  button.type = "button";
  button.setAttribute("aria-label", label);
  button.dataset.label = label;
  button.addEventListener("click", () => handler(button));
  return button;
}

function copy(label: string, value: () => string) {
  let timer: number | undefined;
  return action(label, async button => {
    try {
      await getAPI().writeClipboardText(value());
      button.dataset.label = "Copied";
    } catch {
      button.dataset.label = "Copy failed";
    }
    button.setAttribute("aria-label", button.dataset.label);
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      button.dataset.label = label;
      button.setAttribute("aria-label", label);
    }, 1600);
  });
}

// Add controls only after sanitization. Leave code, table cells and note text intact.
export function enhanceReadingBlocks(root: HTMLElement) {
  for (const block of root.querySelectorAll<HTMLElement>("pre, table")) {
    if (block.closest(".reading-block, .mermaid, .katex, .embed-container, table table")) continue;
    const code = block.querySelector<HTMLElement>(":scope > code");
    if (!code && block.tagName !== "TABLE") continue;
    if (code?.classList.contains("language-mermaid")) continue;
    const frame = document.createElement("div");
    frame.className = "reading-block";
    let tools: HTMLElement;
    const content = document.createElement("div");
    content.className = "reading-block-scroll";
    if (code) {
      const info = Array.from(code.classList).find(c => c.startsWith("language-"))?.slice(9) ?? "";
      const plain = !code.childElementCount;
      const workspace = !!root.closest(".editor-preview-scroller");
      if (plain) highlightSnippet(code, info);
      tools = codeTools(info, () => code.textContent ?? "", {
        collapsed: false, wrap: false, numbers: false,
        toggle: () => { content.hidden = !content.hidden; },
        change: ({ wrap, numbers }) => {
          frame.classList.toggle("reading-wrap", wrap);
          if (plain && code.classList.contains("note-code-numbered") !== numbers) {
            highlightSnippet(code, info, numbers);
          }
        },
        chooseLanguage: plain && workspace,
        expandable: workspace,
        numberable: plain,
      });
    } else {
      tools = document.createElement("div");
      tools.className = "reading-block-tools";
      const table = block as HTMLTableElement;
      const count = table.rows.length - (table.tHead?.rows.length ?? 0);
      tools.dataset.kind = count + (count === 1 ? " row" : " rows");
      tools.append(copy("Copy table", () => Array.from(table.rows, row =>
        Array.from(row.cells, cell => (cell.textContent ?? "").replace(/[\t\r\n]+/g, " ").trim()).join("\t")
      ).join("\n")));
      if (root.closest(".editor-preview-scroller")) {
        const expand = action("Expand table", opener => {
          table.dispatchEvent(new CustomEvent("studio:table-workspace", { bubbles: true, detail: { opener } }));
        });
        expand.title = "Expand table";
        expand.removeAttribute("data-label");
        expand.setAttribute("aria-haspopup", "dialog");
        expand.append(createElement(Maximize2, { width: 15, height: 15, "aria-hidden": "true" }));
        tools.append(expand);
      }
    }
    block.replaceWith(frame);
    content.append(block);
    frame.append(tools, content);
  }
  root.querySelectorAll<HTMLElement>(".embed-container[data-embed] > .embed-title").forEach(title => {
    if (title.querySelector("button")) return;
    const button = document.createElement("button");
    button.className = "wiki-link";
    button.type = "button";
    button.dataset.link = title.parentElement!.dataset.embed!;
    if (title.dataset.heading) button.dataset.heading = title.dataset.heading;
    button.textContent = title.textContent;
    button.setAttribute("aria-label", "Open embedded note " + button.textContent);
    title.replaceChildren(button);
  });
}
