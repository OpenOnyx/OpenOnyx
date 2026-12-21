// @vitest-environment jsdom
import Fuse from "fuse.js";
import { describe, expect, it } from "vitest";
import { parseFrontmatter, updateFrontmatter } from "../../src/utils/frontmatter";
import { countWords, processWikiLinks } from "../../src/utils/helpers";
import { rewriteWikiLinks } from "../../src/utils/wikiLinks";
import { buildMarkdownPdfHtml } from "../../src/utils/pdfExport";
import { createVaultDocumentIndex } from "../../src/desktop/vault-document-index";
import { parseCanvasDocument } from "../../src/components/canvas/canvasDocument";

/**
 * End-to-end style workflow against the same helpers the app uses.
 * Walks create → link → search → rename → export.
 */
describe("vault note workflow", () => {
  it("creates, links, finds, renames, and exports a note", async () => {
    const vault: Record<string, string> = {
      "Inbox/Idea.md": "---\ntags:\n  - inbox\n---\nCapture [[Project Plan]] later.\n",
      "Projects/Project Plan.md": "# Plan\n\nShip the first version.\n",
    };

    const idea = parseFrontmatter(vault["Inbox/Idea.md"]);
    expect(idea.properties.find((p) => p.key === "tags")?.value).toEqual(["inbox"]);
    expect(processWikiLinks(vault["Inbox/Idea.md"])).toContain("Project Plan");

    const index = createVaultDocumentIndex({
      paths: async () => Object.keys(vault),
      read: async (filePath) => vault[filePath],
    });
    const fuse = new Fuse(await index.searchDocuments(), {
      keys: [{ name: "name", weight: 3 }, { name: "tags", weight: 2 }, { name: "content", weight: 1 }],
      threshold: 0.4,
    });
    expect(fuse.search("Plan")[0]?.item.path).toBe("Projects/Project Plan.md");

    const renamed: Record<string, string> = {};
    for (const [path, content] of Object.entries(vault)) {
      renamed[path === "Projects/Project Plan.md" ? "Projects/Roadmap.md" : path] =
        rewriteWikiLinks(content, "Project Plan", "Roadmap");
    }
    expect(renamed["Inbox/Idea.md"]).toContain("[[Roadmap]]");
    expect(renamed["Projects/Roadmap.md"]).toContain("Ship the first version");

    const exported = buildMarkdownPdfHtml({
      markdown: renamed["Projects/Roadmap.md"],
      title: "Roadmap",
      notePath: "Projects/Roadmap.md",
    });
    expect(exported).toContain("Ship the first version");
    expect(countWords(renamed["Projects/Roadmap.md"])).toBeGreaterThan(2);
  });

  it("indexes a new daily note and a canvas in one pass", () => {
    const daily = updateFrontmatter("# 2026-08-20\n\nWrote tests.", {
      date: "2026-08-20",
      tags: ["daily"],
    });
    expect(daily).toContain("date: 2026-08-20");

    const canvas = parseCanvasDocument(JSON.stringify({
      nodes: [{ id: "n1", type: "file", x: 0, y: 0, width: 280, height: 180, file: "Inbox/Idea.md" }],
      edges: [],
    }));
    expect(canvas.data.nodes[0]).toMatchObject({ type: "file", file: "Inbox/Idea.md" });
  });
});
