// Planilha do Excel (.xlsx) simples: título em negrito e fixo, filtro, largura das colunas,
// links clicáveis e datas de verdade. Texto entra como texto: o Excel nunca executa como fórmula.
export type Cell = string | Date | { text: string; url: string };
export type Column = { title: string; min?: number; max?: number };

const xml = (s: string) => s
  // eslint-disable-next-line no-control-regex
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const colName = (i: number): string => (i >= 26 ? colName(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26));

/** Dias desde 30/12/1899, no horário local (é assim que o Excel guarda data) */
const serial = (d: Date) =>
  (Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes()) - Date.UTC(1899, 11, 30)) / 86400000;

const DATE_WIDTH = 16; // "28/12/2026 09:37"
const textOf = (c: Cell) => (typeof c === 'string' ? c : c instanceof Date ? '' : c.text);

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG = 'http://schemas.openxmlformats.org/package/2006';

export async function buildXlsx(sheet: string, columns: Column[], rows: Cell[][]): Promise<Uint8Array> {
  const { default: JSZip } = await import('jszip');
  const links: { ref: string; url: string }[] = [];

  // Estilos: 0 normal, 1 título, 2 link, 3 data
  const text = (ref: string, s: string, style: number) =>
    `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${xml(s)}</t></is></c>`;
  const cell = (c: Cell, ref: string): string => {
    if (typeof c === 'string') return c ? text(ref, c, 0) : '';
    if (c instanceof Date) return Number.isNaN(c.getTime()) ? '' : `<c r="${ref}" s="3"><v>${serial(c)}</v></c>`;
    links.push({ ref, url: c.url });
    return text(ref, c.text, 2);
  };

  const body = [
    `<row r="1">${columns.map((c, i) => text(`${colName(i)}1`, c.title, 1)).join('')}</row>`,
    ...rows.map((r, y) => `<row r="${y + 2}">${r.map((c, x) => cell(c, `${colName(x)}${y + 2}`)).join('')}</row>`),
  ].join('');

  const cols = columns.map((c, i) => {
    // O título ganha folga para a setinha do filtro
    const longest = Math.max(c.title.length + 3, ...rows.map(r => (r[i] instanceof Date ? DATE_WIDTH : textOf(r[i]).length)));
    const width = Math.min(c.max ?? 45, Math.max(c.min ?? 6, longest)) + 2;
    return `<col min="${i + 1}" max="${i + 1}" width="${width}" customWidth="1"/>`;
  }).join('');

  const name = xml(sheet.replace(/[[\]:*?/\\]/g, ' ').slice(0, 31).trim() || 'Lista');
  const range = `A1:${colName(columns.length - 1)}${rows.length + 1}`;
  const absRange = range.replace(/([A-Z]+)(\d+)/g, '$$$1$$$2');

  const zip = new JSZip();
  zip.file('[Content_Types].xml', `${HEAD}<Types xmlns="${PKG}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`);
  zip.file('_rels/.rels', `${HEAD}<Relationships xmlns="${PKG}/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  zip.file('xl/workbook.xml', `${HEAD}<workbook xmlns="${NS}" xmlns:r="${REL}"><bookViews><workbookView/></bookViews><sheets><sheet name="${name}" sheetId="1" r:id="rId1"/></sheets><definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">'${name.replace(/'/g, "''")}'!${absRange}</definedName></definedNames></workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', `${HEAD}<Relationships xmlns="${PKG}/relationships"><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${REL}/styles" Target="styles.xml"/></Relationships>`);
  zip.file('xl/styles.xml', `${HEAD}<styleSheet xmlns="${NS}"><numFmts count="1"><numFmt numFmtId="164" formatCode="dd/mm/yyyy\\ hh:mm"/></numFmts><fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><u/><sz val="11"/><color rgb="FF0563C1"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1F2937"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="left"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`);
  zip.file('xl/worksheets/sheet1.xml', `${HEAD}<worksheet xmlns="${NS}" xmlns:r="${REL}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${cols}</cols><sheetData>${body}</sheetData><autoFilter ref="${range}"/>${links.length ? `<hyperlinks>${links.map((l, i) => `<hyperlink ref="${l.ref}" r:id="rId${i + 1}"/>`).join('')}</hyperlinks>` : ''}</worksheet>`);
  if (links.length) {
    zip.file('xl/worksheets/_rels/sheet1.xml.rels', `${HEAD}<Relationships xmlns="${PKG}/relationships">${links.map((l, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/hyperlink" Target="${xml(l.url)}" TargetMode="External"/>`).join('')}</Relationships>`);
  }
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
