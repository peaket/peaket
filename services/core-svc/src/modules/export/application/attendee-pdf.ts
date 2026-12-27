// 현장에서 종이로 대조하는 예매자 명단 PDF(FR-027, J-T26). CSV·XLSX는 domain/export.ts가 만든다.
import { pdfTable } from '@peaket/platform';
import type { AttendeeRecord } from '../../shop/index.js';
import { ATTENDEE_COLUMNS, attendeeCells, type ExportFile } from '../domain/export.js';

const KST_MINUTE = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: 'long', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** 칸 폭의 비율. ATTENDEE_COLUMNS와 같은 차례다 */
const PDF_WEIGHTS = [16, 18, 34, 26, 7];

/** 수식으로 읽히는 파일이 아니라 값을 그대로 적는다 */
export function pdfFile(rows: readonly AttendeeRecord[], eventLabel: string, event: { title: string; startsAt?: Date }, now: Date): ExportFile {
  const round = event.startsAt ? [`${KST_MINUTE.format(event.startsAt)} 공연`] : [];
  const body = pdfTable({
    title: `${event.title} 예매자 명단`,
    note: [...round, `예매 ${rows.length.toLocaleString('ko-KR')}건`, `${KST_MINUTE.format(now)} 기준`].join(' / '),
    columns: ATTENDEE_COLUMNS.map((label, i) => ({ label, weight: PDF_WEIGHTS[i]! })),
    rows: rows.map(attendeeCells),
  });
  return { body, contentType: 'application/pdf', filename: `${eventLabel}_예매자명단.pdf` };
}
