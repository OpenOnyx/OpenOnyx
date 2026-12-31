import { markdownLanguage } from "@codemirror/lang-markdown";
import { EditorState, type ChangeSpec } from "@codemirror/state";
import { sourceDocument } from "../../utils/sourceFormat";
import { replaceTableCell, splitTableRow, tableLineChange } from "../../utils/markdown-table-boundaries";

export interface TableRow {
  line: number;
  cells: string[];
  display: string[];
}

export interface TableSheet {
  rows: TableRow[];
  alignment: Array<"left" | "center" | "right">;
  state: EditorState;
  mapped: boolean;
}

// Resolve only on expansion. The Markdown parser skips code fences; matching
// the number and shape of tables prevents edits to ambiguous HTML or embeds.
export function tableSheet(source: string, table: HTMLTableElement, line?: number): TableSheet {
  const { doc, extension } = sourceDocument(source);
  const state = EditorState.create({ doc, extensions: extension });
  if (line === undefined) {
    const tables = Array.from(table.closest(".markdown-preview")?.querySelectorAll(".reading-block-scroll > table") ?? []);
    const starts: number[] = [];
    markdownLanguage.parser.parse(doc.toString()).iterate({
      enter(node) {
        if (node.name === "Table") starts.push(doc.lineAt(node.from).number);
        if (node.name === "Table" || node.name === "FencedCode") return false;
      },
    });
    if (starts.length === tables.length) line = starts[tables.indexOf(table)];
  }

  const first = line ?? 0;
  const cols = table.rows[0]?.cells.length ?? 0;
  let mapped = first > 0 && first + table.rows.length <= doc.lines && cols > 0;
  if (mapped) {
    const separators = splitTableRow(doc.line(first + 1).text);
    mapped = separators.length === cols && separators.every(cell => /^:?-+:?$/.test(cell.trim()));
  }
  const rows = Array.from(table.rows, (row, index) => {
    const number = first + (index === 0 ? 0 : index + 1);
    const display = Array.from(row.cells, cell => cell.textContent?.trim() ?? "");
    const raw = mapped ? doc.line(number).text : "";
    const cells = splitTableRow(raw).map(cell => cell.trim());
    if (!raw.includes("|") || display.length !== cols || (!index && cells.length !== cols) ||
        display.some((value, col) => /^[\p{L}\p{N} ]+$/u.test(cells[col] || "") && value !== cells[col])) {
      mapped = false;
    }
    return { line: number, cells: display.map((_, i) => cells[i] ?? ""), display };
  });
  const alignment = Array.from(table.rows[0].cells, cell => {
    const align = cell.align || cell.style.textAlign;
    return align === "center" || align === "right" ? align : "left";
  }) as TableSheet["alignment"];
  return { state, rows, mapped, alignment };
}

export function tableChanges(sheet: TableSheet, rows: TableRow[]): ChangeSpec[] {
  if (!sheet.mapped) return [];
  return rows.flatMap((row, index) => {
    const original = sheet.rows[index];
    if (original === row) return [];
    const line = sheet.state.doc.line(row.line);
    let text = line.text;
    row.cells.forEach((value, col) => {
      if (value === original.cells[col]) return;
      // Escape literal pipes but leave existing Markdown escapes intact.
      const escaped = value.trim().replace(/\\.|[|\\]/g, part => part.length === 1 ? "\\" + part : part);
      text = replaceTableCell(text, col, escaped);
    });
    return text === line.text ? [] : [tableLineChange(line, text)];
  });
}
