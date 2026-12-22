import { notifyResourceViewState, subscribeResourceViewState, type ResourceViewState } from './ResourceViewState';
import { createElement, ArrowUp, ArrowDown } from 'lucide';
import { decodeCell, encodeCell, encodeCol, parseXlsxWorkbook } from './xlsxReader';

const color = (node: Element | null): string | undefined => {
  const rgb = node?.getAttribute('rgb'); return rgb && /^(?:[a-f\d]{6}|[a-f\d]{8})$/i.test(rgb) ? `#${rgb.slice(-6)}` : undefined;
};
export async function renderSpreadsheet(bytes: Uint8Array, state: ResourceViewState = {}) {
  const workbook = await parseXlsxWorkbook(bytes);
  const { fonts, fills, formats } = workbook;
  const element = document.createElement('section'); element.className = 'file-preview-spreadsheet';
  const scroller = document.createElement('div'); scroller.className = 'file-preview-sheet-scroll'; scroller.tabIndex = 0;
  const tabs = document.createElement('div'); tabs.className = 'file-preview-sheet-tabs'; tabs.setAttribute('role', 'tablist'); tabs.setAttribute('aria-label', 'Worksheets');
  const note = document.createElement('small'); note.className = 'file-preview-sheet-limit';
  const search = document.createElement('div'); search.className = 'file-preview-sheet-search';
  const input = document.createElement('input'); input.type = 'search'; input.placeholder = 'Search sheet...'; input.setAttribute('aria-label', 'Search current sheet');
  const matchesLabel = document.createElement('span'); matchesLabel.setAttribute('aria-live', 'polite');
  const previous = document.createElement('button'), next = document.createElement('button');
  previous.type = next.type = 'button'; previous.append(createElement(ArrowUp, { width: 16, height: 16, 'stroke-width': 2.5 })); next.append(createElement(ArrowDown, { width: 16, height: 16, 'stroke-width': 2.5 })); previous.setAttribute('aria-label', 'Previous match'); next.setAttribute('aria-label', 'Next match');
  search.append(input, matchesLabel, previous, next);
  const details = document.createElement('div'); details.className = 'file-preview-cell-details'; details.hidden = true; details.setAttribute('role', 'status');
  element.append(search, scroller, details, tabs, note);
  state.count = workbook.sheets.length;
  state.sheetPositions ||= {};
  let active = Math.max(0, Math.min(state.sheet || 0, workbook.sheets.length - 1)), disposed = false, revision = 0;
  const buttons: HTMLButtonElement[] = [];
  const tables = new Map<number, HTMLTableElement>();
  let selected: HTMLTableCellElement | null = null, matches: HTMLTableCellElement[] = [], matchIndex = -1;
  const savePosition = () => { state.sheetPositions![workbook.sheets[active].name] = { top: scroller.scrollTop, left: scroller.scrollLeft, cell: selected?.dataset.address }; };
  const select = (cell: HTMLTableCellElement, focus = false) => {
    selected?.classList.remove('file-preview-cell-selected'); selected = cell; selected.classList.add('file-preview-cell-selected');
    const address = cell.dataset.address!, source = workbook.sheets[active].cells.get(address);
    details.replaceChildren(); details.hidden = false;
    const label = document.createElement('strong'); label.textContent = address;
    const value = document.createElement('span'); value.textContent = `Full value: ${cell.textContent || '(empty)'}`;
    details.append(label, value);
    if (source?.formula) { const formula = document.createElement('span'); formula.textContent = `Formula: =${source.formula}`; details.append(formula); }
    if (focus) cell.focus({ preventScroll: true }); savePosition();
  };
  const find = () => {
    matches.forEach(cell => cell.classList.remove('file-preview-cell-match'));
    const query = input.value.trim().toLocaleLowerCase();
    matches = query ? Array.from(scroller.querySelectorAll<HTMLTableCellElement>('td')).filter(cell => (cell.textContent || '').toLocaleLowerCase().includes(query)) : [];
    matches.forEach(cell => cell.classList.add('file-preview-cell-match')); matchIndex = -1;
    matchesLabel.textContent = query ? `${matches.length} matches` : ''; previous.disabled = next.disabled = !matches.length;
  };
  const goMatch = (direction: number) => {
    if (!matches.length) return;
    matchIndex = (matchIndex + direction + matches.length) % matches.length;
    select(matches[matchIndex]); matches[matchIndex].scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    matchesLabel.textContent = `${matchIndex + 1} / ${matches.length} matches`;
  };
  input.oninput = find; previous.onclick = () => goMatch(-1); next.onclick = () => goMatch(1);
  input.onkeydown = event => { if (event.key === 'Enter') { event.preventDefault(); goMatch(event.shiftKey ? -1 : 1); } };
  element.addEventListener('click', event => event.stopPropagation());
  element.addEventListener('pointerdown', event => { if ((event.target as HTMLElement).closest('td, input, button')) event.stopPropagation(); });
  scroller.addEventListener('scroll', savePosition);
  scroller.addEventListener('click', event => { const cell = (event.target as HTMLElement).closest<HTMLTableCellElement>('td'); if (cell) select(cell, true); });
  scroller.addEventListener('keydown', event => {
    if (!selected && ['Enter', ' ', 'ArrowDown', 'ArrowRight'].includes(event.key)) {
      const first = scroller.querySelector<HTMLTableCellElement>('td');
      if (first) { event.preventDefault(); select(first, true); } return;
    }
    if (!selected || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault(); const position = decodeCell(selected.dataset.address!);
    position.r = Math.max(0, position.r + (event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0));
    position.c = Math.max(0, position.c + (event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0));
    const cell = scroller.querySelector<HTMLTableCellElement>(`[data-address="${encodeCell(position)}"]`);
    if (cell) { select(cell, true); cell.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }); }
  });
  const mountTable = (table: HTMLTableElement) => {
    const sheet = workbook.sheets[active];
    const position = state.sheetPositions![sheet.name];
    scroller.replaceChildren(table); selected = null; details.hidden = true;
    scroller.scrollTop = position?.top || 0; scroller.scrollLeft = position?.left || 0;
    const cell = position?.cell ? table.querySelector<HTMLTableCellElement>(`[data-address="${position.cell}"]`) : null;
    if (cell) select(cell);
    note.textContent = sheet.ref.e.r > 499 || sheet.ref.e.c > 79 ? 'Preview limited to 500 rows and 80 columns. Open the original for the full sheet.' : '';
    find();
  };
  const draw = async () => {
    const attempt = ++revision, sheet = workbook.sheets[active], name = sheet.name;
    state.sheet = active;
    buttons.forEach((button, index) => { button.setAttribute('aria-selected', String(index === active)); button.tabIndex = index === active ? 0 : -1; });
    const existing = tables.get(active); if (existing) { mountTable(existing); return; }
    if (disposed || attempt !== revision) return;
    const lastRow = Math.min(sheet.ref.e.r, 499), lastColumn = Math.min(sheet.ref.e.c, 79);
    const merges = sheet.merges;
    const table = document.createElement('table'); table.setAttribute('aria-label', name);
    const header = document.createElement('tr'); header.append(document.createElement('th'));
    for (let column = 0; column <= lastColumn; column++) { const th = document.createElement('th'); th.textContent = encodeCol(column); header.append(th); }
    const head = document.createElement('thead'); head.append(header); table.append(head);
    const body = document.createElement('tbody');
    for (let row = 0; row <= lastRow; row++) {
      if (row % 50 === 49) { await new Promise(resolve => setTimeout(resolve, 0)); if (disposed || attempt !== revision) return; }
      const tr = document.createElement('tr');
      const rowHeader = document.createElement('th'); rowHeader.textContent = String(row + 1); rowHeader.scope = 'row'; tr.append(rowHeader);
      const rowHeight = sheet.rowHeights.get(row); if (rowHeight) tr.style.height = `${Math.min(rowHeight, 200)}pt`;
      for (let column = 0; column <= lastColumn; column++) {
        const merge = merges.find(m => row >= m.s.r && row <= m.e.r && column >= m.s.c && column <= m.e.c);
        if (merge && (row !== merge.s.r || column !== merge.s.c)) continue;
        const address = encodeCell({ r: row, c: column }), cell = sheet.cells.get(address);
        const text = cell?.formatted ?? '';
        const td = document.createElement('td'); td.dataset.address = address; td.tabIndex = -1; td.setAttribute('aria-label', `${address}: ${text || 'empty'}`);
        if (merge) { td.rowSpan = Math.min(merge.e.r, lastRow) - row + 1; td.colSpan = Math.min(merge.e.c, lastColumn) - column + 1; }
        td.textContent = text; td.title = text;
        if (cell?.type === 'n') td.style.textAlign = 'right';
        const format = formats[cell?.styleIndex || 0], font = fonts[Number(format?.getAttribute('fontId') || 0)], fill = fills[Number(format?.getAttribute('fillId') || 0)];
        if (font?.querySelector('b')) td.style.fontWeight = '700'; if (font?.querySelector('i')) td.style.fontStyle = 'italic';
        const size = Number(font?.querySelector('sz')?.getAttribute('val')); if (size > 0) td.style.fontSize = `${Math.min(size, 40)}pt`;
        const foreground = color(font?.querySelector('color') || null), background = color(fill?.querySelector('fgColor') || null);
        if (foreground) td.style.color = foreground; if (background) td.style.backgroundColor = background;
        const alignment = format?.querySelector('alignment');
        const align = alignment?.getAttribute('horizontal'); if (['left', 'center', 'right', 'justify'].includes(align || '')) td.style.textAlign = align!;
        if (alignment?.getAttribute('wrapText') === '1') td.style.whiteSpace = 'normal';
        const width = sheet.colWidthsPx.get(column); if (width) td.style.minWidth = `${Math.min(width, 400)}px`;
        tr.append(td);
      }
      body.append(tr);
    }
    table.append(body); if (tables.size >= 3) tables.delete(tables.keys().next().value!); tables.set(active, table); mountTable(table);
  };
  workbook.sheets.forEach((sheet, index) => {
    const button = document.createElement('button'); button.type = 'button'; button.textContent = sheet.name; button.setAttribute('role', 'tab');
    button.onclick = () => { savePosition(); active = index; state.sheet = active; notifyResourceViewState(state); void draw(); };
    button.onkeydown = event => { if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); const target = (index + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length; buttons[target].click(); buttons[target].focus(); } }; buttons.push(button); tabs.append(button);
  });
  const unsubscribe = subscribeResourceViewState(state, () => { if (!disposed && state.sheet !== active) { active = Math.max(0, Math.min(state.sheet || 0, workbook.sheets.length - 1)); void draw(); } });
  await draw();
  return { element, destroy() { savePosition(); disposed = true; unsubscribe(); revision++; scroller.replaceChildren(); tables.clear(); } };
}
