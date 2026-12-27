// 파트너 배송 명단 내려받기 파일(CSV·XLSX·PDF, SCR-023, POL-016·023, FR-064).
// 칸은 받는 분 이름·연락처·배송 주소·주문번호·상품과 송장 묶음 등록에 쓰는 항목 번호다(openapi createPartnerMerchDeliveryExport).
// CSV·XLSX 쓰기와 수식 막기는 예매자 명단과 같은 export-file.ts를 쓴다.
import { createDeflate } from 'node:zlib';
import { Compressor, CSV_CONTENT_TYPE, csvWriter, type ExportFile, type ExportFileWriter, FAST_COMPRESSION, safeCell, XLSX_CONTENT_TYPE, xlsxWriter } from './export-file.js';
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

const HEADER = ['주문번호', '상품', '받는분', '연락처', '배송주소', 'itemId'];

const cellsOf = (r: DeliveryExportRow): string[] => [r.orderNumber, r.productName, r.recipientName, r.recipientPhone, r.address, r.itemId];

/**
 * PDF 문자열: 모든 글자를 UTF-16BE 16진 문자열로 쓴다. 글꼴은 Adobe-Korea1 표준 CID 글꼴(HYSMyeongJo)이라
 * 한글은 보는 프로그램의 글꼴 대체에 맡긴다 [가정](글꼴 파일을 싣지 않는다).
 */
function pdfText(v: string): string {
  const bytes = Buffer.from(`\uFEFF${v}`, 'utf16le');
  for (let i = 0; i + 1 < bytes.length; i += 2) [bytes[i], bytes[i + 1]] = [bytes[i + 1]!, bytes[i]!];
  return `<${bytes.toString('hex').toUpperCase()}>`;
}

/** 한 쪽에 모든 줄을 쓴다. 본문은 묶음마다 압축한다(FlateDecode) */
function pdfWriter(nowMs: number): ExportFileWriter {
  const content = new Compressor(createDeflate(FAST_COMPRESSION));
  const show = (line: string): string => `${pdfText(line)} Tj\nT*\n`;
  let opening = `BT\n/F1 8 Tf\n40 800 Td\n12 TL\n${show(`굿즈 배송 명단 ${fileDateOf(nowMs)}`)}${show(HEADER.join(' | '))}`;
  const write = async (text: string): Promise<void> => {
    const all = opening + text;
    opening = '';
    await content.write(Buffer.from(all, 'latin1'));
  };
  return {
    add: (rows) => write(rows.map((cells) => show(cells.map(safeCell).join(' | '))).join('')),
    finish: async () => {
      await write('ET');
      return pdfOf(await content.close());
    },
  };
}

function pdfOf(content: readonly Buffer[]): readonly Uint8Array[] {
  const length = content.reduce((sum, c) => sum + c.length, 0);
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 6 0 R >>',
    '<< /Type /Font /Subtype /Type0 /BaseFont /HYSMyeongJo-Medium /Encoding /UniKS-UCS2-H /DescendantFonts [5 0 R] >>',
    '<< /Type /Font /Subtype /CIDFontType0 /BaseFont /HYSMyeongJo-Medium /CIDSystemInfo << /Registry (Adobe) /Ordering (Korea1) /Supplement 2 >> >>',
  ];
  let head = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (const [i, o] of objects.entries()) {
    offsets.push(head.length);
    head += `${i + 1} 0 obj\n${o}\nendobj\n`;
  }
  offsets.push(head.length);
  head += `${offsets.length} 0 obj\n<< /Length ${length} /Filter /FlateDecode >>\nstream\n`;
  const close = '\nendstream\nendobj\n';
  const xref = head.length + length + close.length;
  const count = offsets.length + 1;
  const tail = `${close}xref\n0 ${count}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return [Buffer.from(head, 'latin1'), ...content, Buffer.from(tail, 'latin1')];
}

const writerOf = (format: DeliveryExportFormat, nowMs: number): ExportFileWriter =>
  format === 'CSV' ? csvWriter(HEADER) : format === 'XLSX' ? xlsxWriter('굿즈 배송 명단', HEADER) : pdfWriter(nowMs);

const CONTENT_TYPE: Readonly<Record<DeliveryExportFormat, string>> = { CSV: CSV_CONTENT_TYPE, XLSX: XLSX_CONTENT_TYPE, PDF: 'application/pdf' };

export interface DeliveryExportWriter {
  add(rows: readonly DeliveryExportRow[]): Promise<void>;
  finish(): Promise<ExportFile>;
}

/** 형식 하나의 파일을 행 묶음마다 이어 쓴다. Content-Disposition은 받는 층이 붙인다 */
export function deliveryExportWriter(format: DeliveryExportFormat, nowMs: number): DeliveryExportWriter {
  const writer = writerOf(format, nowMs);
  return {
    add: (rows) => writer.add(rows.map(cellsOf)),
    finish: async () => ({ chunks: await writer.finish(), contentType: CONTENT_TYPE[format], filename: `굿즈배송명단_${fileDateOf(nowMs)}.${format.toLowerCase()}` }),
  };
}
