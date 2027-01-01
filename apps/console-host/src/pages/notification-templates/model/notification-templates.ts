// SCR-073 알림 템플릿 관리의 역할·문구·상태 표시 규칙(ADR-0391, notify §4.12, d5 §7.20).
// 문안은 화면에서 고치지 않는다. 화면은 코드에 있는 판을 등록하고 심사·활성 상태를 관리한다.
import type { OpsNotificationTemplate, OpsNotificationTemplateDetail } from '@peaket/api-client/model';
import { kstDateTime } from '@/shared/lib/kst';

export type NotificationRole = 'viewer' | 'operator' | 'commander' | 'cs_agent' | 'cs_lead';
export type NotificationLayout = 'desktop' | 'tablet' | 'phone';
export type NotificationStatus = OpsNotificationTemplate['status'];
export type NotificationLocale = OpsNotificationTemplate['locale'];
export type NotificationAction = 'create' | 'review' | 'submit' | 'refresh' | 'activate' | 'retire';

/** 코드에 문안이 있는 알림 종류의 이름. 새 종류는 코드 이름 그대로 보인다(그 종류를 등록·검토하는 사람이 알아봐야 한다) */
export const KIND_LABEL: Readonly<Record<string, string>> = { BOOKING_CONFIRMED: '예매 확정', EVENT_CANCELLATION_CONFIRMED: '회차 취소', TICKET_EXCHANGED_TO_PAPER: '종이 표로 바꿈' };
/** 그 알림이 언제 누구에게 가는지 */
const KIND_WHEN: Readonly<Record<string, string>> = { BOOKING_CONFIRMED: '결제가 끝나 예매가 확정되면 예매한 팬에게', EVENT_CANCELLATION_CONFIRMED: '회차 취소가 확정되면 그 회차를 예매한 팬에게', TICKET_EXCHANGED_TO_PAPER: '공연장에서 모바일 표를 종이로 바꾸면 예매한 팬에게' };
export const kindWhen = (kind: string): string => KIND_WHEN[kind] ?? '보내는 때를 확인해 주세요';
export const kindLabel = (kind: string): string => KIND_LABEL[kind] ?? kind;

export const STATUSES: readonly NotificationStatus[] = ['DRAFT', 'IN_REVIEW', 'READY', 'SUBMITTED', 'APPROVED', 'REJECTED', 'ACTIVE', 'RETIRED', 'SUSPENDED'];
export const LOCALES: readonly NotificationLocale[] = ['ko', 'en', 'ja', 'zh'];
export const LOCALE_LABEL: Record<NotificationLocale, string> = { ko: '한국어', en: '영어', ja: '일본어', zh: '중국어' };
export const STATUS_LABEL: Record<NotificationStatus, string> = {
  DRAFT: '초안',
  IN_REVIEW: '내부 검토 중',
  READY: '제출 준비',
  SUBMITTED: '카카오 심사 중',
  APPROVED: '카카오 승인',
  REJECTED: '카카오 반려',
  ACTIVE: '사용 중',
  RETIRED: '지난 버전',
  SUSPENDED: '카카오 정지',
};
export const STATUS_TONE: Record<NotificationStatus, string> = {
  DRAFT: 'badge-outline',
  IN_REVIEW: 'badge-warning',
  READY: 'badge-info',
  SUBMITTED: 'badge-warning',
  APPROVED: 'badge-success',
  REJECTED: 'badge-danger',
  ACTIVE: 'badge-success',
  RETIRED: 'badge-outline',
  SUSPENDED: 'badge-danger',
};
export const PROVIDER_STATUS_LABEL: Record<string, string> = {
  PENDING: '등록됨·검수 대기',
  INSPECTING: '검수 중',
  APPROVED: '승인',
  REJECTED: '반려',
  SUSPENDED: '정지',
  DELETED: '삭제',
  UNKNOWN: '결과 모름',
};
/** 모르는 제공자 상태는 코드를 보이지 않는다 */
export const providerStatusLabel = (status: string | null | undefined): string => (status ? (PROVIDER_STATUS_LABEL[status] ?? '확인 필요') : '제출 전');
/** 카카오 알림톡의 메시지 유형과 강조 유형(notify §4.12) */
export const MESSAGE_TYPE_LABEL: Readonly<Record<string, string>> = { BA: '기본형', EX: '부가 정보형', AD: '광고 추가형', MI: '복합형' };
export const EMPHASIZE_LABEL: Readonly<Record<string, string>> = { NONE: '강조 없음', TEXT: '글자 강조', IMAGE: '이미지 강조', ITEM_LIST: '항목 목록 강조' };
export const REJECT_REASON_LABEL: Record<string, string> = {
  CONTENT_PROHIBITED: '금지 문구·과장·광고성',
  AD_UNDECLARED: '광고성인데 정보성으로 냄',
  VARIABLE_INVALID: '변수 규격 오류',
  LINK_INVALID: '링크·버튼 주소 오류',
  LENGTH: '길이 초과',
  DUPLICATE: '같은 이름·본문이 이미 있음',
  PROVIDER_TEMPORARY: '카카오 일시 오류',
  OTHER: '그 밖',
};
export const EVENT_LABEL: Record<string, string> = {
  REGISTERED: '등록',
  REVIEW_REQUESTED: '검토 요청',
  REVIEW_APPROVED: '내부 승인',
  REVIEW_REJECTED: '내부 반려',
  SUBMITTED: '카카오 심사 요청',
  PROVIDER_APPROVED: '카카오 승인',
  PROVIDER_REJECTED: '카카오 반려',
  ACTIVATED: '사용 시작',
  RETIRED: '폐기',
  SUSPENDED: '정지',
};
export const CHECK_IDS = ['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8', 'C9', 'C10'] as const;
export const CHECK_LABEL: Record<string, string> = {
  C1: '정보성·광고성',
  C2: '변수',
  C3: '문자 대체',
  C4: '링크·버튼',
  C5: '법정·거래 고지',
  C6: '길이·표기',
  C7: '언어',
  C8: '발신자·분류',
  C9: '시험 발송',
  C10: '개인정보',
};
/** 검토하는 사람이 무엇을 봐야 하는지 */
export const CHECK_QUESTION: Record<string, string> = {
  C1: '정보만 담았나요? 광고가 섞이면 정보성으로 보낼 수 없습니다',
  C2: '이름·공연명처럼 바뀌는 자리가 모두 맞게 채워지나요?',
  C3: '알림톡을 못 받는 팬에게 갈 문자도 뜻이 통하나요?',
  C4: '링크와 단추가 맞는 화면으로 가나요?',
  C5: '환불·취소처럼 법으로 알려야 하는 내용이 빠지지 않았나요?',
  C6: '길이 제한을 넘지 않고 띄어쓰기와 숫자 표기가 맞나요?',
  C7: '그 언어를 쓰는 사람이 읽기에 자연스러운가요?',
  C8: '보내는 이름과 카카오 분류가 맞나요?',
  C9: '시험 발송한 결과를 직접 받아 봤나요?',
  C10: '꼭 필요한 개인정보만 들어 있나요?',
};
export const CHECKLIST_VERSION = 'v1';
export const KIND_MAX = 64;
export const NOTE_MAX = 1_000;
export const REASON_MAX = 200;

/** 역할·기기별로 할 수 있는 일. 서버가 다시 막으므로 이 판정은 편의다(ASVS 8.1.1) */
export function notificationAvailability({ role, layout, action }: { role: NotificationRole; layout: NotificationLayout; action: NotificationAction }): { allowed: boolean; reason?: string } {
  if (layout === 'phone') return { allowed: false, reason: '휴대폰에서는 보기만 합니다. 데스크톱에서 바꿀 수 있습니다' };
  if (role === 'viewer' || role === 'cs_agent') return { allowed: false, reason: '읽기만 할 수 있는 역할입니다' };
  if (action === 'review') return role === 'cs_lead' ? { allowed: true } : { allowed: false, reason: '내부 검토는 CS 책임자가 합니다' };
  if (action === 'activate' || action === 'retire') return role === 'commander' ? { allowed: true } : { allowed: false, reason: '사용 시작과 폐기는 총괄 책임자가 합니다' };
  return role === 'operator' || role === 'commander' ? { allowed: true } : { allowed: false, reason: '등록·제출은 운영자·총괄 책임자가 합니다' };
}

/** 서버 오류를 우리 글로 바꾼다. 서버 title·detail 원문은 보이지 않는다(frontend §4.1) */
export function notificationProblem({ status, type }: { status: number; type?: string }): string {
  if (type === 'notification-template-version-exists') return '이미 있는 버전입니다. 같은 (종류, 언어, 버전)은 한 번만 등록할 수 있습니다';
  if (type === 'notification-template-review-required') return '검토 항목 10가지를 모두 확인해야 승인할 수 있습니다';
  if (type === 'notification-template-hash-mismatch') return '검토한 문안과 지금 코드가 다릅니다. 새 버전을 코드에 넣고 다시 검토해 주세요';
  if (type === 'notification-template-activation-forbidden') return '제출한 사람과 같은 사람은 사용을 시작할 수 없습니다. 다른 총괄 책임자에게 요청하세요';
  if (type === 'notification-template-invalid-state') return '지금 상태에서는 할 수 없습니다. 새로 읽은 뒤 다시 시도해 주세요';
  if (type === 'notify-sender-unavailable') return '카카오 심사 서버에 닿지 못했습니다. 제출 결과는 모를 수 있습니다. 같은 템플릿 코드로 상태를 다시 확인해 주세요';
  if (type === 'idempotency-key-reused') return '같은 요청 키를 다른 내용에 썼습니다. 다시 시도해 주세요';
  if (type === 'idempotency-key-invalid') return '요청 키가 없거나 형식이 맞지 않습니다. 다시 시도해 주세요';
  if (type === 'approval-self-not-allowed') return '등록자와 같은 사람은 검토할 수 없습니다';
  if (status === 401) return '로그인이 필요합니다. 로그인한 뒤 같은 주소로 돌아와 주세요';
  if (status === 403) return '이 작업을 할 권한이 없습니다';
  if (status === 404) return '템플릿을 찾을 수 없습니다. 목록을 새로 읽어 주세요';
  if (status === 409) return '다른 운영자가 먼저 바꿨거나 지금 상태에서 할 수 없는 요청입니다. 새로 읽은 뒤 다시 시도해 주세요';
  if (status === 412) return '다른 운영자가 먼저 바꿨습니다. 새로 읽은 뒤 다시 시도해 주세요';
  if (status === 422) return '값을 확인해 주세요. 코드에 없는 버전이거나 사유가 빠졌습니다';
  if (status === 428) return '먼저 지금 상태를 읽어야 할 수 있습니다. 새로고침해 주세요';
  if (status === 503) return '카카오 심사 서버에 닿지 못했습니다. 잠시 뒤 상태를 다시 확인해 주세요';
  return '요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요';
}

/** 초안 검사. 처음 걸린 까닭 하나를 돌려준다 */
export function createIssue(draft: { kind: string; locale: string; version: string }): string | null {
  const kind = draft.kind.trim();
  if (kind === '' || kind.length > KIND_MAX) return `알림 종류는 1~${KIND_MAX}자입니다(예 BOOKING_CONFIRMED)`;
  if (!/^[A-Za-z0-9_-]+$/.test(kind)) return '알림 종류는 영문·숫자·밑줄·하이픈만 쓸 수 있습니다';
  if (!LOCALES.includes(draft.locale as NotificationLocale)) return '언어를 골라 주세요';
  const version = Number(draft.version);
  if (!Number.isInteger(version) || version < 1) return '버전은 1 이상의 정수입니다';
  return null;
}

/** 내부 검토 검사: 승인은 C1~C10을 모두 확인해야 하고, 반려는 사유를 1~1,000자로 적어야 한다 */
export function reviewIssue({ decision, checks, note }: { decision: 'APPROVED' | 'REJECTED'; checks: readonly string[]; note: string }): string | null {
  if (decision === 'REJECTED' && note.trim() === '') return '반려 사유를 1~1,000자로 적어 주세요';
  if (decision === 'REJECTED' && note.trim().length > NOTE_MAX) return `반려 사유는 ${NOTE_MAX}자까지입니다`;
  if (decision === 'APPROVED') {
    const missing = CHECK_IDS.filter((id) => !checks.includes(id));
    if (missing.length > 0) return `승인하려면 검토 항목 10가지를 모두 확인해야 합니다. 빠짐: ${missing.join(', ')}`;
  }
  return null;
}

/** 폐기 검사: 사유를 1~200자로 적어야 한다 */
export function retireIssue({ reason }: { reason: string }): string | null {
  if (reason.trim() === '') return '폐기 사유를 1~200자로 적어 주세요';
  if (reason.trim().length > REASON_MAX) return `폐기 사유는 ${REASON_MAX}자까지입니다`;
  return null;
}

/** 지금 할 일(목록·상세의 '다음 할 일') */
export function nextAction(status: NotificationStatus): string {
  switch (status) {
    case 'DRAFT':
      return 'CS 책임자 내부 검토 대기';
    case 'IN_REVIEW':
      return 'CS 책임자 내부 검토 중';
    case 'READY':
      return '운영자가 카카오 심사 요청';
    case 'SUBMITTED':
      return '카카오 심사 결과 확인';
    case 'APPROVED':
      return '총괄 책임자가 사용 시작';
    case 'REJECTED':
      return '새 버전으로 다시 검토';
    case 'ACTIVE':
      return '운영 중';
    case 'RETIRED':
      return '지난 버전';
    case 'SUSPENDED':
      return '문자 대체로 발송 중';
  }
}

/** 어느 시각부터 지난 날 수. 값이 없거나 잘못되면 0일로 둔다 */
export function daysSince(iso: string, nowMs = Date.now()): number {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return 0;
  return Math.max(0, Math.floor((nowMs - ms) / (24 * 60 * 60 * 1000)));
}

/** 검토에 걸린(또는 걸리고 있는) 시간. 검토가 끝난 판에서 날수가 계속 늘지 않는다 */
export function reviewPeriodText(row: Pick<OpsNotificationTemplate, 'status' | 'createdAt' | 'reviewedAt' | 'submittedAt'>, nowMs = Date.now()): string {
  if (row.status === 'SUBMITTED' && row.submittedAt) return `카카오 심사 ${daysSince(row.submittedAt, nowMs)}일째`;
  if (row.reviewedAt) return `내부 검토 ${daysSince(row.createdAt, Date.parse(row.reviewedAt))}일 걸림`;
  if (row.status === 'DRAFT' || row.status === 'IN_REVIEW') return `등록 뒤 ${daysSince(row.createdAt, nowMs)}일째`;
  return '—';
}

export const stampKst = kstDateTime;

/** 해시 앞 8글자만 보인다(전체 값은 title 속성·상세에서 확인). 12글자 이하면 그대로 둔다 */
export function shortHash(hash: string): string {
  return hash.length > 12 ? `${hash.slice(0, 8)}…` : hash;
}

export function templateTitle(row: Pick<OpsNotificationTemplate, 'kind' | 'locale' | 'version'>): string {
  return `${kindLabel(row.kind)} · ${LOCALE_LABEL[row.locale]} · v${row.version}`;
}

/** 판은 있는데 활성 판이 없는 종류·언어. 이 종류는 알림톡을 보내지 못해 문자로 대신 간다. rows는 상태로 거르지 않은 목록이어야 한다 */
export function groupsWithoutActive(rows: readonly OpsNotificationTemplate[]): string[] {
  const active = new Set(rows.filter((r) => r.active).map((r) => `${r.kind}|${r.locale}`));
  const missing = rows.filter((r) => !active.has(`${r.kind}|${r.locale}`)).map((r) => `${kindLabel(r.kind)} · ${LOCALE_LABEL[r.locale]}`);
  return [...new Set(missing)];
}

/** 상세 사건에서 제출자(2인 규칙 안내에 쓴다). 없으면 null */
export function submitterOf(detail: OpsNotificationTemplateDetail): string | null {
  return detail.events.find((e) => e.event === 'SUBMITTED')?.actorId ?? null;
}

/** 본문을 변수(`#{...}`)와 글자로 나눈다. 변수는 글자로도 읽히게 `#{}`를 그대로 남긴다 */
export function splitVariables(body: string): { text: string; variable: boolean }[] {
  const out: { text: string; variable: boolean }[] = [];
  const re = /#\{[^}]+\}/g;
  let last = 0;
  for (const m of body.matchAll(re)) {
    const at = m.index ?? 0;
    if (at > last) out.push({ text: body.slice(last, at), variable: false });
    out.push({ text: m[0], variable: true });
    last = at + m[0].length;
  }
  if (last < body.length) out.push({ text: body.slice(last), variable: false });
  return out;
}
