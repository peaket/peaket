// SCR-045 CS 처리함의 '알림 미도달 건' 값(openapi listOpsNotificationDeliveries·createOpsNotificationResend, notify §4.10.1, ADR-0389).
// 서버가 준 가린 값만 옮기고 모르는 칸은 버린다. 원문 이메일·전화번호·주문 ID가 와도 그리지 않는다.
// [다시 보내기]는 cs_lead만이고 FAILED·DEAD·EXPIRED 가운데 반송·스팸 신고가 아닌 배송만 활성한다.
// F-06-9-queue: 줄마다 그 배송의 CS 건 열기 상태(csCaseQueue)를 읽어, DEAD면 [CS 건 다시 열기](cs_agent·cs_lead)를 둔다
// (notify §4.10.1 'CS 건 열기 대기열의 보이기·다시 열기', 문구 정본 d5 §7.6 '알림 미도달 건').

export type DeliveryStatus = 'PENDING' | 'SENT' | 'FAILED' | 'DEAD' | 'EXPIRED';
/** CS 건 열기 대기열 상태(openapi OpsNotificationDelivery.csCaseQueue) */
export type CsCaseQueueStatus = 'PENDING' | 'RETRYING' | 'DONE' | 'DEAD';

export interface DeliveryView {
  deliveryId: string;
  kind: string;
  channel: string;
  requestedChannel: string;
  status: DeliveryStatus;
  providerStatus: string | null;
  providerResultCode: string | null;
  recipientMasked: string | null;
  attempts: number;
  lastAttemptAt: string | null;
  resendNo: number;
  orderIdMasked: string;
  /** 그 배송의 CS 건 열기 상태. 대기열 행이 없거나 모르는 값이면 null */
  csCaseQueue: CsCaseQueueStatus | null;
}

export interface DeliveryPage {
  items: DeliveryView[];
  nextCursor: string | null;
}

export const RESEND_REASON_MAX = 200;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const textOf = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null);
const isoOf = (v: unknown): string | null => (typeof v === 'string' && Number.isFinite(Date.parse(v)) ? v : null);
const statusOf = (v: unknown): DeliveryStatus | null => (v === 'PENDING' || v === 'SENT' || v === 'FAILED' || v === 'DEAD' || v === 'EXPIRED' ? v : null);
const csCaseQueueOf = (v: unknown): CsCaseQueueStatus | null => (v === 'PENDING' || v === 'RETRYING' || v === 'DONE' || v === 'DEAD' ? v : null);
const countOf = (v: unknown): number => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : 0);

/** 배송 한 줄. 배송 ID·상태가 없거나 틀리면 null(그 행을 그리지 않는다) */
export function deliveryViewOf(raw: unknown): DeliveryView | null {
  if (!isRecord(raw)) return null;
  const deliveryId = textOf(raw.deliveryId);
  const status = statusOf(raw.status);
  const channel = textOf(raw.channel);
  if (!deliveryId || !status || !channel) return null;
  return {
    deliveryId,
    kind: textOf(raw.kind) ?? '',
    channel,
    requestedChannel: textOf(raw.requestedChannel) ?? channel,
    status,
    providerStatus: textOf(raw.providerStatus),
    providerResultCode: textOf(raw.providerResultCode),
    recipientMasked: textOf(raw.recipientMasked),
    attempts: countOf(raw.attempts),
    lastAttemptAt: isoOf(raw.lastAttemptAt),
    resendNo: countOf(raw.resendNo),
    orderIdMasked: textOf(raw.orderIdMasked) ?? '****',
    csCaseQueue: csCaseQueueOf(raw.csCaseQueue),
  };
}

/** 목록 응답. 모양 틀린 행은 버린다 */
export function deliveryPageOf(raw: unknown): DeliveryPage {
  if (!isRecord(raw)) return { items: [], nextCursor: null };
  const items = Array.isArray(raw.items) ? raw.items.map(deliveryViewOf).filter((v): v is DeliveryView => v !== null) : [];
  return { items, nextCursor: textOf(raw.nextCursor) };
}

const KIND_LABELS: Readonly<Record<string, string>> = {
  BOOKING_CONFIRMED: '예매 확정',
};

export function deliveryKindLabel(kind: string): string {
  return KIND_LABELS[kind] ?? '알림';
}

const CHANNEL_LABELS: Readonly<Record<string, string>> = {
  EMAIL: '이메일',
  ALIMTALK: '알림톡',
  SMS: '문자',
  LMS: '문자(LMS)',
  WEB_PUSH: '웹 푸시',
};

export function channelLabel(channel: string): string {
  return CHANNEL_LABELS[channel] ?? channel;
}

/** 실제 채널과 요청 채널이 다르면(알림톡→문자 대체) 그 사실을 글로 더한다 */
export function channelText(v: Pick<DeliveryView, 'channel' | 'requestedChannel'>): string {
  const actual = channelLabel(v.channel);
  return v.requestedChannel !== v.channel ? `${actual}(요청 ${channelLabel(v.requestedChannel)})` : actual;
}

const STATUS_LABELS: Readonly<Record<DeliveryStatus, string>> = {
  PENDING: '보내는 중',
  SENT: '보냄',
  FAILED: '실패',
  DEAD: '최종 실패',
  EXPIRED: '기한 지남',
};

export function deliveryStatusLabel(s: DeliveryStatus): string {
  return STATUS_LABELS[s];
}

const PROVIDER_LABELS: Readonly<Record<string, string>> = {
  ACCEPTED: '접수됨',
  DELIVERED: '도달',
  BOUNCED: '반송',
  COMPLAINED: '스팸 신고',
  REJECTED: '거절',
  DELAYED: '지연',
  FAILED: '실패',
  UNKNOWN: '모름',
};

export function providerStatusLabel(s: string | null): string {
  return (s !== null && PROVIDER_LABELS[s]) || '—';
}

export interface DeliveryAction {
  enabled: boolean;
  /** 버튼이 비활성인 이유(aria-describedby·title). 활성이면 null */
  reason: string | null;
}

/** Solapi가 접수한 뒤 잔액 부족으로 보내지 않은 문자·알림톡. 충전한 뒤 다시 보낼 수 있다(notify §4.10.1) */
const BALANCE_CODES: ReadonlySet<string> = new Set(['1030', '2025', '2230']);
const balanceRejected = (v: Pick<DeliveryView, 'status' | 'providerStatus' | 'providerResultCode'>): boolean =>
  v.status === 'SENT' && v.providerStatus === 'REJECTED' && BALANCE_CODES.has(v.providerResultCode ?? '');

/** [다시 보내기]를 그릴 수 있는가(d5 §7.6 알림 미도달 건). 서버가 다시 409로 막더라도 화면은 같은 규칙을 먼저 보인다 */
export function deliveryActionFor(v: Pick<DeliveryView, 'status' | 'providerStatus' | 'providerResultCode'>, role: string): DeliveryAction {
  if (role !== 'cs_lead') return { enabled: false, reason: '다시 보내기는 CS 책임자(cs_lead)만 합니다' };
  if (v.status !== 'FAILED' && v.status !== 'DEAD' && v.status !== 'EXPIRED' && !balanceRejected(v)) return { enabled: false, reason: '실패·기한 지남 배송만 다시 보낼 수 있습니다' };
  if (v.providerStatus === 'BOUNCED') return { enabled: false, reason: '반송된 주소로는 다시 보내지 않습니다. 새 주소를 받아 주세요' };
  if (v.providerStatus === 'COMPLAINED') return { enabled: false, reason: '스팸 신고된 주소로는 다시 보내지 않습니다. 새 주소를 받아 주세요' };
  return { enabled: true, reason: null };
}

/**
 * 이 역할이나 화면으로는 어느 줄에서도 누를 수 없는 까닭. 줄마다 되풀이하지 않고 표 위에 한 번만 보인다.
 * hasDeadQueue는 CS 건을 열지 못한 줄이 있는가다
 */
export function blockedActionNotesOf({ role, isPhone, hasDeadQueue }: { role: string; isPhone: boolean; hasDeadQueue: boolean }): string[] {
  if (isPhone) return ['다시 보내기와 CS 건 다시 열기는 태블릿이나 데스크톱에서 합니다.'];
  return [
    ...(role === 'cs_lead' ? [] : ['다시 보내기는 CS 책임자(cs_lead)만 합니다.']),
    ...(hasDeadQueue && !CS_CASE_RETRY_ROLES.has(role) ? ['CS 건 다시 열기는 CS 담당자(cs_agent·cs_lead)만 합니다.'] : []),
  ];
}

export interface CsCaseQueueNote {
  tone: 'warning' | 'muted';
  text: string;
}

/** 줄의 CS 건 열기 상태 글(d5 §7.6). DEAD는 warning, 처리 중은 보조 글, DONE·없음은 아무것도 없다 */
export function csCaseQueueNoteOf(v: Pick<DeliveryView, 'csCaseQueue'>): CsCaseQueueNote | null {
  if (v.csCaseQueue === 'DEAD') return { tone: 'warning', text: 'CS 건을 열지 못했습니다' };
  if (v.csCaseQueue === 'PENDING' || v.csCaseQueue === 'RETRYING') return { tone: 'muted', text: 'CS 건을 여는 중입니다' };
  return null;
}

const CS_CASE_RETRY_ROLES: ReadonlySet<string> = new Set(['cs_agent', 'cs_lead']);

/**
 * [CS 건 다시 열기]를 그릴지와 활성 여부. 대기열이 DEAD인 줄에만 있고(그 밖은 null), 배송 상태·반송과 상관없이
 * cs_agent·cs_lead면 활성이다. 그 밖 역할은 aria-disabled와 이유를 보인다
 */
export function csCaseRetryActionFor(v: Pick<DeliveryView, 'csCaseQueue'>, role: string): DeliveryAction | null {
  if (v.csCaseQueue !== 'DEAD') return null;
  if (!CS_CASE_RETRY_ROLES.has(role)) return { enabled: false, reason: 'CS 건 다시 열기는 CS 담당자(cs_agent·cs_lead)만 합니다' };
  return { enabled: true, reason: null };
}

/** 사유 글자 수(코드 포인트, 서버와 같은 셈) */
export const resendReasonLength = (s: string): number => [...s.trim()].length;
export const resendReasonValid = (s: string): boolean => {
  const n = resendReasonLength(s);
  return n >= 1 && n <= RESEND_REASON_MAX;
};

export type DeliveryErrorKind = 'network' | 'forbidden' | 'reauth' | 'not-found' | 'not-allowed' | 'invalid' | 'rate-limited' | 'unavailable' | 'other';

export interface DeliveryError {
  kind: DeliveryErrorKind;
  text: string;
}

export interface ProblemLike {
  readonly status?: unknown;
  readonly type?: unknown;
}

const typeOf = (v: unknown): string => (typeof v === 'string' ? (v.split('/').pop() ?? '') : '');

/** 다시 보내기 실패 문구(d5 §7.6. 409·429·503은 서버 글을 그대로 보이지 않고 우리 문구로 바꾼다) */
export function resendErrorOf(e: ProblemLike | null | undefined): DeliveryError {
  const status = typeof e?.status === 'number' ? e.status : 0;
  const type = typeOf(e?.type);
  if (status === 0) return { kind: 'network', text: '보내지 못했습니다. 연결을 확인하고 같은 키로 다시 시도해 주세요' };
  if (status === 403 && type === 'reauth-required') return { kind: 'reauth', text: '다시 인증해 주세요. 인증한 뒤 한 번 더 시도합니다' };
  if (status === 403) return { kind: 'forbidden', text: '다시 보내기는 CS 책임자(cs_lead)만 합니다' };
  if (status === 404) return { kind: 'not-found', text: '없는 배송입니다. 목록을 다시 불러와 주세요' };
  if (status === 409 && type === 'idempotency-key-reused') return { kind: 'invalid', text: '앞서 보낸 요청과 사유가 다릅니다. 목록을 다시 불러온 뒤 새로 시도해 주세요' };
  if (status === 409) return { kind: 'not-allowed', text: '지금은 다시 보낼 수 없습니다. 보낸 상태·반송·스팸 신고·상한을 확인해 주세요' };
  if (status === 422) return { kind: 'invalid', text: '사유는 1~200자로 적어 주세요' };
  if (status === 429) return { kind: 'rate-limited', text: '다시 보내기 요청이 많습니다. 잠시 뒤 다시 시도해 주세요' };
  if (status === 503) return { kind: 'unavailable', text: '알림 발송기에 닿지 못했습니다. 잠시 뒤 다시 시도해 주세요' };
  return { kind: 'other', text: '다시 보내지 못했습니다. 잠시 뒤 다시 시도해 주세요' };
}

/** 목록을 못 읽었을 때(503·네트워크·403·400). 다시 보내기 문구와 따로 둔다 */
export function deliveryListErrorOf(e: ProblemLike | null | undefined): DeliveryError {
  const status = typeof e?.status === 'number' ? e.status : 0;
  if (status === 0) return { kind: 'network', text: '알림 배송 목록을 불러오지 못했습니다. 연결을 확인해 주세요' };
  if (status === 403) return { kind: 'forbidden', text: '알림 배송 목록을 볼 수 있는 역할이 아닙니다' };
  if (status === 400) return { kind: 'invalid', text: '목록 조건이 올바르지 않습니다. 걸러 보기를 다시 골라 주세요' };
  if (status === 503) return { kind: 'unavailable', text: '알림 배송 목록을 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요' };
  return { kind: 'other', text: '알림 배송 목록을 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요' };
}

export interface ResendAttempt {
  status: number;
  type?: string;
}

/**
 * 다시 보내기 뒤 요청 키: 네트워크 실패(0)·429·503·그 밖 409는 같은 키를 다시 쓰고,
 * 성공(202)·사유 오류(422)·키 재사용(409 idempotency-key-reused)·403·404는 버린다(다음 대화상자에서 새로 만든다).
 */
export function resendKeyAfter(key: string, r: ResendAttempt): string | null {
  if (r.status === 0 || r.status === 429 || r.status === 503) return key;
  if (r.status === 409 && r.type !== 'idempotency-key-reused') return key;
  return null;
}

export interface CsCaseRetryResult {
  text: string;
  /** 목록을 다시 읽을지(202) */
  reload: boolean;
}

/** [CS 건 다시 열기] 응답 글(d5 §7.6). 202 요청함·목록 다시 읽기, 409 이미 열림, 404 대기열 기록 없음 */
export function csCaseRetryResultOf(r: ProblemLike | null | undefined): CsCaseRetryResult {
  const status = typeof r?.status === 'number' ? r.status : 0;
  const type = typeOf(r?.type);
  if (status === 202) return { text: '다시 열기를 요청했습니다. 결과는 목록의 상태로 확인해 주세요', reload: true };
  if (status === 409 && type === 'notification-cs-case-already-open') return { text: '이미 CS 건이 열렸습니다. CS 처리함에서 그 건을 확인해 주세요', reload: true };
  if (status === 404) return { text: '대기열 기록이 없습니다. 목록을 다시 불러와 주세요', reload: false };
  if (status === 0) return { text: 'CS 건 다시 열기를 보내지 못했습니다. 연결을 확인하고 다시 시도해 주세요', reload: false };
  if (status === 403) return { text: 'CS 건 다시 열기는 CS 담당자(cs_agent·cs_lead)만 합니다', reload: false };
  if (status === 503) return { text: '알림 발송기에 닿지 못해 CS 건을 다시 열지 못했습니다. 잠시 뒤 다시 시도해 주세요', reload: false };
  return { text: 'CS 건을 다시 열지 못했습니다. 잠시 뒤 다시 시도해 주세요', reload: false };
}
