import { describe, expect, it } from "vitest";
import { applyInlineAIDiff, computeInlineAIDiff, getInlineAIReviewSegments } from "../src/utils/inline-ai-diff";

describe("inline AI review diff", () => {
  it("marks only the changed words and punctuation", () => {
    const before = "Principle: Divide and Conquer.";
    const after = "Principle: Divide the problem!";
    const changes = computeInlineAIDiff(before, after);
    expect(changes).toEqual([
      { from: before.indexOf("and"), to: before.indexOf("and") + 3, insert: "the" },
      { from: before.indexOf("Conquer"), to: before.length, insert: "problem!" },
    ]);
    expect(applyInlineAIDiff(before, changes)).toBe(after);
  });

  it("includes changed spaces and line breaks in the review", () => {
    const before = "- First item\n- Second item";
    const after = "- First item\n\n- Revised item";
    const changes = computeInlineAIDiff(before, after);
    expect(changes.some((change) => change.insert.includes("\n"))).toBe(true);
    expect(applyInlineAIDiff(before, changes)).toBe(after);
  });

  it("preserves repeated words and Markdown syntax at the right offsets", () => {
    const before = "- **Yes:** Yes, yes.\n- **No:** No.";
    const after = "- **Yes:** Yes, absolutely.\n- **No:** Never.";
    const changes = computeInlineAIDiff(before, after);
    expect(changes.every((change) => change.from >= 0 && change.to <= before.length)).toBe(true);
    expect(applyInlineAIDiff(before, changes)).toBe(after);
  });

  it("shows a bounded whole replacement for very long rewrites", () => {
    const before = Array.from({ length: 600 }, (_, index) => `old${index}`).join(" ");
    const after = Array.from({ length: 600 }, (_, index) => `new${index}`).join(" ");
    const changes = computeInlineAIDiff(before, after);
    expect(changes).toHaveLength(1);
    expect(applyInlineAIDiff(before, changes)).toBe(after);
  });

  it("reconstructs exact proposed text across repeated tokens and spacing", () => {
    const samples = ["", "a", "a a", "a  a", "a\na", "**bold**", "Yes, yes!", "- item\n- item"];
    for (const before of samples) {
      for (const after of samples) {
        expect(applyInlineAIDiff(before, computeInlineAIDiff(before, after))).toBe(after);
        expect(getInlineAIReviewSegments(before, after, "before").map((segment) => segment.text).join("")).toBe(before);
        expect(getInlineAIReviewSegments(before, after, "after").map((segment) => segment.text).join("")).toBe(after);
      }
    }
  });

  it("renders exact original and proposed Markdown with changes on their own side", () => {
    const before = "# Networking Tip\n\n- Check the router.";
    const after = "# Networking Tips\n\n- Check the router.\n- Inspect the cable.";
    const original = getInlineAIReviewSegments(before, after, "before");
    const proposed = getInlineAIReviewSegments(before, after, "after");
    expect(original.map((segment) => segment.text).join("")).toBe(before);
    expect(proposed.map((segment) => segment.text).join("")).toBe(after);
    expect(proposed.some((segment) => segment.changed && segment.text.includes("Inspect the cable"))).toBe(true);
  });
});
