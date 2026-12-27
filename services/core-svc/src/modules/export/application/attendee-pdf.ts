// 현장에서 종이로 대조하는 예매자 명단 PDF(FR-027, J-T26). CSV·XLSX는 domain/export.ts가 만든다.
import { pdfTableWriter } from '@peaket/platform';
import { ATTENDEE_COLUMNS, attendeeCells, type AttendeeFileWriter } from '../domain/export.js';

const KST_MINUTE = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: 'long', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** 칸 폭의 비율. ATTENDEE_COLUMNS와 같은 차례다 */
const PDF_WEIGHTS = [16, 18, 34, 26, 7];

/** 종이로 보는 표라 수식으로 읽히지 않는다. 값을 그대로 적는다 */
export function attendeePdfWriter(eventLabel: string, event: { title: string; startsAt?: Date }, now: Date): AttendeeFileWriter {
  const table = pdfTableWriter({ title: `${event.title} 예매자 명단`, columns: ATTENDEE_COLUMNS.map((label, i) => ({ label, weight: PDF_WEIGHTS[i]! })) });
  const round = event.startsAt ? [`${KST_MINUTE.format(event.startsAt)} 공연`] : [];
  let count = 0;
  return {
    add: (rows) => {
      count += rows.length;
      return table.add(rows.map(attendeeCells));
    },
    finish: async () => ({
      chunks: await table.finish([...round, `예매 ${count.toLocaleString('ko-KR')}건`, `${KST_MINUTE.format(now)} 기준`].join(' / ')),
      contentType: 'application/pdf',
      filename: `${eventLabel}_예매자명단.pdf`,
    }),
  };
}
