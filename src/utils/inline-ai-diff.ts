export interface InlineAIDiffChange {
  from: number;
  to: number;
  insert: string;
}

interface Token {
  text: string;
  from: number;
  to: number;
}

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  const pattern = /\r\n|\r|\n|[\t ]+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu;
  for (const match of text.matchAll(pattern)) {
    tokens.push({ text: match[0], from: match.index, to: match.index + match[0].length });
  }
  return tokens;
}

/** Changes are expressed against the original text, including whitespace and punctuation. */
export function computeInlineAIDiff(before: string, after: string): InlineAIDiffChange[] {
  if (before === after) return [];
  const oldTokens = tokenize(before);
  const newTokens = tokenize(after);
  let prefix = 0;
  while (prefix < oldTokens.length && prefix < newTokens.length && oldTokens[prefix].text === newTokens[prefix].text) prefix++;
  let oldEnd = oldTokens.length;
  let newEnd = newTokens.length;
  while (oldEnd > prefix && newEnd > prefix && oldTokens[oldEnd - 1].text === newTokens[newEnd - 1].text) {
    oldEnd--;
    newEnd--;
  }

  const oldMiddle = oldTokens.slice(prefix, oldEnd);
  const newMiddle = newTokens.slice(prefix, newEnd);
  const matches: Array<[number, number]> = [];
  if (oldMiddle.length * newMiddle.length <= 250_000) {
    const dp = Array.from({ length: oldMiddle.length + 1 }, () => new Uint32Array(newMiddle.length + 1));
    for (let i = oldMiddle.length - 1; i >= 0; i--) {
      for (let j = newMiddle.length - 1; j >= 0; j--) {
        dp[i][j] = oldMiddle[i].text === newMiddle[j].text
          ? dp[i + 1][j + 1] + 1
          : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < oldMiddle.length && j < newMiddle.length) {
      if (oldMiddle[i].text === newMiddle[j].text) {
        matches.push([i, j]);
        i++;
        j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        i++;
      } else {
        j++;
      }
    }
  }

  const changes: InlineAIDiffChange[] = [];
  let previousOld = 0;
  let previousNew = 0;
  for (const [oldIndex, newIndex] of [...matches, [oldMiddle.length, newMiddle.length] as [number, number]]) {
    if (oldIndex !== previousOld || newIndex !== previousNew) {
      const from = oldMiddle[previousOld]?.from ?? oldMiddle[oldIndex]?.from ?? oldMiddle[oldIndex - 1]?.to ?? (oldTokens[prefix - 1]?.to ?? 0);
      const to = oldMiddle[oldIndex - 1]?.to ?? from;
      const newFrom = newMiddle[previousNew]?.from ?? newMiddle[newIndex]?.from ?? newMiddle[newIndex - 1]?.to ?? (newTokens[prefix - 1]?.to ?? 0);
      const newTo = newMiddle[newIndex - 1]?.to ?? newFrom;
      changes.push({ from, to, insert: after.slice(newFrom, newTo) });
    }
    previousOld = oldIndex + 1;
    previousNew = newIndex + 1;
  }
  return changes;
}

export function applyInlineAIDiff(before: string, changes: InlineAIDiffChange[]): string {
  let result = before;
  for (let index = changes.length - 1; index >= 0; index--) {
    const change = changes[index];
    result = result.slice(0, change.from) + change.insert + result.slice(change.to);
  }
  return result;
}

export function getInlineAIReviewSegments(before: string, after: string, side: "before" | "after"): Array<{ text: string; changed: boolean }> {
  const segments: Array<{ text: string; changed: boolean }> = [];
  let cursor = 0;
  for (const change of computeInlineAIDiff(before, after)) {
    if (change.from > cursor) segments.push({ text: before.slice(cursor, change.from), changed: false });
    const text = side === "before" ? before.slice(change.from, change.to) : change.insert;
    if (text) segments.push({ text, changed: true });
    cursor = change.to;
  }
  if (cursor < before.length) segments.push({ text: before.slice(cursor), changed: false });
  return segments;
}
