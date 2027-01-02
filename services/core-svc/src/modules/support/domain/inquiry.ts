// 고객 문의 도메인(FR-069, ADR-0066). 순수 함수만 둔다.
// 정본: docs/data.md inquiry·inquiry_message, docs/api/openapi.yaml 태그 support(Inquiry·InquiryCreate·InquiryMessage).
import { randomUUID } from 'node:crypto';

export const INQUIRY_CATEGORIES = [
  'BOOKING_PAYMENT',
  'CANCEL_REFUND',
  'TRANSFER',
  'ENTRY',
  'ACCOUNT',
  'AUTOMATED_DECISION',
  'SELLER_DISPUTE',
  'MINOR_CONTRACT_CANCEL',
  'MERCH',
  'MODERATION_APPEAL',
  'RESALE_POST_REPORT',
  'OTHER',
] as const;
export type InquiryCategory = (typeof INQUIRY_CATEGORIES)[number];

export const INQUIRY_STATUSES = ['RECEIVED', 'IN_PROGRESS', 'ANSWERED', 'CLOSED'] as const;
export type InquiryStatus = (typeof INQUIRY_STATUSES)[number];

/** 보관 기간이 지나도 지우지 않는 까닭: 끝나지 않은 분쟁(소송·분쟁 조정), 끝나지 않은 수사기관·법원의 요청 */
export const INQUIRY_RETENTION_HOLDS = ['DISPUTE', 'INVESTIGATION'] as const;
export type InquiryRetentionHold = (typeof INQUIRY_RETENTION_HOLDS)[number];

export type InquiryMessageAuthor = 'FAN' | 'AGENT' | 'SYSTEM';
export type InquiryMessageKind = 'MESSAGE' | 'PROGRESS' | 'ANSWER';

/** CS 처리함 건 종류(asyncapi CaseRequested.kind). 분쟁·미성년자 계약 취소만 다른 종류다. */
export type InquiryCaseKind = 'INQUIRY' | 'DISPUTE' | 'MINOR_CONTRACT_CANCEL';

export interface NewInquiry {
  readonly id: string;
  readonly accountId: string;
  readonly category: InquiryCategory;
  readonly orderRef: string | null;
  /** 관련 주문의 회차. 굿즈 주문이거나 주문 없이 물었으면 null */
  readonly eventId: string | null;
  readonly title: string;
  readonly createdAtMs: number;
}

export interface InquiryRecord extends NewInquiry {
  /** 접수 번호 Q-YYMM-NNNN. 저장소가 만든다(표의 유일 제약과 월별 잠금으로 겹치지 않는다) */
  readonly number: string;
  readonly status: InquiryStatus;
  readonly caseId: string | null;
  readonly answeredAtMs: number | null;
  /** 팬이 상세를 마지막으로 연 시각. 이 뒤의 AGENT 기록이 '새 답변'이다 */
  readonly fanViewedAtMs: number | null;
  readonly closedAtMs: number | null;
  readonly purgeAtMs: number | null;
  /** 분쟁·수사가 끝날 때까지 지우지 않는 표시(ADR-0551). 없으면 null */
  readonly retentionHold?: InquiryRetentionHold | null;
  /** 목록·상세를 만들 때 저장소가 채운다. 가장 최근 AGENT 기록의 시각 */
  readonly lastAgentMessageAtMs?: number | null;
}

export interface InquiryMessageRecord {
  readonly id: string;
  readonly inquiryId: string;
  readonly authorKind: InquiryMessageAuthor;
  readonly kind: InquiryMessageKind;
  readonly body: string;
  readonly createdAtMs: number;
}

/** 문의 접수와 같이 내는 CS 처리함 건 요청(asyncapi support.cases-requested). 본문·제목·계정은 싣지 않는다. */
export interface InquiryCaseRequest {
  readonly eventKey: string;
  readonly kind: InquiryCaseKind;
  readonly sourceId: string;
  readonly category: InquiryCategory;
  readonly followUp: boolean;
  readonly createdAtMs: number;
  /** 문의가 붙은 예매의 회차. 예매를 고르지 않은 문의는 null이다 */
  readonly eventId: string | null;
}

export interface InquiryListQuery {
  readonly statuses?: readonly InquiryStatus[];
  readonly page: number;
  readonly limit: number;
}

/** 답을 기다리는 문의 찾기(ADR-0709). 오래 기다린 차례다 */
export interface UnansweredQuery {
  readonly category: InquiryCategory | null;
  readonly eventId: string | null;
  readonly limit: number;
}

/** 답변을 기다리는가. 진행 경과만 남겼거나 답변 뒤 다시 물었으면 IN_PROGRESS다 */
export const isUnanswered = (status: InquiryStatus): boolean => status === 'RECEIVED' || status === 'IN_PROGRESS';

export interface InquiryListPage {
  readonly items: readonly InquiryRecord[];
  readonly total: number;
}

const DAY = 24 * 60 * 60 * 1000;
const KST_OFFSET = 9 * 60 * 60 * 1000;
const ZERO_WIDTH = /[\u200b-\u200d\u2060\ufeff]/g;
const BIDI = /[\u202a-\u202e\u2066-\u2069]/g;
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

/** NFC 뒤 보이지 않는 문자·양방향 제어·제어 문자를 지우고 앞뒤 공백을 지운다. 줄바꿈·탭은 남긴다. */
export function normalizeInquiryText(input: string): string {
  return input.normalize('NFC').replace(ZERO_WIDTH, '').replace(BIDI, '').replace(CONTROL, '').trim();
}

/** 제목은 한 줄로 본다. 연속 공백을 하나로 줄인다. */
export function normalizeInquiryTitle(input: string): string {
  return normalizeInquiryText(input).replace(/\s+/g, ' ');
}

const graphemeSegmenter = new Intl.Segmenter('ko', { granularity: 'grapheme' });
/** 화면에 보이는 글자 단위(grapheme)로 센다. 이모지·한글 결합 문자를 한 글자로 본다. */
export function graphemeLength(s: string): number {
  let n = 0;
  for (const _ of graphemeSegmenter.segment(s)) n += 1;
  return n;
}

export type InquiryTextError = { readonly status: 422; readonly type: 'inquiry-title-invalid' | 'inquiry-body-invalid'; readonly title: string };

/** 제목 NFC·grapheme 5~50자, 본문 NFC·grapheme 10~2,000자. 계약의 요청 상한(200·8,000)은 경로 스키마가 먼저 본다. */
export function validateInquiryText(input: { title: string; body: string }): { title: string; body: string } | InquiryTextError {
  const title = normalizeInquiryTitle(input.title);
  if (graphemeLength(title) < 5 || graphemeLength(title) > 50) return { status: 422, type: 'inquiry-title-invalid', title: '제목은 5자 이상 50자까지 쓸 수 있습니다' };
  const body = normalizeInquiryText(input.body);
  if (graphemeLength(body) < 10 || graphemeLength(body) > 2_000) return { status: 422, type: 'inquiry-body-invalid', title: '문의 내용은 10자 이상 2,000자까지 쓸 수 있습니다' };
  return { title, body };
}

export type InquiryMessageError = { readonly status: 422; readonly type: 'inquiry-body-invalid'; readonly title: string };

/** 추가 문의 본문 NFC·grapheme 10~2,000자 */
export function validateInquiryMessageBody(input: string): { body: string } | InquiryMessageError {
  const body = normalizeInquiryText(input);
  if (graphemeLength(body) < 10 || graphemeLength(body) > 2_000) return { status: 422, type: 'inquiry-body-invalid', title: '문의 내용은 10자 이상 2,000자까지 쓸 수 있습니다' };
  return { body };
}

/** 접수 기록. 상태는 RECEIVED이고 첫 기록은 FAN·MESSAGE다. */
export function newInquiry(i: { accountId: string; category: InquiryCategory; orderRef: string | null; eventId?: string | null; title: string; nowMs: number }): NewInquiry {
  return { id: randomUUID(), accountId: i.accountId, category: i.category, orderRef: i.orderRef, eventId: i.eventId ?? null, title: i.title, createdAtMs: i.nowMs };
}

export function inquiryMessage(i: { inquiryId: string; authorKind: InquiryMessageAuthor; kind: InquiryMessageKind; body: string; nowMs: number }): InquiryMessageRecord {
  return { id: randomUUID(), inquiryId: i.inquiryId, authorKind: i.authorKind, kind: i.kind, body: i.body, createdAtMs: i.nowMs };
}

export function firstInquiryMessage(inquiryId: string, body: string, nowMs: number): InquiryMessageRecord {
  return inquiryMessage({ inquiryId, authorKind: 'FAN', kind: 'MESSAGE', body, nowMs });
}

/** 건 종류: 공연(판매자) 분쟁은 DISPUTE, 미성년자 계약 취소는 같은 이름, 그 밖은 INQUIRY다. */
export function inquiryCaseKind(category: InquiryCategory): InquiryCaseKind {
  if (category === 'SELLER_DISPUTE') return 'DISPUTE';
  if (category === 'MINOR_CONTRACT_CANCEL') return 'MINOR_CONTRACT_CANCEL';
  return 'INQUIRY';
}

/**
 * 접수·추가 문의가 CS 처리함에 보내는 건 요청. eventKey는 그 기록의 ID라 다시 보내도 같은 값이고,
 * 추가 문의는 followUp=true로 기존 건을 다시 연다. sourceId는 문의 ID다.
 */
export function caseRequestFor(inquiry: Pick<NewInquiry, 'id' | 'category' | 'eventId'>, message: InquiryMessageRecord, followUp: boolean): InquiryCaseRequest {
  return { eventKey: message.id, kind: inquiryCaseKind(inquiry.category), sourceId: inquiry.id, category: inquiry.category, followUp, createdAtMs: message.createdAtMs, eventId: inquiry.eventId };
}

/** KST 기준 YYMM. 접수 번호 앞부분과 월별 번호 잠금에 쓴다. */
export function inquiryNumberPrefix(ms: number): string {
  const kst = new Date(ms + KST_OFFSET);
  const yy = String(kst.getUTCFullYear() % 100).padStart(2, '0');
  const mm = String(kst.getUTCMonth() + 1).padStart(2, '0');
  return `Q-${yy}${mm}`;
}

export function inquiryNumber(prefix: string, seq: number): string {
  return `${prefix}-${String(seq).padStart(4, '0')}`;
}

/** KST 요일(0 일요일 ~ 6 토요일) */
function kstWeekday(ms: number): number {
  return new Date(ms + KST_OFFSET).getUTCDay();
}

/** 영업일 더하기(주말만 건너뛴다. 공휴일 달력은 후속이다). 시각은 그대로 둔다. */
export function addBusinessDays(ms: number, days: number): number {
  let t = ms;
  let left = days;
  while (left > 0) {
    t += DAY;
    const w = kstWeekday(t);
    if (w !== 0 && w !== 6) left -= 1;
  }
  return t;
}

/** 결과 안내 기한: 공연(판매자) 분쟁은 10영업일, 그 밖은 3영업일 [가정] */
export function inquiryResultDueAtMs(category: InquiryCategory, createdAtMs: number): number {
  return addBusinessDays(createdAtMs, category === 'SELLER_DISPUTE' ? 10 : 3);
}

/** 진행 경과 안내 기한: 분쟁 유형만 3영업일 */
export function inquiryProgressDueAtMs(category: InquiryCategory, createdAtMs: number): number | null {
  return category === 'SELLER_DISPUTE' ? addBusinessDays(createdAtMs, 3) : null;
}

/** 계약·청약철회 기록 5년, 불만·분쟁 기록 3년(전자상거래법 시행령 §6①2·4호), 나머지 1년(ADR-0551) */
export const INQUIRY_RETENTION_YEARS = { CONTRACT: 5, DISPUTE: 3, GENERAL: 1 } as const;
/** 유형만으로 불만·분쟁이라고 볼 수 있는 문의 */
export const DISPUTE_INQUIRY_CATEGORIES = ['AUTOMATED_DECISION', 'SELLER_DISPUTE', 'MODERATION_APPEAL', 'RESALE_POST_REPORT'] as const satisfies readonly InquiryCategory[];

/**
 * 닫힌 문의의 보관 햇수(ADR-0551). 유형은 팬이 고른 것이라 틀릴 수 있다. 그래서 1년은 담당자가 '계약·분쟁과 관계없는 문의'라고 확인해 닫은 때만 쓰고,
 * 주문에 이어졌거나 갈래가 분명하지 않으면 긴 쪽(5년)을 쓴다
 */
export function inquiryRetentionYears(i: Pick<InquiryRecord, 'category' | 'orderRef'>, generalConfirmed = false): number {
  if (i.orderRef !== null) return INQUIRY_RETENTION_YEARS.CONTRACT;
  if ((DISPUTE_INQUIRY_CATEGORIES as readonly InquiryCategory[]).includes(i.category)) return INQUIRY_RETENTION_YEARS.DISPUTE;
  return generalConfirmed ? INQUIRY_RETENTION_YEARS.GENERAL : INQUIRY_RETENTION_YEARS.CONTRACT;
}

/** 지울 시각. 달력 기준으로 더한다 */
export function inquiryPurgeAtMs(closedAtMs: number, years: number): number {
  const d = new Date(closedAtMs);
  d.setUTCFullYear(d.getUTCFullYear() + years);
  return d.getTime();
}

/**
 * 지금 지워도 되는 문의인가(정비 일 inquiry-retention). 닫혔고, purge_at이 지났고, 보전 표시가 없어야 한다.
 * purge_at이 잘못 짧게 적혔어도 법정 보존을 지키게, 주문에 이어진 문의는 닫힌 뒤 5년, 분쟁 유형은 3년, 그 밖은 1년을 다시 본다.
 */
export function inquiryPurgeable(i: InquiryRecord, nowMs: number): boolean {
  if (i.status !== 'CLOSED' || i.closedAtMs === null || i.purgeAtMs === null || i.retentionHold) return false;
  return i.purgeAtMs <= nowMs && inquiryPurgeAtMs(i.closedAtMs, inquiryRetentionYears(i, true)) <= nowMs;
}

/** 담당자가 문의를 닫는다. purge_at은 닫힌 시각에 보관 햇수를 더한 값이다. */
export function closeInquiry(inquiry: InquiryRecord, nowMs: number, generalConfirmed = false): InquiryRecord {
  return { ...inquiry, status: 'CLOSED', closedAtMs: nowMs, purgeAtMs: inquiryPurgeAtMs(nowMs, inquiryRetentionYears(inquiry, generalConfirmed)) };
}

/** 팬이 상세를 마지막으로 연 뒤 답변·진행 경과(AGENT)가 왔는가 */
export function hasNewAnswer(inquiry: InquiryRecord, lastAgentMessageAtMs: number | null | undefined = inquiry.lastAgentMessageAtMs): boolean {
  if (lastAgentMessageAtMs === null || lastAgentMessageAtMs === undefined) return false;
  return inquiry.fanViewedAtMs === null || lastAgentMessageAtMs > inquiry.fanViewedAtMs;
}

const iso = (ms: number | null | undefined): string | null => (ms === null || ms === undefined ? null : new Date(ms).toISOString());

function authorDisplay(kind: InquiryMessageAuthor): string {
  if (kind === 'AGENT') return '피켓 고객센터';
  if (kind === 'SYSTEM') return '피켓';
  return '나';
}

export function inquiryMessageResponse(m: InquiryMessageRecord): Record<string, unknown> {
  return {
    messageId: m.id,
    authorKind: m.authorKind,
    authorDisplay: authorDisplay(m.authorKind),
    kind: m.kind,
    body: m.body,
    createdAt: iso(m.createdAtMs),
  };
}

export function inquiryCreatedResponse(inquiry: InquiryRecord): Record<string, unknown> {
  return {
    inquiryId: inquiry.id,
    number: inquiry.number,
    dueAt: iso(inquiryResultDueAtMs(inquiry.category, inquiry.createdAtMs)),
  };
}

/** 상세·목록 응답. null인 선택 칸은 싣지 않는다(계약의 optional 칸). messages는 상세에만 넘긴다. */
export function inquiryResponse(inquiry: InquiryRecord, o: { messages?: readonly InquiryMessageRecord[]; hasNewAnswer?: boolean; orderSummary?: string | null } = {}): Record<string, unknown> {
  const out: Record<string, unknown> = {
    inquiryId: inquiry.id,
    number: inquiry.number,
    category: inquiry.category,
    title: inquiry.title,
    status: inquiry.status,
    hasNewAnswer: o.hasNewAnswer ?? hasNewAnswer(inquiry),
    createdAt: iso(inquiry.createdAtMs),
    resultDueAt: iso(inquiryResultDueAtMs(inquiry.category, inquiry.createdAtMs)),
  };
  if (inquiry.orderRef !== null) out.orderRef = inquiry.orderRef;
  if (o.orderSummary !== null && o.orderSummary !== undefined) out.orderSummary = o.orderSummary;
  if (inquiry.answeredAtMs !== null) out.answeredAt = iso(inquiry.answeredAtMs);
  if (inquiry.closedAtMs !== null) out.closedAt = iso(inquiry.closedAtMs);
  const progress = inquiryProgressDueAtMs(inquiry.category, inquiry.createdAtMs);
  if (progress !== null) out.progressDueAt = iso(progress);
  if (o.messages !== undefined) out.messages = o.messages.map(inquiryMessageResponse);
  return out;
}
