// SCR-045 문의 닫기와 보전 표시의 화면 모델(openapi updateOpsCase inquiryGeneral, putOpsCaseInquiryHold, ADR-0551).
// 문의는 닫힌 뒤 계약·환불 5년, 분쟁 3년, 담당자가 일반 문의로 확인한 것만 1년 두고 지운다. 보전 표시가 있으면 지우지 않는다.

// 몇 해 뒤 날짜라 연도까지 보인다(이 화면의 kstText에는 연도가 없다)
const KST_DATE = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' });

export type InquiryHold = 'DISPUTE' | 'INVESTIGATION';
export interface InquiryRetention {
  readonly hold: InquiryHold | null;
  /** 지우는 날(KST 연월일). 닫힌 문의만 있다 */
  readonly purgeText: string | null;
}

const LINKED: ReadonlySet<string> = new Set(['INQUIRY', 'DISPUTE', 'MINOR_CONTRACT_CANCEL']);
export const isInquiryLinked = (kind: string): boolean => LINKED.has(kind);

export const HOLD_LABEL: Readonly<Record<InquiryHold, string>> = { DISPUTE: '소송이나 분쟁 조정이 끝나지 않음', INVESTIGATION: '수사기관이나 법원의 요청이 끝나지 않음' };
const isHold = (v: unknown): v is InquiryHold => v === 'DISPUTE' || v === 'INVESTIGATION';

/** getOpsCase·putOpsCaseInquiryHold 응답의 보전 칸. 서버가 읽지 못했으면 null이고 패널을 그리지 않는다 */
export function inquiryRetentionOf(raw: unknown): InquiryRetention | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const v = raw as Record<string, unknown>;
  if (v.hold !== null && !isHold(v.hold)) return null;
  const purgeMs = typeof v.purgeAt === 'string' ? Date.parse(v.purgeAt) : Number.NaN;
  return { hold: v.hold, purgeText: Number.isFinite(purgeMs) ? KST_DATE.format(purgeMs) : null };
}

/** 소명 건이면 보전 표시를 걸 소명(ADR-0586). 부정 예매 소명은 사건 기록이라 core의 소명 본문이 아니다 */
export const retentionTargetOf = (c: { kind: string; category: string; targetRef: string }): { kind: 'APPEAL'; id: string } | null =>
  c.kind === 'APPEAL' && c.category !== 'FRAUD_CASE' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(c.targetRef) ? { kind: 'APPEAL', id: c.targetRef } : null;

/** 표시를 바꿀 수 있는 사람과 화면(서버가 다시 본다, 휴대폰은 보기만) */
export const canSetHold = (role: string, phone: boolean): boolean => !phone && (role === 'cs_agent' || role === 'cs_lead');

export function holdProblem(e: unknown): string {
  const status = typeof e === 'object' && e !== null ? (e as { status?: unknown }).status : undefined;
  if (status === 403) return '보전 표시는 CS 담당자가 합니다';
  if (status === 404) return '이 문의를 찾을 수 없습니다. 이미 지웠을 수 있습니다';
  if (status === 412 || status === 428) return '다른 곳에서 이 건을 먼저 고쳤습니다. 다시 불러온 뒤 표시해 주세요';
  return '보전 표시를 바꾸지 못했습니다. 잠시 뒤 다시 시도해 주세요';
}
