// 파트너 배송 명단 내려받기 파일(CSV·XLSX·PDF, SCR-023, POL-016·023, FR-064).
// 칸은 받는 분 이름·연락처·배송 주소·주문번호·상품과 송장 묶음 등록에 쓰는 항목 번호다(openapi createPartnerMerchDeliveryExport).
// CSV·XLSX는 수식으로 읽힐 첫 글자를 막고(guidelines §9), XLSX는 외부 라이브러리를 더하지 않으려고 최소 ZIP 한 장을 직접 만든다.
import { fileDateOf } from './merch-partner.js';

export type DeliveryExportFormat = 'CSV' | 'XLSX' | 'PDF';

export interface DeliveryExportRow {
  /** 사람이 읽는 주문번호 */
  orderNumber: string;
  productName: string;
  recipientName: string;
  recipientPhone: string;
  address: string;
  itemId: string;
}

export interface DeliveryExportFile {
  body: Uint8Array;
  contentType: string;
  filename: string;
}

const HEADER = ['주문번호', '상품', '받는분', '연락처', '배송주소', 'itemId'];

const safeCell = (value: string): string => (/^[=+\-@\t\r\0]/.test(value) ? `'${value}` : value);

const cellsOf = (r: DeliveryExportRow): string[] => [r.orderNumber, r.productName, r.recipientName, r.recipientPhone, r.address, r.itemId];

function csvFile(rows: readonly DeliveryExportRow[], nowMs: number): DeliveryExportFile {
  const lines = [HEADER.join(',')];
  for (const r of rows) lines.push(cellsOf(r).map((v) => `"${safeCell(v).replaceAll('"', '""')}"`).join(','));
  const body = new TextEncoder().encode(`\uFEFF${lines.join('\r\n')}\r\n`);
  return { body, contentType: 'text/csv; charset=utf-8', filename: `굿즈배송명단_${fileDateOf(nowMs)}.csv` };
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of data) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

interface ZipEntry {
  name: string;
  data: Uint8Array;
}

function zipStore(entries: readonly ZipEntry[]): Uint8Array {
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const enc = new TextEncoder();
  for (const e of entries) {
    const name = enc.encode(e.name);
    const crc = crc32(e.data);
    const local = new Uint8Array(30 + name.length + e.data.length);
    const dv = new DataView(local.buffer);
    dv.setUint32(0, 0x04034b50, true);
    dv.setUint16(4, 20, true);
    dv.setUint16(6, 0, true);
    dv.setUint16(8, 0, true);
    dv.setUint16(10, 0, true);
    dv.setUint16(12, 0, true);
    dv.setUint32(14, crc, true);
    dv.setUint32(18, e.data.length, true);
    dv.setUint32(22, e.data.length, true);
    dv.setUint16(26, name.length, true);
    dv.setUint16(28, 0, true);
    local.set(name, 30);
    local.set(e.data, 30 + name.length);
    chunks.push(local);
    const cd = new Uint8Array(46 + name.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, e.data.length, true);
    cv.setUint32(24, e.data.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    cd.set(name, 46);
    central.push(cd);
    offset += local.length;
  }
  const centralSize = central.reduce((sum, c) => sum + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  const total = chunks.reduce((sum, c) => sum + c.length, 0) + centralSize + end.length;
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of [...chunks, ...central, end]) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

const xmlEscape = (v: string): string => v.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

function columnName(i: number): string {
  let n = i + 1;
  let out = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    out = String.fromCharCode(65 + r) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function xlsxFile(rows: readonly DeliveryExportRow[], nowMs: number): DeliveryExportFile {
  const enc = new TextEncoder();
  const sheetRows = [HEADER, ...rows.map(cellsOf)]
    .map((cells, r) => `<row r="${r + 1}">${cells.map((v, c) => `<c r="${columnName(c)}${r + 1}" t="inlineStr"><is><t>${xmlEscape(safeCell(v))}</t></is></c>`).join('')}</row>`)
    .join('');
  const entries: ZipEntry[] = [
    {
      name: '[Content_Types].xml',
      data: enc.encode(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
      ),
    },
    {
      name: '_rels/.rels',
      data: enc.encode(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
      ),
    },
    {
      name: 'xl/workbook.xml',
      data: enc.encode(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="굿즈 배송 명단" sheetId="1" r:id="rId1"/></sheets></workbook>',
      ),
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data: enc.encode(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
      ),
    },
    {
      name: 'xl/worksheets/sheet1.xml',
      data: enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheetRows}</sheetData></worksheet>`),
    },
  ];
  return {
    body: zipStore(entries),
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    filename: `굿즈배송명단_${fileDateOf(nowMs)}.xlsx`,
  };
}

/**
 * PDF 문자열: 모든 글자를 UTF-16BE 16진 문자열로 쓴다. 글꼴은 Adobe-Korea1 표준 CID 글꼴(HYSMyeongJo)이라
 * 한글은 보는 프로그램의 글꼴 대체에 맡긴다 [가정](글꼴 파일을 싣지 않는다).
 */
function pdfText(v: string): string {
  const bytes = Buffer.from(`\uFEFF${v}`, 'utf16le');
  for (let i = 0; i + 1 < bytes.length; i += 2) [bytes[i], bytes[i + 1]] = [bytes[i + 1]!, bytes[i]!];
  return `<${bytes.toString('hex').toUpperCase()}>`;
}

function pdfFile(rows: readonly DeliveryExportRow[], nowMs: number): DeliveryExportFile {
  const lines = [`굿즈 배송 명단 ${fileDateOf(nowMs)}`, HEADER.join(' | '), ...rows.map((r) => cellsOf(r).map(safeCell).join(' | '))];
  const content = ['BT', '/F1 8 Tf', '40 800 Td', '12 TL', ...lines.flatMap((l) => [`${pdfText(l)} Tj`, 'T*']), 'ET'].join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 6 0 R >>',
    '<< /Type /Font /Subtype /Type0 /BaseFont /HYSMyeongJo-Medium /Encoding /UniKS-UCS2-H /DescendantFonts [5 0 R] >>',
    '<< /Type /Font /Subtype /CIDFontType0 /BaseFont /HYSMyeongJo-Medium /CIDSystemInfo << /Registry (Adobe) /Ordering (Korea1) /Supplement 2 >> >>',
    `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return { body: Buffer.from(pdf, 'latin1'), contentType: 'application/pdf', filename: `굿즈배송명단_${fileDateOf(nowMs)}.pdf` };
}

/** 형식 하나의 파일과 Content-Type·파일 이름(Content-Disposition은 받는 층이 붙인다) */
export function deliveryExportFile(format: DeliveryExportFormat, rows: readonly DeliveryExportRow[], nowMs: number): DeliveryExportFile {
  if (format === 'CSV') return csvFile(rows, nowMs);
  if (format === 'XLSX') return xlsxFile(rows, nowMs);
  return pdfFile(rows, nowMs);
}
