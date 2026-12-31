// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { enhanceReadingBlocks } from "../src/components/editor/readingBlocks";

const write = vi.hoisted(() => vi.fn(async (_text: string) => {}));
vi.mock("../src/utils/api", () => ({ getAPI: () => ({ writeClipboardText: write }) }));

it("wraps and copies code without introducing controls into the source or diagram renderer", () => {
  const root = document.createElement("div");
  root.innerHTML = '<pre><code class="language-ts">const x = 2;\n</code></pre><pre><code class="language-mermaid">graph TD</code></pre>';
  enhanceReadingBlocks(root);
  enhanceReadingBlocks(root);
  expect(root.querySelectorAll(".reading-block")).toHaveLength(1);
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

it("keeps table words intact in Read and Edit even when the note allows arbitrary breaks", () => {
  const style = document.createElement("style");
  style.textContent = readFileSync("src/components/editor/readingBlocks.css", "utf8");
  const root = document.createElement("div");
  root.className = "studio-app";
  root.style.cssText = "overflow-wrap:anywhere;word-break:break-word";
  const table = "<table><thead><tr><th>Stable</th></tr></thead><tbody><tr><td>Yes</td></tr></tbody></table>";
  root.innerHTML = '<div class="markdown-preview">' + table + '</div><div class="cm-live-table-wrapper">' + table + '</div>';
  document.head.append(style);
  document.body.append(root);
  try {
    enhanceReadingBlocks(root.querySelector<HTMLElement>(".markdown-preview")!);
    const cells = root.querySelectorAll("th, td");
    expect(cells).toHaveLength(4);
    for (const cell of cells) {
      expect(getComputedStyle(cell).wordBreak).toBe("normal");
      expect(getComputedStyle(cell).overflowWrap).toBe("break-word");
    }
    expect(getComputedStyle(root.querySelector(".reading-block-scroll")!).overflowX).toBe("auto");
  } finally {
    root.remove();
    style.remove();
  }
});
