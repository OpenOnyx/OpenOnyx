import { describe, expect, it } from "vitest";
import { cleanInlineAIResponse } from "../src/utils/inline-ai-response";

describe("inline AI response cleanup", () => {
  it("removes an unfinished final tag from a local model response", () => {
    const response = "<openonyx_final>\n# Networking Tips\n\n- Learn the difference between LAN and WAN.";
    expect(cleanInlineAIResponse(response, "expand", "Networking Tip")).toBe(
      "# Networking Tips\n\n- Learn the difference between LAN and WAN.",
    );
  });

  it("removes repeated expansion bullets while keeping Markdown structure", () => {
    const response = [
      "<openonyx_final>",
      "# Networking Tips",
      "",
      "- **Topology:** Choose a layout based on scale and resilience.",
      "",
      "- **Security:** Segment sensitive devices and control access.",
      "",
      "- **Topology:** Choose a layout based on scale and resilience.",
      "",
      "- **Security:** Segment sensitive devices and control access.",
      "</openonyx_final>",
    ].join("\n");
    const cleaned = cleanInlineAIResponse(response, "expand", "Networking Tip");
    expect(cleaned.match(/Topology/g)).toHaveLength(1);
    expect(cleaned.match(/Security/g)).toHaveLength(1);
    expect(cleaned.startsWith("# Networking Tips")).toBe(true);
    expect(cleaned).not.toContain("openonyx_final");
  });

  it("bounds an expansion that loops through many distinct bullets", () => {
    const response = Array.from({ length: 100 }, (_, index) =>
      `- **Tip ${index}:** Check the network path and document the result before changing settings.`,
    ).join("\n\n");
    const cleaned = cleanInlineAIResponse(response, "expand", "Networking Tip");
    expect(cleaned.split(/\s+/).length).toBeLessThan(360);
    expect(cleaned).not.toContain("Tip 99");
  });

  it("stops a repeated compact list after six distinct points", () => {
    const points = Array.from({ length: 9 }, (_, index) => `- **Point ${index + 1}:** Explain a distinct network concern.`);
    const response = `<openonyx_final>\n# Networking Tips\n\n${[...points, ...points].join("\n")}`;
    const cleaned = cleanInlineAIResponse(response, "expand", "Networking Tip");
    expect(cleaned).toContain("# Networking Tips");
    expect(cleaned).toContain("Point 6");
    expect(cleaned).not.toContain("Point 7");
    expect(cleaned.match(/Point 1/g)).toHaveLength(1);
    expect(cleaned).not.toContain("openonyx_final");
  });

  it("keeps nested list items with their parent point", () => {
    const response = "# Networking Tips\n\n- **Security:** Segment devices.\n  - Restrict access.\n- **Monitoring:** Track errors.";
    expect(cleanInlineAIResponse(response, "expand", "Networking Tip")).toContain("  - Restrict access.\n- **Monitoring:**");
  });

  it("does not add empty lines between generated list items", () => {
    const response = "# Networking Tips\n\n1. First tip.\n2. Second tip.";
    expect(cleanInlineAIResponse(response, "expand", "Networking Tip")).toBe(response);
  });

  it("keeps repeated wording in a rewrite where repetition may be intentional", () => {
    expect(cleanInlineAIResponse("<openonyx_final>Yes, yes.</openonyx_final>", "rewrite", "Yes, yes.")).toBe("Yes, yes.");
  });
});
