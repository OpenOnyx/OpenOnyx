/** End pipe tables before a following paragraph, matching the live editor. */
export function separateTableParagraphs(markdown: string): string {
  const lines = markdown.split("\n");
  const output: string[] = [];
  let inTable = false;
  const isRow = (line: string) => {
    const text = line.trim();
    return text.includes("|") && ((text.startsWith("|") && text.endsWith("|")) || /^[^|]+\|[^|]+/.test(text));
  };
  const isSeparator = (line: string) => isRow(line) && line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").every(cell => /^:?-+:?$/.test(cell.trim()));
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!inTable && i > 0 && isRow(lines[i - 1]) && isSeparator(line)) inTable = true;
    else if (inTable && !isRow(line)) {
      if (line.trim()) output.push("");
      inTable = false;
    }
    output.push(line);
  }
  return output.join("\n");
}
