// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { marked } from "marked";
import { expect, it, vi } from "vitest";
import { enhanceReadingBlocks } from "../src/components/editor/readingBlocks";
import { sanitizePreviewHtml } from "../src/utils/previewSanitize";

const write = vi.hoisted(() => vi.fn(async (_text: string) => {}));
vi.mock("../src/utils/api", () => ({ getAPI: () => ({ writeClipboardText: write }) }));

it("wraps and copies code without introducing controls into the source or diagram renderer", () => {
  const root = document.createElement("div");
  root.innerHTML = '<pre><code class="language-ts">const x = 2;\n</code></pre><pre><code class="language-mermaid">graph TD</code></pre>';
  enhanceReadingBlocks(root);
  enhanceReadingBlocks(root);
  expect(root.querySelectorAll(".reading-block")).toHaveLength(1);
  expect(root.querySelector(".tok-keyword")?.textContent).toBe("const");
  const fold = root.querySelector<HTMLButtonElement>(".note-code-fold")!;
  expect(fold.dataset.language).toBe("TypeScript");
  fold.click();
  expect(fold.getAttribute("aria-expanded")).toBe("false");
  expect(root.querySelector<HTMLElement>(".reading-block-scroll")!.hidden).toBe(true);
  fold.click();
  expect(root.querySelector<HTMLElement>(".reading-block-scroll")!.hidden).toBe(false);
  const wrap = root.querySelector<HTMLButtonElement>('[aria-label="Wrap lines"]')!;
  wrap.click();
  expect(wrap.getAttribute("aria-pressed")).toBe("true");
  root.querySelector<HTMLButtonElement>('[aria-label="Copy code"]')!.click();
  expect(write).toHaveBeenCalledWith("const x = 2;\n");
  expect(root.querySelector("pre")!.textContent).toBe("const x = 2;\n");
});

it("copies table cells in order and opens an embed using the existing link route", () => {
  const root = document.createElement("div");
  root.innerHTML = '<table><tr><td>A</td><td>B</td></tr><tr><td>1</td><td>2</td></tr></table>' +
    '<div class="embed-container" data-embed="North"><div class="embed-title" data-heading="Tides">North › Tides</div></div>';
  enhanceReadingBlocks(root);
  root.querySelector<HTMLButtonElement>('[aria-label="Copy table"]')!.click();
  expect(write).toHaveBeenCalledWith("A\tB\n1\t2");
  const opener = root.querySelector<HTMLButtonElement>(".embed-title .wiki-link")!;
  expect(opener.dataset.link).toBe("North");
  expect(opener.dataset.heading).toBe("Tides");
});

it("honors Markdown column alignment in Read headers and body cells", () => {
  const style = document.createElement("style");
  // The document's Tailwind utilities center preview cells by default.
  style.textContent = ".markdown-preview th, .markdown-preview td { text-align: center; }\n" +
    readFileSync("src/components/editor/readingBlocks.css", "utf8");
  const root = document.createElement("div");
  root.className = "studio-app";
  const preview = document.createElement("div");
  preview.className = "markdown-preview";
  const markdown = "| Left | Center | Right | Default |\n| :--- | :---: | ---: | --- |\n| A | **B** | C | D |";
  preview.innerHTML = sanitizePreviewHtml(marked.parse(markdown, { async: false }));
  root.append(preview);
  document.head.append(style);
  document.body.append(root);
  try {
    enhanceReadingBlocks(preview);
    const rows = preview.querySelectorAll("tr");
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(Array.from(row.cells, cell => getComputedStyle(cell).textAlign)).toEqual(["left", "center", "right", "left"]);
    }
  } finally {
    root.remove();
    style.remove();
  }
});

it("keeps wide tables inside the note column and words intact in Read and Edit", () => {
  const style = document.createElement("style");
  style.textContent = readFileSync("src/components/editor/readingBlocks.css", "utf8");
  const root = document.createElement("div");
  root.className = "studio-app";
  root.style.cssText = "overflow-wrap:anywhere;word-break:break-word";
  const headers = ["Algorithm", "Type", "Average", "Worst", "Space", "Stable", "In-Place", "Notes"];
  const table = '<table><thead><tr>' + headers.map(label => '<th>' + label + '</th>').join("") +
    '</tr></thead><tbody><tr><td>Yes</td></tr></tbody></table>';
  root.innerHTML = '<div class="leaf-editor-host"><div class="editor-container">' +
    '<div data-studio-note="read"><div class="markdown-preview">' + table + '</div></div>' +
    '<div data-studio-note="edit"><div class="cm-live-table-wrapper">' + table + '</div></div></div></div>';
  document.head.append(style);
  document.body.append(root);
  try {
    enhanceReadingBlocks(root.querySelector<HTMLElement>(".markdown-preview")!);
    const cells = root.querySelectorAll("th, td");
    expect(cells).toHaveLength(2 * (headers.length + 1));
    for (const cell of cells) {
      expect(getComputedStyle(cell).wordBreak).toBe("normal");
      expect(getComputedStyle(cell).overflowWrap).toBe("break-word");
    }
    for (const frame of [".reading-block", ".cm-live-table-wrapper"]) {
      const layout = getComputedStyle(root.querySelector(frame)!);
      expect(layout.maxWidth).toBe("100%");
      expect(layout.marginLeft).not.toContain("calc(");
    }
    for (const scroller of [".reading-block-scroll", ".cm-live-table-wrapper"]) {
      expect(getComputedStyle(root.querySelector(scroller)!).overflowX).toBe("auto");
    }
  } finally {
    root.remove();
    style.remove();
  }
});
