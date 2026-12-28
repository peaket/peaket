// 연구 내보내기 만들기의 입력 검사와 오류 글(LCH-330). 정본: docs/features/forensic-replay.md §6.1~§6.3, docs/design/d5 §7.17·§9.2.
// 서버가 같은 규칙을 다시 본다. 여기서는 보내기 전에 고칠 수 있는 것만 알려 준다.

/** 시간창 상한 30분(forensic-replay §6.3) */
export const WINDOW_MAX_MINUTES = 30;
/** 사유 글자 수 상한(openapi ResearchExportCreate.reason) */
export const REASON_MAX = 500;

export interface ExportForm {
  eventId: string;
  fromMinute: string;
  toMinute: string;
  reason: string;
}

export interface ExportBody {
  eventId: string;
  fromMs: number;
  toMs: number;
  reason: string;
}

/** 연구 화면을 열 수 없는 까닭(d5 §7.17 '권한 없음'). 열 수 있으면 null */
export function deniedReason(role: string, designations: readonly string[]): string | null {
  if (canExport(role, designations)) return null;
  // 두 지정을 함께 가지면 서버가 거절한다. 한 사람이 조사 기록과 가명 기록을 맞춰 볼 수 없게 하려는 것이다(ADR-0171 결정 7)
  if (designations.includes('PSEUDONYM_HANDLER') && designations.includes('FRAUD_INVESTIGATOR')) return '부정 거래 조사관 지정이 함께 있으면 연구 원천을 열 수 없습니다';
  return '연구 원천은 가명정보 취급자 지정이 있어야 엽니다';
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const minuteOf = (text: string): number => (/^\d{1,2}$/.test(text.trim()) ? Number(text.trim()) : Number.NaN);

/** 연구 내보내기를 만들 수 있는 사람인가. 조사관 지정이 함께 있으면 서버가 거절한다(forensic-replay §6.3) */
export function canExport(role: string, designations: readonly string[]): boolean {
  return role === 'commander' && designations.includes('PSEUDONYM_HANDLER') && !designations.includes('FRAUD_INVESTIGATOR');
}

/** 폼 값을 요청 본문으로 바꾼다. 고칠 것이 있으면 그 글을 돌려준다 */
export function exportBodyOf(form: ExportForm): { ok: true; body: ExportBody } | { ok: false; message: string } {
  const eventId = form.eventId.trim().toLowerCase();
  if (!UUID.test(eventId)) return { ok: false, message: '회차를 골라 주세요' };
  const from = minuteOf(form.fromMinute);
  const to = minuteOf(form.toMinute);
  if (!(from >= 0 && from < to && to <= WINDOW_MAX_MINUTES)) {
    return { ok: false, message: `시간창은 판매 시작 뒤 0분부터 ${WINDOW_MAX_MINUTES}분 사이에서, 끝이 시작보다 늦게 정해 주세요` };
  }
  const reason = form.reason.trim();
  if (reason === '') return { ok: false, message: '사유를 적어 주세요' };
  if (reason.length > REASON_MAX) return { ok: false, message: `사유는 ${REASON_MAX}자까지 적을 수 있습니다` };
  return { ok: true, body: { eventId, fromMs: from * 60_000, toMs: to * 60_000, reason } };
}

/** 서버가 거절한 까닭을 화면 글로 바꾼다. 422는 서버가 까닭을 나눠 주지 않아 가능한 까닭을 함께 적는다. 답을 듣지 못한 때의 글은 write-desk가 정한다 */
export function exportProblem(e: unknown): string {
  const { status, type } = (typeof e === 'object' && e !== null ? e : {}) as { status?: number; type?: string };
  if (status === 403 && type === 'pseudonymization-review-pending') {
    return '가명처리 적정성 검토 결과서가 승인되기 전이라 내보낼 수 없습니다. 개인정보 보호책임자에게 검토를 요청해 주세요';
  }
  if (status === 403) return '연구 원천은 가명정보 취급자 지정이 있어야 엽니다';
  if (status === 401) return '로그인이 필요합니다';
  if (status === 400) return '입력한 값을 다시 확인해 주세요';
  if (status === 422) return '없는 회차이거나, 시간창이 맞지 않거나, 가명 기록의 보존 기간(90일)이 지났습니다';
  if (status === 429) return '오늘 만들 수 있는 횟수를 모두 썼습니다';
  if (status === 503) return '잠시 뒤 다시 시도해 주세요';
  return '연구 내보내기를 만들지 못했습니다';
}
