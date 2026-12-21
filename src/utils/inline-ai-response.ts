export type InlineAIOperation = "rewrite" | "expand" | "simplify" | "explain" | "custom";

function normalizeBlock(value: string): string {
  return value.replace(/^\s*(?:[-*+]\s+|\d+[.)]\s+)/, "").replace(/\s+/g, " ").trim().toLowerCase();
}

function removeRepeatedExpansionBlocks(markdown: string, input: string): string {
  const seen = new Set<string>();
  // Local models often emit list items without blank lines, then repeat the same list.
  // Treat each top-level item as a block without splitting its nested items.
  const blocks = markdown.replace(/\n(?=[-*+] |\d+[.)] )/g, "\n\n").split(/\n\s*\n/);
  const shortSelection = input.trim().split(/\s+/).length <= 12;
  const maxWords = shortSelection ? 250 : Math.min(1200, Math.max(320, Math.ceil(input.trim().split(/\s+/).length * 2.5 + 160)));
  const kept: string[] = [];
  let words = 0;
  let topLevelItems = 0;
  for (const block of blocks) {
    const trimmed = block.trim();
    if (!trimmed) continue;
    const isTopLevelItem = /^(?:[-*+] |\d+[.)] )/.test(trimmed);
    if (shortSelection && isTopLevelItem && topLevelItems >= 6) break;
    const key = normalizeBlock(trimmed);
    if (key.length > 24 && seen.has(key)) continue;
    seen.add(key);
    const blockWords = trimmed.split(/\s+/).length;
    if (words + blockWords > maxWords && kept.length > 0) break;
    kept.push(trimmed);
    words += blockWords;
    if (isTopLevelItem) topLevelItems++;
  }
  return kept.reduce((result, block, index) => {
    if (index === 0) return block;
    const previous = kept[index - 1];
    const listItem = /^(?:[-*+] |\d+[.)] )/;
    // Consecutive simple items belong to one compact Markdown list.
    const separator = listItem.test(previous) && listItem.test(block) ? "\n" : "\n\n";
    return result + separator + block;
  }, "");
}

/** Extract the model's final answer and bound runaway local-model expansions. */
export function cleanInlineAIResponse(text: string, operation: InlineAIOperation, input: string): string {
  if (!text) return "";
  let cleaned = text.trim()
    .replace(/<(think|thinking|reasoning)>[\s\S]*?<\/\1>/gi, "")
    .replace(/```(?:analysis|reasoning|thinking)[\s\S]*?```/gi, "")
    .trim();

  const opening = /<openonyx_final>/gi;
  const openings = Array.from(cleaned.matchAll(opening));
  const lastOpening = openings[openings.length - 1];
  if (lastOpening?.index !== undefined) {
    cleaned = cleaned.slice(lastOpening.index + lastOpening[0].length);
    const closing = cleaned.search(/<\/openonyx_final>/i);
    if (closing >= 0) cleaned = cleaned.slice(0, closing);
  } else {
    const finalMarkers = [
      /(?:^|\n)\s*(?:final answer|final output|final result|final|answer|result|rewritten markdown|modified text|expanded text|simplified text)\s*:\s*/gi,
      /(?:^|\n)\s*now produce final answer\s*:\s*/gi,
    ];
    for (const marker of finalMarkers) {
      const matches = Array.from(cleaned.matchAll(marker));
      const last = matches[matches.length - 1];
      if (last?.index !== undefined) cleaned = cleaned.slice(last.index + last[0].length);
    }
    cleaned = cleaned.replace(/^(?:just\s+)?(?:the\s+)?(?:rewritten|modified|expanded|simplified)?\s*(?:markdown|text)?\s*:?\s*/i, "");
  }

  cleaned = cleaned.replace(/<\/?openonyx_final>/gi, "").trim();
  if (cleaned.startsWith("```")) {
    const firstNewline = cleaned.indexOf("\n");
    cleaned = firstNewline >= 0 ? cleaned.slice(firstNewline + 1) : cleaned.slice(3);
    if (cleaned.trimEnd().endsWith("```")) cleaned = cleaned.trimEnd().slice(0, -3);
  }
  cleaned = cleaned.trim();
  if ((cleaned.startsWith('"') && cleaned.endsWith('"')) || (cleaned.startsWith("'") && cleaned.endsWith("'"))) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  if (operation === "expand") cleaned = removeRepeatedExpansionBlocks(cleaned, input);
  return cleaned.trim();
}
