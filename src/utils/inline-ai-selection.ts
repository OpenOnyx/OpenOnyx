import { getCommentDisplayText, resolveCommentSourceRange } from "./comment-anchors";

export interface InlineAISelectionRange {
  from: number;
  to: number;
  sourceText: string;
}

function normalize(value: string): string {
  return getCommentDisplayText(value).replace(/\s+/g, " ").trim().toLowerCase();
}

/** Resolve a Read view selection to the Markdown that will actually be edited. */
export function resolveInlineAISelection(
  source: string,
  selectedText: string,
  preferredFrom: number,
): InlineAISelectionRange | null {
  const selected = normalize(selectedText);
  if (!selected) return null;
  const range = resolveCommentSourceRange(source, preferredFrom, preferredFrom, selectedText);
  const sourceText = source.slice(range.from, range.to);
  if (!sourceText || normalize(sourceText) !== selected) return null;
  return { ...range, sourceText };
}

/** Estimate the selected text's source position to distinguish repeated phrases. */
export function estimatePreviewSourceOffset(
  source: string,
  charactersBeforeSelection: number,
  renderedLength: number,
): number {
  const lines = source.split("\n");
  const visibleLengths = lines.map((line) => getCommentDisplayText(line).length + 1);
  const totalVisible = visibleLengths.reduce((sum, length) => sum + length, 0);
  const target = totalVisible * charactersBeforeSelection / Math.max(1, renderedLength);
  let visibleOffset = 0;
  let sourceOffset = 0;
  for (let index = 0; index < lines.length; index++) {
    const visibleLength = visibleLengths[index];
    if (visibleOffset + visibleLength >= target) {
      const fraction = Math.max(0, Math.min(1, (target - visibleOffset) / visibleLength));
      return Math.min(source.length, sourceOffset + Math.round(lines[index].length * fraction));
    }
    visibleOffset += visibleLength;
    sourceOffset += lines[index].length + 1;
  }
  return source.length;
}
