// A plain tail following a closed wiki link or bold span can reuse existing
// decorations. Keep the separating space and delimiter outside the edit.
export function plainTailStart(text: string): number {
  if (!/^\p{L}/u.test(text) || text.includes("|")) return -1;
  const end = Math.max(text.lastIndexOf("]] "), text.lastIndexOf("** "));
  if (end < 0 || !/^[\p{L}\p{N} .,;!?'’]*$/u.test(text.slice(end + 3))) return -1;
  return end + 3;
}

// Recognize edits in plain text between formatted spans or following a
// list/heading marker. Leave both delimiters and their whitespace untouched.
export function plainRunStart(text: string, from: number, to: number): number {
  if (text.includes("|") || text.includes("<") || text.includes("://")) return -1;
  const marker = /^(?:#{1,6} |[-+*] (?:\[[ xX]\] )?|\d+[.)] )/.exec(text);
  let start = marker?.[0].length ?? 0;
  if (!start && !/^\p{L}/u.test(text)) return -1;
  // Leading spaces can change how much of a list marker is replaced.
  if (start && /\s/.test(text[start])) return -1;
  // Only skip complete spans. An edit inside a wiki link changes its
  // destination, even when the edited word contains no special characters.
  const token = /\*\*[^*]+\*\* |\[\[[^\[\]]+\]\] |[\p{L}\p{N} .,;!?'’]+/uy;
  while (start <= from) {
    token.lastIndex = start;
    const match = token.exec(text);
    if (!match) break;
    const end = token.lastIndex;
    if (!match[0].startsWith("*") && !match[0].startsWith("[")) {
      const limit = end === text.length ? end : start + match[0].lastIndexOf(" ");
      if (start > 0 && to <= limit) return start;
    }
    start = end;
  }
  return -1;
}
