import { splitTableRow, joinTableRow } from "../utils/markdown-table-boundaries";

export type TableCommand = "row-before" | "row-after" | "row-copy" | "row-delete"
  | "column-before" | "column-after" | "column-copy" | "column-delete"
  | "align-left" | "align-center" | "align-right";

/** The DOM numbers the header 0. The Markdown separator has no DOM row. */
export function editTable(source: string[], row: number, col: number, action: TableCommand) {
  if (source.length < 2) return;
  const lines = source.slice();
  const width = splitTableRow(lines[0]).length;
  const count = lines.length - 1;
  if (!width || count < 1 || row < 0 || row >= count || col < 0 || col >= width) return;
  if (action === "row-delete") {
    if (row === 0) {
      if (count === 1) return;
      // A Markdown header and separator must have the same column count.
      // Prevent a short promoted row from hiding data in subsequent rows.
      const promoted = lines.splice(2, 1)[0];
      const header = splitTableRow(promoted);
      if (header.length > width) {
        const separator = splitTableRow(lines[1]);
        while (separator.length < header.length) separator.push(" --- ");
        lines[1] = joinTableRow(lines[1], separator);
      }
      lines[0] = promoted;
      if (header.length < width) {
        while (header.length < width) header.push("  ");
        lines[0] = joinTableRow(promoted, header);
      }
    } else lines.splice(row + 1, 1);
    row = Math.min(row, count - 2);
  } else if (action.startsWith("row-")) {
    if (!row && action === "row-before") return;
    const copy = action === "row-copy" ? source[row ? row + 1 : 0] : "|" + "  |".repeat(width);
    if (action !== "row-before") row++;
    lines.splice(row + 1, 0, copy);
  } else {
    if (action === "column-delete" && width === 1) return;
    const alignment = { "align-left": ":---", "align-center": ":---:", "align-right": "---:" };
    for (let i = 0; i < lines.length; i++) {
      if (action.startsWith("align-") && i !== 1) continue;
      const cells = splitTableRow(lines[i]);
      const blank = i === 1 ? " --- " : "  ";
      while (cells.length < width) cells.push(blank);
      if (action === "column-delete") cells.splice(col, 1);
      else if (action.startsWith("align-")) cells[col] = " " + alignment[action as keyof typeof alignment] + " ";
      else cells.splice(action === "column-before" ? col : col + 1, 0, action === "column-copy" ? cells[col] : blank);
      lines[i] = joinTableRow(lines[i], cells);
    }
    if (action === "column-after" || action === "column-copy") col++;
    if (action === "column-delete") col = Math.min(col, width - 2);
  }
  return { lines, row, col };
}
