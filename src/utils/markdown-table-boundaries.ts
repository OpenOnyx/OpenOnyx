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

/** Keep the raw source and padding for cells we are not editing. */
function parseRow(line: string) {
  const cells: string[] = [];
  let from = 0;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === "\\") { i++; continue; }
    if (line[i] !== "|") continue;
    cells.push(line.slice(from, i));
    from = i + 1;
  }
  cells.push(line.slice(from));
  const prefix = cells.length > 1 && !cells[0].trim() ? cells.shift() + "|" : "";
  const suffix = cells.length > 1 && !cells[cells.length - 1].trim() ? "|" + cells.pop() : "";
  return { prefix, cells, suffix };
}

export function splitTableRow(line: string): string[] {
  return parseRow(line).cells;
}

export function replaceTableCell(line: string, index: number, value: string): string {
  const { prefix, cells, suffix } = parseRow(line);
  while (cells.length <= index) cells.push("  ");
  const old = cells[index];
  if (old.trim() === value) return line;
  cells[index] = old.trim() ? old.replace(/\S(?:.*\S)?/, () => value) : " " + value + " ";
  // Empty outer cells need explicit delimiters in a table without border pipes.
  if ((!prefix && !cells[0].trim()) || (!suffix && !cells[cells.length - 1].trim())) {
    return (prefix || "|") + cells.join("|") + (suffix || "|");
  }
  return prefix + cells.join("|") + suffix;
}

/** Keep untouched cells and outer padding, adding pipes for ambiguous edge cells. */
export function joinTableRow(line: string, cells: string[]): string {
  const { prefix, suffix } = parseRow(line);
  const framed = cells.length === 1 || !cells[0].trim() || !cells[cells.length - 1].trim();
  const edge = framed ? "|" : "";
  return (prefix || edge) + cells.join("|") + (suffix || edge);
}

// Keep the unchanged ends of the inline replacement anchored, including during header edits.
export function tableLineChange(line: { from: number; text: string }, next: string) {
  const old = line.text;
  let left = 0, right = 0;
  const common = Math.min(old.length, next.length);
  while (left < common && old[left] === next[left]) left++;
  while (right < common - left && old[old.length - right - 1] === next[next.length - right - 1]) right++;
  return { from: line.from + left, to: line.from + old.length - right, insert: next.slice(left, next.length - right) };
}
