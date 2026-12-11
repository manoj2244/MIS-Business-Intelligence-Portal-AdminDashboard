// Minimal .xlsx reader (no library): an .xlsx is a zip of XML parts. Unzips with the browser's
// DecompressionStream and returns each worksheet as rows of cell text (numbers as plain numbers,
// e.g. "-3747389.98"). Formulas give their saved result. Old binary .xls is not supported.

export type XlsxSheet = { name: string; rows: string[][] };

const u16 = (b: DataView, o: number) => b.getUint16(o, true);
const u32 = (b: DataView, o: number) => b.getUint32(o, true);

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function unzip(buffer: ArrayBuffer): Promise<Map<string, string>> {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i -= 1) {
    if (u32(view, i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('not a zip');
  const count = u16(view, eocd + 10);
  let p = u32(view, eocd + 16);
  const decoder = new TextDecoder();
  const files = new Map<string, string>();
  for (let n = 0; n < count; n += 1) {
    if (u32(view, p) !== 0x02014b50) break;
    const method = u16(view, p + 10);
    const size = u32(view, p + 20);
    const nameLen = u16(view, p + 28);
    const extraLen = u16(view, p + 30);
    const commentLen = u16(view, p + 32);
    const local = u32(view, p + 42);
    const name = decoder.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    if (!name.endsWith('.xml') && !name.endsWith('.rels')) continue;
    const start = local + 30 + u16(view, local + 26) + u16(view, local + 28);
    const raw = bytes.subarray(start, start + size);
    if (method !== 0 && method !== 8) continue;
    files.set(name, decoder.decode(method === 8 ? await inflateRaw(raw) : raw));
  }
  return files;
}

const xml = (text: string) => new DOMParser().parseFromString(text, 'application/xml');
const all = (node: Document | Element, tag: string) => Array.from(node.getElementsByTagNameNS('*', tag));

const colIndex = (ref: string) => {
  const letters = (ref.match(/^[A-Z]+/i)?.[0] || 'A').toUpperCase();
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
};

export async function readXlsx(buffer: ArrayBuffer): Promise<XlsxSheet[]> {
  const files = await unzip(buffer);
  const workbook = files.get('xl/workbook.xml');
  if (!workbook) throw new Error('not an .xlsx workbook');

  const shared = files.has('xl/sharedStrings.xml')
    ? all(xml(files.get('xl/sharedStrings.xml')!), 'si').map((si) =>
        all(si, 't')
          .map((t) => t.textContent || '')
          .join(''),
      )
    : [];

  const targets = new Map<string, string>();
  const rels = files.get('xl/_rels/workbook.xml.rels');
  if (rels) {
    all(xml(rels), 'Relationship').forEach((r) => {
      const target = r.getAttribute('Target') || '';
      targets.set(r.getAttribute('Id') || '', target.startsWith('/') ? target.slice(1) : `xl/${target}`);
    });
  }

  const sheets: XlsxSheet[] = [];
  all(xml(workbook), 'sheet').forEach((s, i) => {
    const relId =
      s.getAttribute('r:id') ||
      s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') ||
      '';
    const path = targets.get(relId) || `xl/worksheets/sheet${i + 1}.xml`;
    const text = files.get(path);
    if (!text) return;
    const rows: string[][] = [];
    all(xml(text), 'row').forEach((row) => {
      const r = Number(row.getAttribute('r') || rows.length + 1) - 1;
      const cells: string[] = [];
      all(row, 'c').forEach((c, k) => {
        const ref = c.getAttribute('r');
        const ci = ref ? colIndex(ref) : k;
        const type = c.getAttribute('t');
        const v = all(c, 'v')[0]?.textContent ?? '';
        let value = v;
        if (type === 's') value = shared[Number(v)] ?? '';
        else if (type === 'inlineStr') value = all(c, 't').map((t) => t.textContent || '').join('');
        else if (type === 'b') value = v === '1' ? 'TRUE' : 'FALSE';
        cells[ci] = value;
      });
      rows[r] = Array.from(cells, (x) => x ?? '');
    });
    sheets.push({ name: s.getAttribute('name') || `Sheet${i + 1}`, rows: Array.from(rows, (x) => x ?? []) });
  });
  return sheets;
}
