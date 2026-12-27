// 파트너 배송 명단 내려받기 파일(CSV·XLSX·PDF, SCR-023, POL-016·023, FR-064).
// 칸은 받는 분 이름·연락처·배송 주소·주문번호·상품과 송장 묶음 등록에 쓰는 항목 번호다(openapi createPartnerMerchDeliveryExport).
// CSV·XLSX 쓰기와 수식 막기는 예매자 명단과 같은 export-file.ts를 쓴다.
import { pdfTableWriter } from '@peaket/platform';
import { CSV_CONTENT_TYPE, csvWriter, type ExportFile, type ExportFileWriter, XLSX_CONTENT_TYPE, xlsxWriter } from '../domain/export-file.js';
import { fileDateOf } from '../domain/merch-partner.js';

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

/** 칸 폭의 비율. HEADER와 같은 차례다 */
const PDF_WEIGHTS = [16, 18, 12, 16, 28, 24];

/** 종이로 보는 표라 수식으로 읽히지 않는다. 값을 그대로 적는다 */
function pdfWriter(nowMs: number): ExportFileWriter {
  const table = pdfTableWriter({ title: `굿즈 배송 명단 ${fileDateOf(nowMs)}`, columns: HEADER.map((label, i) => ({ label, weight: PDF_WEIGHTS[i]! })) });
  let count = 0;
  return {
    add: (rows) => {
      count += rows.length;
      return table.add(rows);
    },
    finish: () => table.finish(`${count.toLocaleString('ko-KR')}건`),
  };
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
