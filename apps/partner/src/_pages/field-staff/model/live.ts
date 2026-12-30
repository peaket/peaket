// GAT-360 파트너 SCR-037 실제 명단·초대 값 해석. identity-svc 계약(StaffAssignment)만 읽고
// 이메일·계정 ID는 화면 값에 남기지 않는다(openapi StaffAssignment 설명, docs/security/data-classification.md).
import { kstFull } from '../../../shared/lib/kst.ts';

export type StaffRole = 'gate_staff' | 'gate_lead' | 'box_office';

export const STAFF_ROLE_LABEL: Record<StaffRole, string> = { gate_staff: '현장 스태프', gate_lead: '현장 책임자', box_office: '매표 담당' };

/** 목업 ID(evt-…)와 ?state= 미리보기는 preview, 소문자 UUID 공연은 live다(event-overview와 같은 규칙) */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export type FieldStaffMode = 'live' | 'preview';

export function fieldStaffModeOf(id: string, sp: { state?: string } | undefined): FieldStaffMode {
  return UUID.test(id) && sp?.state === undefined ? 'live' : 'preview';
}

export interface StaffRow {
  id: string;
  nickname: string | null;
  role: string;
  status: string;
  validity: string;
  /** 그 회차에서 QR로 판정한 건수와 예외로 통과시킨 건수. 수락 전이거나 서버가 세지 못하면 null */
  counts: { scans: number; overrides: number } | null;
  /** 매표 담당이 그 회차에서 판 기록. 다른 역할이거나 서버가 세지 못하면 null */
  sales: { text: string; needsReview: boolean } | null;
  canResend: boolean;
  canRevoke: boolean;
}

const STATUS: Record<string, string> = { INVITED: '초대 중', ASSIGNED: '수락', REVOKED: '해제', ENDED: '종료', EXPIRED: '만료' };

const kst = (iso: unknown): string | null => (typeof iso === 'string' && Number.isFinite(Date.parse(iso)) ? kstFull(iso) : null);

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * StaffAssignment 목록 → 화면 줄. 이메일·계정 ID는 남기지 않고 닉네임·역할·상태·유효기간·건수만 쓴다.
 * 초대 중이면 다시 보내기·해제, 수락이면 해제할 수 있다.
 */
export function staffRowsOf(raw: unknown): StaffRow[] {
  if (!isRecord(raw) || !Array.isArray(raw.items)) return [];
  const rows: StaffRow[] = [];
  for (const item of raw.items) {
    if (!isRecord(item) || typeof item.assignmentId !== 'string') continue;
    const status = typeof item.status === 'string' ? item.status : '';
    const from = kst(item.validFrom);
    const until = kst(item.validUntil);
    rows.push({
      id: item.assignmentId,
      nickname: typeof item.nickname === 'string' && item.nickname.trim() !== '' ? item.nickname : null,
      role: STAFF_ROLE_LABEL[item.role as StaffRole] ?? '현장 스태프',
      status: STATUS[status] ?? status,
      validity: from && until ? `${from.replace(' KST', '')} ~ ${until}` : '',
      sales: walkupSalesOf(item.walkupSales),
      counts: typeof item.scanCount === 'number' && typeof item.overrideCount === 'number' ? { scans: item.scanCount, overrides: item.overrideCount } : null,
      canResend: status === 'INVITED',
      canRevoke: status === 'INVITED' || status === 'ASSIGNED',
    });
  }
  return rows;
}

/** 매표 담당의 판매 기록. 그 밖의 역할과 옛 응답에는 없다 */
function walkupSalesOf(raw: unknown): StaffRow['sales'] {
  if (!isRecord(raw)) return null;
  const { saleCount, canceledCount, reissueCount, needsReview } = raw;
  if (typeof saleCount !== 'number' || typeof canceledCount !== 'number' || typeof reissueCount !== 'number') return null;
  return { text: `판매 ${saleCount.toLocaleString('ko-KR')}건 · 취소 ${canceledCount.toLocaleString('ko-KR')}건 · 다시 뽑기 ${reissueCount.toLocaleString('ko-KR')}번`, needsReview: needsReview === true };
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** 초대 입력(줄 단위 이메일) → 요청 본문과 행 오류. 같은 이메일은 대소문자 무시하고 한 번만 */
export function invitationInputOf(text: string, role: StaffRole = 'gate_staff'): {
  invitations: { email: string; role: StaffRole }[];
  errors: { line: number; input: string; reason: string }[];
} {
  const rows = text.split(/\r?\n/).map((v) => v.trim());
  if (rows.every((r) => r === '')) return { invitations: [], errors: [{ line: 0, input: '', reason: '초대할 이메일을 한 개 이상 적어 주세요' }] };
  const seen = new Set<string>();
  const invitations: { email: string; role: StaffRole }[] = [];
  const errors: { line: number; input: string; reason: string }[] = [];
  rows.forEach((input, i) => {
    if (input === '') return;
    const line = i + 1;
    if (!EMAIL.test(input)) return errors.push({ line, input, reason: '이메일 형식이 아닙니다' });
    const key = input.toLowerCase();
    if (seen.has(key)) return errors.push({ line, input, reason: '같은 이메일이 이미 있습니다' });
    seen.add(key);
    invitations.push({ email: input, role });
  });
  if (invitations.length > 200) return { invitations: [], errors: [{ line: 0, input: '', reason: '한 번에 200명까지 초대할 수 있습니다' }] };
  return { invitations, errors };
}
