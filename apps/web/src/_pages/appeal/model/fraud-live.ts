// F-04-15 SCR-042 부정 예매 소명 화면 모델(동결 로컬, LCH-310).
// 정본: docs/features/forensic-replay.md §6.7.5 '팬 화면', docs/api/openapi.yaml FraudAppealView.
// 소명 글 검증은 예매 제한과 같은 규칙이라 content.ts가 맡고 여기서는 다시 내보낸다.
export { appealContentError } from './content.ts';

export type FraudParty = 'PAYER' | 'HOLDER';
export type FraudAppealState = 'OPEN' | 'SUBMITTED' | 'ACCEPTED' | 'REJECTED' | 'EXPIRED';
export type ObjectionState = 'NONE' | 'SUBMITTED' | 'ACCEPTED' | 'REJECTED';

export interface FraudLiveView {
  caseId: string;
  eventId: string;
  party: FraudParty;
  reasonCategories: readonly string[];
  dueAtMs: number;
  remainingHours: number;
  status: FraudAppealState;
  lockActive: boolean;
  lockExpiresAtMs: number | null;
  lockedTicketIds: readonly string[];
  heldTicketIds: readonly string[];
  excludedTicketIds: readonly string[];
  objectionDueAtMs: number | null;
  objectionStatus: ObjectionState;
  objectionNote: string | null;
  actionResult: { cancelledTicketIds: readonly string[]; restrictedUntilMs: number | null } | null;
  priorityPurchases: readonly { grantId: string; seatLabel: string; price: number; expiresAtMs: number; status: 'OFFERED' | 'USED' | 'EXPIRED' | 'WITHDRAWN' }[];
}

const HOUR = 3_600_000;
const num = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const str = (v: unknown, d = '') => (typeof v === 'string' ? v : d);
const arr = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
const obj = (v: unknown): Record<string, any> | null => (typeof v === 'object' && v !== null ? (v as Record<string, any>) : null);
const msOf = (v: unknown): number | null => {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string') {
    const n = Date.parse(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
};
/**
 * 소명 사건 응답(openapi FraudAppealView) → 화면 값. 모르는 칸은 안전한 기본값으로 버린다.
 * 받은 사람(HOLDER)에게는 결제자 전용 칸(사유 범주·잠금·이의·우선 구매)을 빈 값으로 가린다
 * (authz-matrix §4.1, 팬 화면 사본의 칸만 보인다).
 */
export function mapFraudLive(raw: Record<string, unknown>, nowMs: number): FraudLiveView {
  const party: FraudParty = raw.party === 'HOLDER' ? 'HOLDER' : 'PAYER';
  const action = obj(raw.actionResult);
  const due = msOf(raw.dueAt) ?? nowMs;
  const base: FraudLiveView = {
    caseId: str(raw.caseId),
    eventId: str(raw.eventId),
    party,
    reasonCategories: arr(raw.reasonCategories),
    dueAtMs: due,
    remainingHours: Math.max(0, Math.floor((due - nowMs) / HOUR)),
    status: (raw.status === 'SUBMITTED' || raw.status === 'ACCEPTED' || raw.status === 'REJECTED' || raw.status === 'EXPIRED' ? raw.status : 'OPEN') as FraudAppealState,
    lockActive: raw.lockActive === true,
    lockExpiresAtMs: msOf(raw.lockExpiresAt),
    lockedTicketIds: arr(raw.lockedTicketIds),
    heldTicketIds: arr(raw.heldTicketIds),
    excludedTicketIds: arr(raw.excludedTicketIds),
    objectionDueAtMs: msOf(raw.objectionDueAt),
    objectionStatus: raw.objectionStatus === 'SUBMITTED' || raw.objectionStatus === 'ACCEPTED' || raw.objectionStatus === 'REJECTED' ? raw.objectionStatus : 'NONE',
    objectionNote: typeof raw.objectionNote === 'string' ? raw.objectionNote : null,
    actionResult: action ? { cancelledTicketIds: arr(action.cancelledTicketIds), restrictedUntilMs: msOf(action.restrictedUntil) } : null,
    priorityPurchases: Array.isArray(raw.priorityPurchases) ? raw.priorityPurchases.map((p) => {
      const o = p as Record<string, any>;
      return { grantId: str(o.grantId), seatLabel: str(o.seatLabel), price: num(o.price), expiresAtMs: msOf(o.expiresAt) ?? 0, status: o.status === 'USED' || o.status === 'EXPIRED' || o.status === 'WITHDRAWN' ? o.status : 'OFFERED' };
    }) : [],
  };
  if (party !== 'HOLDER') return base;
  return {
    ...base,
    reasonCategories: [],
    lockedTicketIds: [],
    lockActive: false,
    lockExpiresAtMs: null,
    objectionDueAtMs: null,
    objectionStatus: 'NONE',
    objectionNote: null,
    actionResult: action ? { cancelledTicketIds: arr(action.cancelledTicketIds), restrictedUntilMs: null } : null,
    priorityPurchases: [],
  };
}

/**
 * 지금 소명을 낼 수 있는지. 받은 사람은 결정 전이고 기한 안이면 낼 수 있고,
 * 결제자는 기한 안이거나 이의 기한 안일 때만 낼 수 있다. 이미 냈거나 결정 났거나 기한이 지나면 이유를 돌려준다.
 */
export function submissionOf(v: FraudLiveView, nowMs: number): { allowed: boolean; reason?: 'submitted' | 'decided' | 'expired' | 'not-open' } {
  if (v.party === 'HOLDER') {
    // 받은 사람도 결제자와 같은 기한 안에만 낸다(forensic-replay §6.7.5 '받은 사람의 진술'). 표의 결과가 정해졌으면 더 받지 않는다
    if (v.actionResult !== null || v.excludedTicketIds.length > 0) return { allowed: false, reason: 'decided' };
    if (v.status === 'EXPIRED' || (v.status === 'OPEN' && nowMs > v.dueAtMs)) return { allowed: false, reason: 'expired' };
    if (v.status === 'OPEN') return { allowed: true };
    return { allowed: false, reason: v.status === 'SUBMITTED' ? 'submitted' : 'decided' };
  }
  // 조치를 알린 뒤에는 소명 상태가 아니라 이의 창으로 본다(불인정·기한 경과 뒤의 조치에도 이의를 낼 수 있다, POL-046 ⑦)
  if (v.actionResult !== null && v.objectionDueAtMs !== null) {
    if (v.objectionStatus !== 'NONE') return { allowed: false, reason: v.objectionStatus === 'SUBMITTED' ? 'submitted' : 'decided' };
    return nowMs <= v.objectionDueAtMs ? { allowed: true } : { allowed: false, reason: 'expired' };
  }
  if (v.status === 'SUBMITTED') return { allowed: false, reason: 'submitted' };
  if (v.status === 'ACCEPTED' || v.status === 'REJECTED') return { allowed: false, reason: 'decided' };
  if (v.status === 'EXPIRED') return { allowed: false, reason: 'expired' };
  if (nowMs <= v.dueAtMs) return { allowed: true };
  if (v.objectionDueAtMs !== null && nowMs <= v.objectionDueAtMs) return { allowed: true };
  return { allowed: false, reason: 'expired' };
}

export function createFraudAppealBody(v: FraudLiveView, text: string): { kind: 'FRAUD_CASE'; targetId: string; body: string } {
  return { kind: 'FRAUD_CASE', targetId: v.caseId, body: text.trim() };
}

/** 소명 요청 실패를 화면 갈래로 나눈다: 401 로그인 · 409 기한/상태 · 422 내용 · 503 일시 장애 · 그 밖 일반 오류 */
export function fraudAppealProblem(e: unknown): { kind: 'auth' | 'deadline' | 'invalid' | 'config' | 'error'; message: string } {
  const o = obj(e) ?? {};
  const status = typeof o.status === 'number' ? o.status : 0;
  if (status === 401) return { kind: 'auth', message: '로그인한 뒤 다시 시도해 주세요' };
  if (status === 409) return { kind: 'deadline', message: '소명 기한이 지났거나 지금 상태에서는 낼 수 없습니다' };
  if (status === 422) return { kind: 'invalid', message: '소명 내용을 확인해 주세요' };
  if (status === 503) return { kind: 'config', message: '잠시 뒤 다시 시도해 주세요' };
  return { kind: 'error', message: '소명을 내지 못했습니다' };
}

const won = new Intl.NumberFormat('ko-KR');
// 한국 시각 24시간으로 적는다. '오전·오후'는 문구집이 옮기지 못해 다른 언어 화면에 한국어로 남는다
const when = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const day = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: 'long', day: 'numeric' });
/** 날짜만(한국 시각) */
export const fraudDateText = (ms: number): string => day.format(new Date(ms));

/** 우선 구매 권리 가운데 지금 살 수 있는 것(OFFERED이고 기한 전)만 화면 줄로 만든다. 원래 가격·수수료 없음은 openapi FraudAppealView의 뜻이다 */
export function priorityPurchaseRows(v: FraudLiveView, nowMs: number): readonly { seatLabel: string; priceText: string; deadlineText: string; statusText: string }[] {
  return v.priorityPurchases
    .filter((p) => p.status === 'OFFERED' && p.expiresAtMs >= nowMs)
    .map((p) => ({ seatLabel: p.seatLabel, priceText: `₩${won.format(p.price)}(원래 가격, 수수료 없음)`, deadlineText: when.format(new Date(p.expiresAtMs)), statusText: '구매 가능' }));
}

const REASON_LABEL: Readonly<Record<string, string>> = {
  MACRO_BOT: '자동화 프로그램(매크로·봇)',
  QUEUE_BYPASS: '대기열 우회 링크',
  CAPTCHA_BYPASS: '보안문자 우회',
  ACCOUNT_LENDING: '명의 대여·사들인 계정',
  LIMIT_EVASION: '1인 매수 제한 회피',
};
/** 알린 사유 범주의 이름표. 모르는 값은 코드 그대로 보이지 않는다 */
export function reasonLabels(v: FraudLiveView): string[] {
  return [...new Set(v.reasonCategories.map((c) => REASON_LABEL[c] ?? '그 밖의 내용'))];
}

/** 소명을 낼 수 없는 까닭 */
export function submissionClosedText(reason: 'submitted' | 'decided' | 'expired' | 'not-open' | undefined): string {
  if (reason === 'submitted') return '보내 주신 내용을 담당자가 검토하고 있습니다.';
  if (reason === 'decided') return '검토가 끝나 더 받지 않습니다. 궁금한 점은 고객 문의로 물어보실 수 있습니다.';
  if (reason === 'expired') return '기한이 지났습니다. 궁금한 점은 고객 문의로 물어보실 수 있습니다.';
  return '지금은 사정을 받지 않습니다. 궁금한 점은 고객 문의로 물어보실 수 있습니다.';
}

export function canSeeReasonCategories(v: FraudLiveView): boolean {
  return v.party === 'PAYER' && v.reasonCategories.length > 0;
}

export function holderTicketText(v: FraudLiveView): string {
  return `가진 표 ${v.heldTicketIds.length}매`;
}

export function fraudDeadlineText(v: FraudLiveView): string {
  return `소명 기한 ${when.format(new Date(v.dueAtMs))}`;
}

/** 소명 상태를 화면 문구로. 서버 열거값을 그대로 보이지 않는다 */
export function fraudStatusText(v: FraudLiveView): string {
  switch (v.status) {
    case 'OPEN':
      return '소명 받는 중';
    case 'SUBMITTED':
      return '소명 접수됨';
    case 'ACCEPTED':
      return '소명 인정';
    case 'REJECTED':
      return '소명 불인정';
    case 'EXPIRED':
      return '소명 기한 지남';
  }
}

/** 이의 창의 기한·상태 문구. 이의가 없으면 null(결제자 화면에만 쓴다) */
export function objectionText(v: FraudLiveView, nowMs: number): string | null {
  if (v.party === 'HOLDER' || v.objectionDueAtMs === null) return null;
  if (v.objectionStatus === 'SUBMITTED') return '이의 검토 중';
  if (v.objectionStatus === 'ACCEPTED') return '이의 인정';
  if (v.objectionStatus === 'REJECTED') return '이의 기각';
  return nowMs <= v.objectionDueAtMs ? `이의 기한 ${when.format(new Date(v.objectionDueAtMs))}` : '이의 기한이 지났습니다';
}
