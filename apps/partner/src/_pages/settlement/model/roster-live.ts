// SCR-027 [예매자 명단]·[다운로드 이력]이 계약 값을 화면 말로 바꾸고, 내려받기 전에 사유·형식을 본다.
// 내려받기는 파트너 관리자만, 비밀번호·TOTP·패스키 재인증(act BOOKER_EXPORT) 뒤에만 된다(I-T53, J-T26).
import type { AttendeeExport, AttendeePage, AttendeeRow } from '../../../shared/api/partner-live.ts';
import { kstStamp } from '../../../shared/lib/kst.ts';

export { reauthErrorView, type ReauthErrorView } from '../../../shared/api/reauth-error.ts';

export function attendeeName(row: AttendeeRow): string {
  return row.buyerNameMasked || '—';
}

export function attendeePhone(row: AttendeeRow): string {
  return row.buyerPhoneMasked || '—';
}

export function attendeeSeat(row: AttendeeRow): string {
  return row.seats.map((s) => s.seatLabel).filter(Boolean).join(', ') || '—';
}

export function exportFormatLabel(format: 'CSV' | 'XLSX' | 'PDF'): string {
  return format;
}

export function exportResult(e: AttendeeExport): { label: string; badge: string } {
  return e.result === 'COMPLETED'
    ? { label: '완료', badge: 'badge badge-success' }
    : { label: '실패', badge: 'badge badge-danger' };
}

export function exportCount(e: AttendeeExport): string {
  return e.result === 'COMPLETED' ? `${e.count.toLocaleString('ko-KR')}건` : '—';
}

export function exportWhen(e: AttendeeExport): string {
  const d = new Date(e.exportedAt);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);
}

/** 사유는 1~500자다(openapi createPartnerEventAttendeeExport). */
export function checkAttendeeExportReason(reason: string): string | null {
  const text = reason.trim();
  if (text.length === 0) return '다운로드 사유가 비어 있어 내려받지 않았습니다. 내려받는 이유를 적어 주세요.';
  if (text.length > 500) return '다운로드 사유는 500자까지입니다.';
  return null;
}

/** 파일 이름은 서버 Content-Disposition을 우선하고, 없으면 화면이 만든다. */
export function downloadName(eventName: string, format: 'CSV' | 'XLSX' | 'PDF'): string {
  const safe = eventName.replace(/[\\/:*?"<>|]/g, '_').slice(0, 60) || '공연';
  return `${safe}_예매자명단.${format.toLowerCase()}`;
}

const ORDER_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** 명단의 예매번호 꼴인가. 일부만 적으면 서버가 찾지 못한다 */
export const isOrderId = (text: string): boolean => ORDER_ID.test(text);

/** 명단 위의 합계와 그 합계를 센 때 */
export function rosterCountText(page: Pick<AttendeePage, 'bookingCount' | 'ticketCount' | 'asOf'>): string {
  const counts = `예매 ${page.bookingCount.toLocaleString('ko-KR')}건 · ${page.ticketCount.toLocaleString('ko-KR')}매`;
  return Number.isNaN(Date.parse(page.asOf)) ? counts : `${counts} · ${kstStamp(page.asOf)} 기준`;
}
