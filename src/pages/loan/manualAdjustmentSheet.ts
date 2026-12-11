// Reads the bank's manual-adjustment sheet: one row per GL (MainCode, Name, then one column per
// branch). Comes from an .xlsx file, a CSV, or cells pasted from Excel (tab separated). Amounts keep
// the sheet's sign; "(1,234.50)" is negative and "-" is zero. The server decides which GLs become
// entries.

export type SheetCell = { mainCode: string; branchCode: string; value: number };

export type ParsedSheet = {
  cells: SheetCell[];
  gls: Array<{ mainCode: string; name: string }>;
  branchCount: number;
  error: string | null;
};

const splitLine = (line: string, delimiter: string): string[] => {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delimiter) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out;
};

export const parseAmount = (raw: string): number | null => {
  const s = String(raw ?? '').replace(/[\s ]|Rs\.?|NPR/gi, '');
  if (!s) return null;
  if (/^[-–—]+$/.test(s)) return 0;
  const negative = /^\(.*\)$/.test(s) || /^[-−]/.test(s);
  const v = Number(s.replace(/[(),\-−]/g, ''));
  if (!Number.isFinite(v)) return null;
  return negative ? -v : v;
};

const clean = (c: string) => String(c ?? '').replace(/[\u0000﻿ ]/g, ' ').trim();

// "001", "1", "1.0", "001 - NEWROAD" → "001"
const branchOf = (c: string): string | null => {
  const m = /^(\d{1,4})(?:\.0+)?(?:\s*[-–:]\s*\S.*)?$/.exec(clean(c));
  if (!m) return null;
  return m[1].length < 3 ? m[1].padStart(3, '0') : m[1];
};
const GL = /^\d{5,}$/;
const GL_HEADER = /main\s*code|gl\s*code|^gl$|account\s*(code|no)/i;

/** Rows of cell text (from a file or a paste) → sheet cells. */
export function parseRows(input: string[][]): ParsedSheet {
  const empty: ParsedSheet = { cells: [], gls: [], branchCount: 0, error: null };
  const rows = input.map((r) => (r || []).map(clean)).filter((r) => r.some((c) => c));
  if (!rows.length) return empty;

  const headerAt = rows.findIndex(
    (r) => r.some((c) => GL_HEADER.test(c)) || r.filter((c) => branchOf(c)).length >= 3,
  );
  if (headerAt < 0) {
    const first = rows[0].filter((c) => c).slice(0, 4).join(' | ').slice(0, 80);
    return {
      ...empty,
      error: `No header row found. The first row reads "${first}". The sheet needs a header row: MainCode, Name, 001, 002 … (branch codes).`,
    };
  }
  const header = rows[headerAt];
  const named = header.findIndex((c) => GL_HEADER.test(c));
  // GL column: the "MainCode" header, else the first column holding GL numbers in the data rows
  const glCol =
    named >= 0
      ? named
      : Math.max(
          0,
          header.findIndex((_c, i) => rows.slice(headerAt + 1).some((r) => GL.test((r[i] || '').replace(/\s/g, '')))),
        );
  const branchCols = header
    .map((c, i) => ({ i, code: i > glCol ? branchOf(c) : null }))
    .filter((c): c is { i: number; code: string } => !!c.code);
  if (!branchCols.length) {
    return { ...empty, error: 'The header row has no branch columns (001, 002 …).' };
  }

  const cells: SheetCell[] = [];
  const gls: ParsedSheet['gls'] = [];
  rows.slice(headerAt + 1).forEach((r) => {
    const mainCode = (r[glCol] || '').replace(/\s/g, '').replace(/\.0+$/, '');
    if (!GL.test(mainCode)) return;
    const nameCell = r[glCol + 1] || '';
    const name = branchCols.some((b) => b.i === glCol + 1) ? '' : nameCell;
    gls.push({ mainCode, name });
    branchCols.forEach(({ i, code }) => {
      const value = parseAmount(r[i] ?? '');
      if (value !== null) cells.push({ mainCode, branchCode: code, value });
    });
  });
  if (!gls.length) {
    return { ...empty, error: 'No GL rows found under the header (a MainCode such as 9483012000001 on each row).' };
  }
  return { cells, gls, branchCount: branchCols.length, error: null };
}

/** Pasted / CSV text → rows. Tab separated when pasted from Excel, else comma (CSV). */
export function textToRows(text: string): string[][] {
  const lines = String(text || '')
    .replace(/\u0000/g, '')
    .replace(/^﻿/, '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .filter((l) => l.trim());
  const delimiter = lines.some((l) => l.includes('\t')) ? '\t' : lines.some((l) => l.includes(',')) ? ',' : ';';
  return lines.map((l) => splitLine(l, delimiter));
}

export const parseSheet = (text: string): ParsedSheet => parseRows(textToRows(text));
