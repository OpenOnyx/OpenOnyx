import { describe, expect, it } from "vitest";
import { estimatePreviewSourceOffset, resolveInlineAISelection } from "../src/utils/inline-ai-selection";

describe("inline AI Read view selections", () => {
  it("maps rendered text back to formatted Markdown before replacement", () => {
    const source = "## Quick Sort\n\n- **Principle:** Divide and Conquer.\n- **Stability:** Unstable";
    const selection = resolveInlineAISelection(source, "Principle: Divide and Conquer.", 20);
    expect(selection?.sourceText).toBe("Principle:** Divide and Conquer.");
    expect(source.slice(selection!.from, selection!.to)).toBe(selection?.sourceText);
  });

  it("chooses the selected occurrence when text repeats later in the note", () => {
    const source = "## First\n\n- **Stability:** Unstable\n\n## Second\n\n- **Stability:** Unstable";
    const preferred = estimatePreviewSourceOffset(source, 55, 65);
    const selection = resolveInlineAISelection(source, "Stability: Unstable", preferred);
    expect(selection?.from).toBeGreaterThan(source.indexOf("## Second"));
  });

  it("maps a heading and formatted list selection like the Read view toolbar", () => {
    const source = "## 2. Quick Sort\n\n- **Principle:** Divide and Conquer.\n- **Stability:** Unstable";
    const selected = "2. Quick Sort\nPrinciple: Divide and Conquer.\nStability: Unstable";
    const range = resolveInlineAISelection(source, selected, 0);
    expect(range?.sourceText).toContain("**Principle:**");
    expect(range?.sourceText).toContain("**Stability:** Unstable");
  });

  it("keeps source position after a large inline image", () => {
    const source = `## First\n\nRepeated phrase\n\n![photo](data:image/png;base64,${"A".repeat(100_000)})\n\n## Second\n\nRepeated phrase`;
    const before = "First\n\nRepeated phrase\n\nphoto\n\nSecond\n\n".length;
    const offset = estimatePreviewSourceOffset(source, before, before + "Repeated phrase".length);
    expect(offset).toBeGreaterThan(source.indexOf("## Second"));
    expect(resolveInlineAISelection(source, "Repeated phrase", offset)?.from).toBe(source.lastIndexOf("Repeated phrase"));
  });

  it("rejects text that no longer maps to the note", () => {
    expect(resolveInlineAISelection("# A note", "Another note", 0)).toBeNull();
  });
});
