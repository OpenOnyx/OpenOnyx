import { createElement, Ellipsis } from "lucide";
import type { TableCommand } from "../../editor/tableCommands";
import type { Command } from "../../types";
import "./tableTools.css";

type Cell = HTMLTableCellElement;
type Act = (action: TableCommand, row: number, col: number) => void;
const cleanups = new WeakMap<HTMLElement, () => void>();
const editors = new WeakMap<HTMLTableElement, Act>();

function cellActions(row: number): [string, TableCommand][] {
  const actions: [string, TableCommand][] = [
    ["Insert row below", "row-after"],
    ["Duplicate row", "row-copy"],
    ["Insert column left", "column-before"],
    ["Insert column right", "column-after"],
    ["Duplicate column", "column-copy"],
    ["Align left", "align-left"],
    ["Center", "align-center"],
    ["Align right", "align-right"],
  ];
  if (row) actions.unshift(["Insert row above", "row-before"]);
  return actions;
}

// Capture the actual editable cell before the palette takes focus. A detached
// widget must never apply a command to another note after a document change.
export function tablePaletteCommands(target: Element | null): Command[] {
  const cell = target?.closest<Cell>("td, th");
  const table = cell?.closest("table");
  const act = table && editors.get(table);
  if (!cell || !table || !act) return [];
  const row = (cell.parentElement as HTMLTableRowElement).rowIndex;
  const col = cell.cellIndex;
  const category = "Table · " + (row ? "Row " + row : "Header") + " · Column " + (col + 1);
  const current = () => cell.isConnected && editors.get(table) === act && table.rows[row]?.cells[col] === cell;
  const commands: Command[] = cellActions(row).map(([label, command]) => ({
    id: "table-" + command, category, label: command === "align-center" ? "Align center" : label,
    action: () => { if (current()) act(command, row, col); },
  }));
  const root = table.closest<HTMLElement>(".cm-live-table-wrapper[data-can-expand]");
  if (root) commands.unshift({
    id: "table-expand", category, label: "Expand table",
    action: () => { if (current()) root.dispatchEvent(new Event("studio:expand-table")); },
  });
  return commands;
}

export function removeTableTools(root: HTMLElement) {
  cleanups.get(root)?.();
  cleanups.delete(root);
}

function button(label: string, text: string, onClick: () => void) {
  const el = document.createElement("button");
  el.type = "button";
  el.title = label;
  el.setAttribute("aria-label", label);
  el.textContent = text;
  el.onmousedown = e => e.preventDefault();
  el.onclick = e => { e.preventDefault(); e.stopPropagation(); onClick(); };
  return el;
}

export function installTableTools(root: HTMLElement, table: HTMLTableElement, act: Act, expand?: () => void) {
  const lifetime = new AbortController();
  const { signal } = lifetime;
  root.toggleAttribute("data-can-expand", !!expand);
  if (expand) root.addEventListener("studio:expand-table", expand, { signal });
  let current = table.rows[0].cells[0];
  let menu: HTMLDivElement | undefined;
  let dismiss: AbortController | undefined;
  let drag: { x: number; width: number; col: number } | undefined;
  const controls = document.createElement("div");
  controls.className = "cm-live-table-controls table-edges";
  controls.contentEditable = "false";
  const rowOf = (cell: Cell) => (cell.parentElement as HTMLTableRowElement).rowIndex;
  const more = button("Table actions", "", () => open(current));
  more.append(createElement(Ellipsis, { width: 16, height: 16, "aria-hidden": "true" }));
  const addRow = button("Add row below", "+", () => act("row-after", table.rows.length - 1, 0));
  const addColumn = button("Add column to the right", "+", () => act("column-after", 0, table.rows[0].cells.length - 1));
  const insertRow = button("Insert row here", "+", () => act("row-after", rowOf(current), current.cellIndex));
  const insertCol = button("Insert column here", "+", () => act("column-after", 0, current.cellIndex));
  const grip = button("Resize column", "", () => {});
  grip.className = "table-grip";
  grip.title = "Drag to resize · Alt + arrow keys to adjust · Double-click to reset";
  grip.tabIndex = insertRow.tabIndex = insertCol.tabIndex = -1;
  more.setAttribute("aria-haspopup", "menu");
  more.setAttribute("aria-keyshortcuts", "Shift+F10");
  more.className = "cm-live-table-control table-more";
  addRow.className = "edge-bottom";
  addColumn.className = "edge-right";
  controls.append(more, addRow, addColumn, insertRow, insertCol, grip);
  root.append(controls);
  root.removeAttribute("title");

  function place(el: HTMLElement, x: number, y: number) {
    el.style.left = Math.max(root.scrollLeft, Math.min(x - 11, root.scrollLeft + root.clientWidth - 22)) + "px";
    el.style.top = Math.max(0, Math.min(y - 11, table.offsetHeight - 22)) + "px";
  }
  function positionGrip(header: Cell) {
    // A handle centered on the outside border creates a scrollbar on a table
    // that already fits. Keep its full hit area inside the last column.
    const edge = header.offsetLeft + header.offsetWidth;
    grip.style.left = Math.min(edge - 4, table.offsetWidth - 8) + "px";
  }
  function track(cell: Cell) {
    if (menu || drag || !table.contains(cell)) return;
    current = cell;
    const row = rowOf(cell);
    const right = cell.offsetLeft + cell.offsetWidth;
    const bottom = cell.offsetTop + cell.offsetHeight;
    const header = table.rows[0].cells[cell.cellIndex];
    const end = root.scrollLeft + root.clientWidth;
    const mid = root.scrollLeft + root.clientWidth / 2;
    const addX = end - 21, addY = table.offsetHeight / 2;
    // Keep the middle of the cell free for placing the text cursor.
    const singleHeader = table.rows.length === 1 && cell.offsetWidth >= 130;
    const y = singleHeader ? addY : row === 0 ? cell.offsetTop + 12 : bottom - 12;
    // Separate the 22px buttons, especially when the header is the only row.
    const lastColumn = cell.cellIndex === table.rows[0].cells.length - 1;
    let x = lastColumn ? addX : Math.min(right - 25, end - 21);
    if (Math.abs(y - addY) < 24) x = Math.min(x, addX - 25);
    if (y > table.offsetHeight - 35 && Math.abs(x - mid) < 24) x = mid - 25;
    root.toggleAttribute("data-table-overflow", table.offsetWidth > root.clientWidth);
    place(more, x, y);
    place(addRow, mid, table.offsetHeight);
    place(addColumn, addX, addY);
    place(insertRow, root.scrollLeft, bottom);
    place(insertCol, right, 0);
    insertRow.hidden = row === table.rows.length - 1;
    insertCol.hidden = lastColumn || right > end - 11 || right < root.scrollLeft + 11;
    positionGrip(header);
    grip.style.top = "21px";
    grip.style.height = Math.max(12, table.rows[0].offsetHeight - 21) + "px";
  }
  function close(focus = false) {
    dismiss?.abort();
    menu?.remove();
    menu = undefined;
    more.setAttribute("aria-expanded", "false");
    if (focus && current.isConnected) current.focus({ preventScroll: true });
  }
  function resize(col: number, width: number) {
    const header = table.rows[0];
    if (!table.style.width) {
      const widths = Array.from(header.cells, h => h.offsetWidth);
      widths.forEach((w, i) => header.cells[i].style.width = w + "px");
    }
    header.cells[col].style.width = Math.round(Math.max(60, Math.min(2400, width))) + "px";
    table.style.width = Array.from(header.cells).reduce((sum, h) => sum + parseInt(h.style.width), 0) + "px";
    table.style.minWidth = "100%";
  }
  function reset() {
    table.style.removeProperty("width");
    table.style.removeProperty("min-width");
    for (const h of Array.from(table.rows[0].cells)) h.style.removeProperty("width");
    track(current);
  }
  function open(cell: Cell, x?: number, y?: number) {
    close();
    track(cell);
    const row = rowOf(cell), col = cell.cellIndex;
    menu = document.createElement("div");
    menu.className = "onyx-table-menu";
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", "Table actions");
    more.setAttribute("aria-expanded", "true");
    const label = document.createElement("div");
    label.textContent = (row ? "Row " + row : "Header") + "  ·  Column " + (col + 1);
    menu.append(label);
    const action = (name: string, cmd: TableCommand, disabled = false) => {
      const item = button(name, name, () => { close(); act(cmd, row, col); });
      item.disabled = disabled;
      item.setAttribute("role", "menuitem");
      item.dataset.command = cmd;
      menu!.append(item);
    };
    for (const [label, command] of cellActions(row)) action(label, command);
    const empty = !cell.textContent?.trim();
    action("Bold", "cell-bold", empty);
    action("Italic", "cell-italic", empty);
    action("Highlight", "cell-highlight", empty);
    const fit = button("Reset column widths", "Reset widths", () => { close(true); reset(); });
    fit.setAttribute("role", "menuitem");
    fit.disabled = !table.style.width;
    menu.append(fit);
    if (expand) {
      const full = button("Expand table", "Expand table", () => { close(); expand(); });
      full.setAttribute("role", "menuitem");
      full.setAttribute("aria-haspopup", "dialog");
      menu.append(full);
    }
    action(row ? "Delete row" : "Delete header and promote first row", "row-delete", !row && table.rows.length < 2);
    action("Delete column", "column-delete", table.rows[0].cells.length < 2);
    const rect = cell.getBoundingClientRect();
    document.body.append(menu);
    menu.style.left = Math.max(6, Math.min(x ?? rect.right - 18, innerWidth - menu.offsetWidth - 8)) + "px";
    menu.style.top = Math.max(6, Math.min(y ?? rect.bottom, innerHeight - menu.offsetHeight - 8)) + "px";
    const items = Array.from(menu.querySelectorAll("button:not(:disabled)")) as HTMLButtonElement[];
    menu.onkeydown = e => {
      e.stopPropagation();
      if (["Tab", "Escape"].includes(e.key)) { e.preventDefault(); close(true); return; }
      const i = items.indexOf(document.activeElement as HTMLButtonElement);
      if (["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) {
        e.preventDefault();
        const next = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : (i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
        items[next].focus();
      }
    };
    dismiss = new AbortController();
    const opts = { capture: true, signal: dismiss.signal };
    const outside = (e: Event) => { if (!menu?.contains(e.target as Node)) close(); };
    document.addEventListener("pointerdown", outside, opts);
    document.addEventListener("scroll", outside, opts);
    document.addEventListener("focusin", outside, opts);
    window.addEventListener("resize", () => close(), opts);
    items[0]?.focus({ preventScroll: true });
  }
  const hit = (e: Event) => (e.target as Element)?.closest<Cell>("td,th");
  table.addEventListener("pointerover", e => { const cell = hit(e); if (cell) track(cell); }, { signal });
  table.addEventListener("focusin", e => { const cell = hit(e); if (cell) track(cell); }, { signal });
  root.addEventListener("scroll", () => track(current), { signal });
  table.addEventListener("contextmenu", e => {
    const cell = hit(e);
    if (!cell || e.shiftKey) return;
    e.preventDefault();
    e.stopPropagation();
    open(cell, e.clientX, e.clientY);
  }, { signal });
  editors.set(table, act);
  signal.addEventListener("abort", () => editors.delete(table), { once: true });
  table.addEventListener("keydown", e => {
    // Native cell inputs stop key events before the workspace sees them.
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "p" && !e.isComposing) {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) window.dispatchEvent(new Event("oo:command-palette"));
      return;
    }
    if (e.isComposing || !(e.key === "ContextMenu" || (e.shiftKey && e.key === "F10"))) return;
    const cell = hit(e);
    if (cell) { e.preventDefault(); e.stopPropagation(); open(cell); }
  }, { capture: true, signal });
  grip.onpointerdown = e => {
    e.preventDefault();
    const col = current.cellIndex;
    drag = { x: e.clientX, width: table.rows[0].cells[col].offsetWidth, col };
    grip.setPointerCapture(e.pointerId);
  };
  grip.onpointermove = e => {
    if (!drag) return;
    resize(drag.col, drag.width + e.clientX - drag.x);
    const header = table.rows[0].cells[drag.col];
    positionGrip(header);
  };
  grip.onlostpointercapture = () => { drag = undefined; track(current); };
  grip.ondblclick = reset;
  controls.onkeydown = e => {
    e.stopPropagation();
    if (e.key === "Escape" || (e.key === "Tab" && e.shiftKey && e.target === more)) {
      e.preventDefault();
      current.focus();
    }
    if (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      e.preventDefault();
      resize(current.cellIndex, current.offsetWidth + (e.key === "ArrowLeft" ? -16 : 16));
      track(current);
    }
  };
  const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => track(current)) : null;
  observer?.observe(table);
  observer?.observe(root);
  cleanups.set(root, () => { lifetime.abort(); observer?.disconnect(); close(); });
}
