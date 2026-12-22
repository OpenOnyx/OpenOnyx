import JSZip from 'jszip';

export interface CellCoord {
  r: number;
  c: number;
}

export interface CellRange {
  s: CellCoord;
  e: CellCoord;
}

export interface ParsedSheetCell {
  type: 's' | 'n' | 'b' | 'e';
  value: string | number | boolean;
  formatted: string;
  formula?: string;
  styleIndex: number;
}

export interface ParsedSheet {
  name: string;
  xml: Document | null;
  ref: CellRange;
  merges: CellRange[];
  rowHeights: Map<number, number>;
  colWidthsPx: Map<number, number>;
  cells: Map<string, ParsedSheetCell>;
}

export interface ParsedWorkbook {
  sheets: ParsedSheet[];
  fonts: Element[];
  fills: Element[];
  formats: Element[];
}

const MAX_PREVIEW_ROW = 499;
const MAX_PREVIEW_COL = 79;

const BUILTIN_NUM_FMTS: Readonly<Record<number, string>> = {
  0: 'General',
  1: '0',
  2: '0.00',
  3: '#,##0',
  4: '#,##0.00',
  9: '0%',
  10: '0.00%',
  11: '0.00E+00',
  14: 'yyyy-mm-dd',
  15: 'dd-mmm-yy',
  16: 'dd-mmm',
  17: 'mmm-yy',
  22: 'yyyy-mm-dd hh:mm',
  37: '#,##0;(#,##0)',
  38: '#,##0;[Red](#,##0)',
  39: '#,##0.00;(#,##0.00)',
  40: '#,##0.00;[Red](#,##0.00)',
};

export function encodeCol(col: number): string {
  let n = col + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function decodeCol(letters: string): number {
  let col = 0;
  for (let i = 0; i < letters.length; i++) {
    const code = letters.charCodeAt(i);
    if (code >= 65 && code <= 90) {
      col = col * 26 + (code - 64);
    } else if (code >= 97 && code <= 122) {
      col = col * 26 + (code - 96);
    }
  }
  return Math.max(0, col - 1);
}

export function decodeCell(address: string): CellCoord {
  let clean = address.trim();
  if (clean.includes('$')) {
    clean = clean.replace(/\$/g, '');
  }
  let split = 0;
  while (split < clean.length && clean[split] >= 'A' && clean[split] <= 'z') {
    split++;
  }
  const colPart = clean.slice(0, split);
  const rowPart = clean.slice(split);
  const r = Math.max(0, (Number.parseInt(rowPart, 10) || 1) - 1);
  const c = colPart ? decodeCol(colPart) : 0;
  return { r, c };
}

export function encodeCell(coord: CellCoord): string {
  return `${encodeCol(coord.c)}${coord.r + 1}`;
}

export function decodeRange(ref: string): CellRange {
  const trimmed = ref.trim();
  if (!trimmed) return { s: { r: 0, c: 0 }, e: { r: 0, c: 0 } };
  const colon = trimmed.indexOf(':');
  if (colon === -1) {
    const start = decodeCell(trimmed);
    return { s: start, e: { ...start } };
  }
  const s = decodeCell(trimmed.slice(0, colon));
  const e = decodeCell(trimmed.slice(colon + 1));
  return {
    s: { r: Math.min(s.r, e.r), c: Math.min(s.c, e.c) },
    e: { r: Math.max(s.r, e.r), c: Math.max(s.c, e.c) },
  };
}

function stripQuotedAndEscaped(pattern: string): { text: string; prefix: string; suffix: string } {
  let text = '';
  let prefix = '';
  let suffix = '';
  let seenDigitPlaceholder = false;
  let i = 0;
  while (i < pattern.length) {
    const ch = pattern[i];
    if (ch === '"') {
      const end = pattern.indexOf('"', i + 1);
      const literal = end === -1 ? pattern.slice(i + 1) : pattern.slice(i + 1, end);
      if (!seenDigitPlaceholder) prefix += literal;
      else suffix += literal;
      i = end === -1 ? pattern.length : end + 1;
      continue;
    }
    if (ch === '\\' && i + 1 < pattern.length) {
      const literal = pattern[i + 1];
      if (!seenDigitPlaceholder) prefix += literal;
      else suffix += literal;
      i += 2;
      continue;
    }
    if (ch === '[' || ch === '_') {
      if (ch === '[') {
        const end = pattern.indexOf(']', i + 1);
        i = end === -1 ? i + 1 : end + 1;
      } else {
        i += 2;
      }
      continue;
    }
    if (ch === '#' || ch === '0' || ch === '?' || ch === '.' || ch === ',') {
      seenDigitPlaceholder = true;
      text += ch;
    } else if (ch === '%') {
      text += ch;
      suffix += '%';
    } else if (!seenDigitPlaceholder && '$€£¥₹'.includes(ch)) {
      prefix += ch;
    } else if (seenDigitPlaceholder && '$€£¥₹'.includes(ch)) {
      suffix += ch;
    }
    i++;
  }
  return { text, prefix, suffix };
}

function formatNumericValue(value: number, rawFormat?: string): string {
  if (!Number.isFinite(value)) return String(value);
  if (!rawFormat || rawFormat === 'General' || rawFormat === '@') {
    return String(value);
  }
  const positiveSection = rawFormat.split(';')[0] ?? rawFormat;
  const lower = positiveSection.toLowerCase();
  if ((lower.includes('yyyy') || lower.includes('yy')) && lower.includes('d')) {
    const days = value > 59 ? value - 1 : value;
    const date = new Date(Date.UTC(1899, 11, 30) + Math.round(days * 86400000));
    if (!Number.isNaN(date.getTime())) {
      return date.toISOString().slice(0, 10);
    }
  }
  const { text, prefix, suffix } = stripQuotedAndEscaped(positiveSection);
  const scaled = text.includes('%') ? value * 100 : value;
  const dotIndex = text.indexOf('.');
  let decimals = 0;
  if (dotIndex !== -1) {
    for (let i = dotIndex + 1; i < text.length; i++) {
      if (text[i] === '0' || text[i] === '#') decimals++;
    }
  }
  const useGrouping = (dotIndex === -1 ? text : text.slice(0, dotIndex)).includes(',');
  const sign = scaled < 0 ? '-' : '';
  const absFormatted = Math.abs(scaled).toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
    useGrouping,
  });
  return `${sign}${prefix}${absFormatted}${suffix}`;
}

function collectSiText(si: Element): string {
  const richRuns = Array.from(si.children).filter(child => child.localName === 'r');
  if (richRuns.length > 0) {
    return richRuns
      .map(run => Array.from(run.children).find(child => child.localName === 't')?.textContent ?? '')
      .join('');
  }
  return Array.from(si.children)
    .filter(child => child.localName === 't')
    .map(node => node.textContent ?? '')
    .join('');
}

function normalizeZipPath(target: string): string {
  const cleaned = target.replace(/\\/g, '/').replace(/^\//, '').replace(/^\.\//, '');
  return cleaned.startsWith('xl/') ? cleaned : `xl/${cleaned}`;
}

export async function parseXlsxWorkbook(bytes: Uint8Array): Promise<ParsedWorkbook> {
  const zip = await JSZip.loadAsync(bytes);
  const entries = Object.values(zip.files);
  const sizes = entries.map(
    entry => (entry as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize || 0,
  );
  if (
    entries.length > 4000
    || sizes.some(size => size > 25 * 1024 * 1024)
    || sizes.reduce((sum, size) => sum + size, 0) > 80 * 1024 * 1024
  ) {
    throw new Error('Workbook too large');
  }

  const parser = new DOMParser();
  const workbookXml = await zip.file('xl/workbook.xml')?.async('text');
  if (!workbookXml) throw new Error('No worksheets');
  const workbookDoc = parser.parseFromString(workbookXml, 'application/xml');
  const sheetNodes = Array.from(workbookDoc.getElementsByTagName('sheet'));
  if (!sheetNodes.length) throw new Error('No worksheets');

  const relsXml = await zip.file('xl/_rels/workbook.xml.rels')?.async('text');
  const relsDoc = relsXml ? parser.parseFromString(relsXml, 'application/xml') : null;
  const relTargets = new Map<string, string>();
  for (const rel of Array.from(relsDoc?.getElementsByTagName('Relationship') ?? [])) {
    const id = rel.getAttribute('Id');
    const target = rel.getAttribute('Target');
    if (id && target) relTargets.set(id, normalizeZipPath(target));
  }

  const sharedStrings: string[] = [];
  const sharedStringsXml = await zip.file('xl/sharedStrings.xml')?.async('text');
  if (sharedStringsXml) {
    const sstDoc = parser.parseFromString(sharedStringsXml, 'application/xml');
    for (const si of Array.from(sstDoc.getElementsByTagName('si'))) {
      sharedStrings.push(collectSiText(si));
    }
  }

  const stylesXml = await zip.file('xl/styles.xml')?.async('text');
  const stylesDoc = stylesXml ? parser.parseFromString(stylesXml, 'application/xml') : null;
  const customNumFmts = new Map<number, string>();
  for (const numFmt of Array.from(stylesDoc?.querySelectorAll('numFmts > numFmt') ?? [])) {
    const id = Number(numFmt.getAttribute('numFmtId'));
    const code = numFmt.getAttribute('formatCode');
    if (Number.isFinite(id) && code !== null) customNumFmts.set(id, code);
  }
  const fonts = Array.from(stylesDoc?.querySelectorAll('fonts > font') ?? []);
  const fills = Array.from(stylesDoc?.querySelectorAll('fills > fill') ?? []);
  const formats = Array.from(stylesDoc?.querySelectorAll('cellXfs > xf') ?? []);

  const formatForStyle = (styleIndex: number): string | undefined => {
    const xf = formats[styleIndex];
    if (!xf) return undefined;
    const fmtId = Number(xf.getAttribute('numFmtId') ?? 0);
    return customNumFmts.get(fmtId) ?? BUILTIN_NUM_FMTS[fmtId];
  };

  const sheets: ParsedSheet[] = [];
  for (let index = 0; index < sheetNodes.length; index++) {
    const sheetNode = sheetNodes[index];
    const name = sheetNode.getAttribute('name') || `Sheet${index + 1}`;
    const relId = sheetNode.getAttribute('r:id') || sheetNode.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') || '';
    const sheetPath = relTargets.get(relId) || `xl/worksheets/sheet${index + 1}.xml`;
    const sheetXml = await zip.file(sheetPath)?.async('text');
    const doc = sheetXml ? parser.parseFromString(sheetXml, 'application/xml') : null;

    const dimensionRef = doc?.querySelector('dimension')?.getAttribute('ref') ?? '';
    const ref: CellRange = dimensionRef ? decodeRange(dimensionRef) : { s: { r: 0, c: 0 }, e: { r: 0, c: 0 } };
    let maxR = dimensionRef ? ref.e.r : 0;
    let maxC = dimensionRef ? ref.e.c : 0;

    const colWidthsPx = new Map<number, number>();
    for (const colEl of Array.from(doc?.querySelectorAll('cols > col') ?? [])) {
      const min = Math.max(1, Number(colEl.getAttribute('min') || 1)) - 1;
      const max = Math.min(MAX_PREVIEW_COL, Math.max(0, Number(colEl.getAttribute('max') || min + 1) - 1));
      const width = Number(colEl.getAttribute('width'));
      if (Number.isFinite(width) && width > 0) {
        const wpx = Math.round(width * 7);
        for (let c = min; c <= max; c++) colWidthsPx.set(c, wpx);
      }
    }

    const merges: CellRange[] = [];
    for (const mergeEl of Array.from(doc?.querySelectorAll('mergeCells > mergeCell') ?? [])) {
      const mRef = mergeEl.getAttribute('ref');
      if (mRef) {
        const parsed = decodeRange(mRef);
        merges.push(parsed);
        maxR = Math.max(maxR, parsed.e.r);
        maxC = Math.max(maxC, parsed.e.c);
      }
    }

    const rowHeights = new Map<number, number>();
    const cells = new Map<string, ParsedSheetCell>();

    for (const rowEl of Array.from(doc?.querySelectorAll('sheetData > row') ?? [])) {
      const rowNumAttr = Number(rowEl.getAttribute('r'));
      const rIdx = Number.isFinite(rowNumAttr) && rowNumAttr > 0 ? rowNumAttr - 1 : 0;
      maxR = Math.max(maxR, rIdx);
      if (rIdx > MAX_PREVIEW_ROW) continue;

      const ht = Number(rowEl.getAttribute('ht'));
      if (Number.isFinite(ht) && ht > 0) rowHeights.set(rIdx, ht);

      for (const cellEl of Array.from(rowEl.children)) {
        if (cellEl.localName !== 'c') continue;
        const addr = cellEl.getAttribute('r');
        if (!addr) continue;
        const coord = decodeCell(addr);
        maxR = Math.max(maxR, coord.r);
        maxC = Math.max(maxC, coord.c);
        if (coord.r > MAX_PREVIEW_ROW || coord.c > MAX_PREVIEW_COL) continue;

        const tAttr = cellEl.getAttribute('t') || 'n';
        const styleIndex = Number(cellEl.getAttribute('s') || 0) || 0;
        const formulaNode = Array.from(cellEl.children).find(child => child.localName === 'f');
        const valueNode = Array.from(cellEl.children).find(child => child.localName === 'v');
        const inlineNode = Array.from(cellEl.children).find(child => child.localName === 'is');
        const rawVal = valueNode?.textContent ?? '';
        const formula = formulaNode?.textContent || undefined;

        let type: ParsedSheetCell['type'] = 'n';
        let value: string | number | boolean = '';
        let formatted = '';

        if (tAttr === 's') {
          type = 's';
          const strVal = sharedStrings[Number(rawVal)] ?? '';
          value = strVal;
          formatted = strVal;
        } else if (tAttr === 'inlineStr') {
          type = 's';
          const strVal = inlineNode ? collectSiText(inlineNode) : '';
          value = strVal;
          formatted = strVal;
        } else if (tAttr === 'str') {
          type = 's';
          value = rawVal;
          formatted = rawVal;
        } else if (tAttr === 'b') {
          type = 'b';
          const boolVal = rawVal === '1' || rawVal.toLowerCase() === 'true';
          value = boolVal;
          formatted = boolVal ? 'TRUE' : 'FALSE';
        } else if (tAttr === 'e') {
          type = 'e';
          value = rawVal;
          formatted = rawVal;
        } else if (rawVal !== '') {
          const num = Number(rawVal);
          if (Number.isFinite(num)) {
            type = 'n';
            value = num;
            formatted = formatNumericValue(num, formatForStyle(styleIndex));
          } else {
            type = 's';
            value = rawVal;
            formatted = rawVal;
          }
        } else if (formula) {
          type = 's';
          value = '';
          formatted = '';
        } else {
          continue;
        }

        cells.set(addr, { type, value, formatted, formula, styleIndex });
      }
    }

    ref.e = { r: maxR, c: maxC };
    sheets.push({ name, xml: doc, ref, merges, rowHeights, colWidthsPx, cells });
  }

  return { sheets, fonts, fills, formats };
}
