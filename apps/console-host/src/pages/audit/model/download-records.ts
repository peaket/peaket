// SCR-031 '명단 다운로드 기록'의 줄: 서버의 코드 이름을 사람이 읽는 글로 바꾼다.
import { roleLabel } from '@/entities/command';
import type { OpsDownloadRecordPageItemsItem } from '@peaket/api-client/model';

/** 무엇을 내려받았나(ops-svc admin_data_access.target_kind, 마이그레이션 0050·0105·0111) */
const TARGET_LABELS: Record<string, string> = {
  ATTENDEE_LIST: '예매자 명단',
  SHIPPING_LIST: '굿즈 배송 명단',
  FAN_PROFILE: '팬 정보',
  DATA_REQUEST: '통보 자료',
  FRAUD_CASE: '부정 거래 조사 자료',
  RETENTION_HOLD: '보전 표시 기록',
};
const FORMAT_LABELS: Record<string, string> = { CSV: 'CSV', XLSX: '엑셀', PDF: 'PDF' };
/** 명단은 대부분 파트너가 내려받는다. 관제 역할의 이름은 roleLabel이 안다 */
const PARTNER_ROLE_LABELS: Record<string, string> = { partner_admin: '파트너 관리자', partner_member: '파트너 실무자' };

export interface DownloadRow {
  recordId: string;
  occurredAt: string;
  accountId: string;
  roleLabel: string;
  targetLabel: string;
  eventId: string | null;
  countText: string;
  formatLabel: string;
  reason: string;
}

/** 배송 명단의 한 줄은 사람이 아니라 주문 항목이라 '건'으로 센다 */
function countTextOf({ targetCount, targetKind }: OpsDownloadRecordPageItemsItem): string {
  if (targetCount === null) return '—';
  return `${targetCount.toLocaleString('ko-KR')}${targetKind === 'SHIPPING_LIST' ? '건' : '명'}`;
}

const downloadRowOf = (r: OpsDownloadRecordPageItemsItem): DownloadRow => ({
  recordId: r.recordId,
  occurredAt: r.occurredAt,
  accountId: r.adminAccountId,
  roleLabel: PARTNER_ROLE_LABELS[r.actorRole] ?? roleLabel(r.actorRole),
  targetLabel: TARGET_LABELS[r.targetKind] ?? '그 밖의 자료',
  eventId: r.eventId,
  countText: countTextOf(r),
  formatLabel: r.format === null ? '—' : (FORMAT_LABELS[r.format] ?? r.format),
  reason: r.reason ?? '',
});

export const downloadRowsOf = (items: readonly OpsDownloadRecordPageItemsItem[]): DownloadRow[] => items.map(downloadRowOf);
