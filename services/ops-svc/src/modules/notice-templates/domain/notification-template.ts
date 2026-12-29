// 알림 템플릿 판·사건의 순수 규칙(F-03-5 SCR-073, openapi /v1/ops/notification-templates*, ADR-0391, notify §4.12).
// 문안은 코드에 고정된 판(catalog)이 정본이고, 장부는 그 판의 해시·본문 스냅숏·상태·사건만 남긴다.
// 상태: DRAFT → (내부 검토) READY → (제공자 제출) SUBMITTED → (제공자 승인) APPROVED → ACTIVE → RETIRED.
// 내부 검토 반려는 DRAFT로, 제공자 반려는 REJECTED로, 제공자 정지·삭제는 SUSPENDED로 간다.
import { createHash } from 'node:crypto';

export const NOTIFICATION_LOCALES = ['ko', 'en', 'ja', 'zh'] as const;
export type NotificationLocale = (typeof NOTIFICATION_LOCALES)[number];

export const NOTIFICATION_STATUSES = ['DRAFT', 'IN_REVIEW', 'READY', 'SUBMITTED', 'APPROVED', 'REJECTED', 'ACTIVE', 'RETIRED', 'SUSPENDED'] as const;
export type NotificationStatus = (typeof NOTIFICATION_STATUSES)[number];

export const NOTIFICATION_EVENTS = [
  'REGISTERED',
  'REVIEW_REQUESTED',
  'REVIEW_APPROVED',
  'REVIEW_REJECTED',
  'SUBMITTED',
  'PROVIDER_APPROVED',
  'PROVIDER_REJECTED',
  'ACTIVATED',
  'RETIRED',
  'SUSPENDED',
] as const;
export type NotificationEvent = (typeof NOTIFICATION_EVENTS)[number];

export const PROVIDER_STATUSES = ['PENDING', 'INSPECTING', 'APPROVED', 'REJECTED', 'SUSPENDED', 'DELETED', 'UNKNOWN'] as const;
export type ProviderStatus = (typeof PROVIDER_STATUSES)[number];

export const REJECT_REASON_CODES = [
  'CONTENT_PROHIBITED',
  'AD_UNDECLARED',
  'VARIABLE_INVALID',
  'LINK_INVALID',
  'LENGTH',
  'DUPLICATE',
  'PROVIDER_TEMPORARY',
  'OTHER',
] as const;
export type RejectReasonCode = (typeof REJECT_REASON_CODES)[number];

export const MESSAGE_TYPES = ['BA', 'EX', 'AD', 'MI'] as const;
export type MessageType = (typeof MESSAGE_TYPES)[number];
export const EMPHASIZE_TYPES = ['NONE', 'TEXT', 'IMAGE', 'ITEM_LIST'] as const;
export type EmphasizeType = (typeof EMPHASIZE_TYPES)[number];

/** 내부 검토 항목. 승인은 열 개가 모두 있어야 한다(notify §4.12.2). */
export const REVIEW_CHECK_IDS = ['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8', 'C9', 'C10'] as const;
export type ReviewCheckId = (typeof REVIEW_CHECK_IDS)[number];
export const REVIEW_CHECKLIST_VERSION = 'v1';

/** 긴급 중지로 내린 판의 RETIRED 사건 사유 코드. 이 판은 진행 중 작업도 쓰지 않는다 */
export const EMERGENCY_RETIRE_REASON = 'EMERGENCY';
/** 내려온 판을 진행 중 작업이 더 쓸 수 있는 시간 [가정](ADR-0391 결정 6) */
export const RETIRED_TEMPLATE_GRACE_MS = 24 * 60 * 60 * 1000;

const KIND = /^[A-Z][A-Z0-9_]{0,63}$/;
const TEMPLATE_CODE = /^PEAKET_[A-Z0-9_]+_[A-Z]{2}_V\d+$/;
const SHA256 = /^[a-f0-9]{64}$/;

export interface NotificationTemplateDefinition {
  readonly kind: string;
  readonly locale: NotificationLocale;
  readonly version: number;
  readonly body: string;
  readonly fallbackBody: string;
  /** 본문에 쓰는 변수 이름(예 공연명). 해시에 정렬해 넣는다 */
  readonly variables: readonly string[];
  /** 제공자에 내는 버튼 스냅숏(WL·linkMo·linkPc). 개인정보는 없다 */
  readonly buttons: readonly Readonly<Record<string, unknown>>[];
  readonly channelId: string;
  readonly categoryCode: string | null;
  readonly messageType: MessageType;
  readonly emphasizeType: EmphasizeType;
  readonly gitSha: string;
}

export interface NotificationTemplateEventRecord {
  readonly eventId: string;
  readonly event: NotificationEvent;
  /** ops 관리 계정 ID. system이면 null */
  readonly actorId: string | null;
  readonly reasonCode: string | null;
  /** 사람이 적은 사유(1~1,000자). 본문 원문은 넣지 않는다 */
  readonly note: string | null;
  readonly contentSha256: string | null;
  readonly createdAtMs: number;
}

export interface NotificationTemplateRecord {
  readonly id: string;
  readonly kind: string;
  readonly locale: NotificationLocale;
  readonly version: number;
  readonly status: NotificationStatus;
  readonly templateCode: string;
  readonly channelId: string;
  readonly categoryCode: string | null;
  readonly messageType: MessageType;
  readonly emphasizeType: EmphasizeType;
  readonly buttons: readonly Readonly<Record<string, unknown>>[];
  readonly securityFlag: boolean;
  readonly contentSha256: string;
  readonly gitSha: string;
  readonly bodySnapshot: string;
  readonly fallbackBodySnapshot: string;
  readonly provider: string | null;
  readonly providerTemplateId: string | null;
  readonly providerStatus: ProviderStatus | null;
  readonly rejectReasonCode: RejectReasonCode | null;
  readonly reviewChecklistVersion: string | null;
  readonly reviewedBy: string | null;
  readonly submittedBy: string | null;
  readonly activatedBy: string | null;
  readonly createdAtMs: number;
  readonly reviewedAtMs: number | null;
  readonly submittedAtMs: number | null;
  readonly providerDecidedAtMs: number | null;
  readonly activatedAtMs: number | null;
  readonly retiredAtMs: number | null;
}

export interface NotificationTemplateActor {
  readonly accountId: string;
  readonly sessionId: string;
  readonly role: string;
}

export interface NotificationTemplateSummaryView {
  readonly templateId: string;
  readonly kind: string;
  readonly locale: NotificationLocale;
  readonly version: number;
  readonly status: NotificationStatus;
  /** 지금 (kind, locale)의 ACTIVE인지 */
  readonly active: boolean;
  readonly templateCode: string;
  readonly categoryCode: string | null;
  readonly messageType: MessageType;
  readonly emphasizeType: EmphasizeType;
  readonly contentSha256: string;
  readonly gitSha: string;
  readonly provider: string | null;
  readonly providerTemplateId: string | null;
  readonly providerStatus: string | null;
  readonly rejectReasonCode: RejectReasonCode | null;
  readonly reviewChecklistVersion: string | null;
  readonly createdAt: string;
  readonly reviewedAt: string | null;
  readonly submittedAt: string | null;
  readonly providerDecidedAt: string | null;
  readonly activatedAt: string | null;
  readonly retiredAt: string | null;
}

/** 발송기가 읽는 템플릿 번호 하나(ADR-0394 결정 2). 문안·행위자·개인정보는 싣지 않는다 */
export interface NotificationTemplateMappingView {
  readonly kind: string;
  readonly locale: NotificationLocale;
  readonly version: number;
  readonly providerTemplateId: string;
  readonly status: 'ACTIVE' | 'RETIRED';
  readonly retiredAt: string | null;
}

export interface NotificationTemplateDetailView extends NotificationTemplateSummaryView {
  readonly body: string;
  readonly fallbackBody: string;
  readonly checks: string[];
  readonly previousTemplateId: string | null;
  readonly previousVersion: number | null;
  readonly events: readonly NotificationTemplateEventView[];
}

export interface NotificationTemplateEventView {
  readonly eventId: string;
  readonly event: NotificationEvent;
  readonly actorId: string | null;
  readonly reasonCode: string | null;
  readonly note: string | null;
  readonly createdAt: string;
}

const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g;
// 양방향 제어 문자(U+202A~U+202E·U+2066~U+2069)는 글자 순서를 뒤집어 보이게 할 수 있어 검토자가 문안을 잘못 읽는다.
// 그래서 저장 전에 지운다(다른 문안 검사와 같은 규칙, ASVS 1.3.3).

/** 문안 정규화: NFC, CRLF→LF, 제어·양방향 제어 문자 제거, 끝 공백 제거(ASVS 1.3.3) */
export function normalizeTemplateText(raw: string): string {
  return raw.normalize('NFC').replace(/\r\n?/g, '\n').replace(CONTROL, '').trim();
}

/** 알림 종류를 대문자·밑줄 꼴로 맞춘다(예 booking-confirmed → BOOKING_CONFIRMED) */
export function normalizeKind(raw: string): string {
  return raw.trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}

export function isNotificationLocale(value: string): value is NotificationLocale {
  return (NOTIFICATION_LOCALES as readonly string[]).includes(value);
}

export function isNotificationStatus(value: string): value is NotificationStatus {
  return (NOTIFICATION_STATUSES as readonly string[]).includes(value);
}

export function templateCodeOf(kind: string, locale: NotificationLocale, version: number): string {
  return `PEAKET_${kind}_${locale.toUpperCase()}_V${version}`;
}

export function isValidKind(kind: string): boolean {
  return KIND.test(kind);
}

export function isTemplateCode(code: string): boolean {
  return TEMPLATE_CODE.test(code);
}

const stableJson = (value: unknown): string => {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`)
    .join(',')}}`;
};

/** 본문·문자 대체·버튼·변수 목록을 정규화한 SHA-256(hex). 검토·제출·활성 때 지금 코드와 견준다 */
export function contentSha256Of(def: Pick<NotificationTemplateDefinition, 'body' | 'fallbackBody' | 'buttons' | 'variables'>): string {
  const variables = [...new Set(def.variables.map((v) => v.trim()).filter((v) => v !== ''))].sort();
  return createHash('sha256')
    .update(
      stableJson({
        body: normalizeTemplateText(def.body),
        fallbackBody: normalizeTemplateText(def.fallbackBody),
        buttons: def.buttons,
        variables,
      }),
      'utf8',
    )
    .digest('hex');
}

export function isContentSha256(value: string): boolean {
  return SHA256.test(value);
}

/** 승인·제출·활성에 쓰는 '지금 코드의 판'인지. 코드에 없거나 해시를 만들 수 없으면 undefined다 */
export function definitionMatches(record: NotificationTemplateRecord, def: NotificationTemplateDefinition | undefined): 'ok' | 'missing' | 'hash-mismatch' {
  if (!def) return 'missing';
  if (def.kind !== record.kind || def.locale !== record.locale || def.version !== record.version) return 'missing';
  return contentSha256Of(def) === record.contentSha256 ? 'ok' : 'hash-mismatch';
}

export function notificationTemplateView(record: NotificationTemplateRecord): NotificationTemplateSummaryView {
  return {
    templateId: record.id,
    kind: record.kind,
    locale: record.locale,
    version: record.version,
    status: record.status,
    active: record.status === 'ACTIVE',
    templateCode: record.templateCode,
    categoryCode: record.categoryCode,
    messageType: record.messageType,
    emphasizeType: record.emphasizeType,
    contentSha256: record.contentSha256,
    gitSha: record.gitSha,
    provider: record.provider,
    providerTemplateId: record.providerTemplateId,
    providerStatus: record.providerStatus,
    rejectReasonCode: record.rejectReasonCode,
    reviewChecklistVersion: record.reviewChecklistVersion,
    createdAt: new Date(record.createdAtMs).toISOString(),
    reviewedAt: iso(record.reviewedAtMs),
    submittedAt: iso(record.submittedAtMs),
    providerDecidedAt: iso(record.providerDecidedAtMs),
    activatedAt: iso(record.activatedAtMs),
    retiredAt: iso(record.retiredAtMs),
  };
}

/** 상세의 검토 항목: 승인 조건이 C1~C10 전부이므로 통과한 판만 열 개를 돌려준다(칸을 따로 두지 않는다) */
export function checksOf(record: NotificationTemplateRecord): string[] {
  if (!record.reviewChecklistVersion) return [];
  return ['READY', 'SUBMITTED', 'APPROVED', 'ACTIVE', 'RETIRED', 'SUSPENDED'].includes(record.status) ? [...REVIEW_CHECK_IDS] : [];
}

export function eventView(event: NotificationTemplateEventRecord): NotificationTemplateEventView {
  return {
    eventId: event.eventId,
    event: event.event,
    actorId: event.actorId,
    reasonCode: event.reasonCode,
    note: event.note,
    createdAt: new Date(event.createdAtMs).toISOString(),
  };
}

export function notificationTemplateDetailView(
  record: NotificationTemplateRecord,
  previous: NotificationTemplateRecord | undefined,
  events: readonly NotificationTemplateEventRecord[],
): NotificationTemplateDetailView {
  return {
    ...notificationTemplateView(record),
    body: record.bodySnapshot,
    fallbackBody: record.fallbackBodySnapshot,
    checks: checksOf(record),
    previousTemplateId: previous?.id ?? null,
    previousVersion: previous?.version ?? null,
    events: events.map(eventView),
  };
}

/** 제공자 상태를 장부 상태로 옮긴다(notify §4.12.3). UNKNOWN은 지금 상태를 유지한다 */
export function statusForProvider(providerStatus: ProviderStatus): NotificationStatus | undefined {
  switch (providerStatus) {
    case 'PENDING':
    case 'INSPECTING':
      return 'SUBMITTED';
    case 'APPROVED':
      return 'APPROVED';
    case 'REJECTED':
      return 'REJECTED';
    case 'SUSPENDED':
    case 'DELETED':
      return 'SUSPENDED';
    case 'UNKNOWN':
      return undefined;
  }
}

/** 제공자가 준 자유 글 comments를 우리 사유 코드로 옮겨 적는다(공식 열거는 없다) */
export function rejectReasonFromComments(comments: string | null | undefined): RejectReasonCode {
  const text = (comments ?? '').toLowerCase();
  if (text.includes('광고') || text.includes('advert')) return 'AD_UNDECLARED';
  if (text.includes('변수') || text.includes('variable')) return 'VARIABLE_INVALID';
  if (text.includes('링크') || text.includes('link') || text.includes('url')) return 'LINK_INVALID';
  if (text.includes('길이') || text.includes('length') || text.includes('초과')) return 'LENGTH';
  if (text.includes('중복') || text.includes('duplicate')) return 'DUPLICATE';
  if (text.includes('일시') || text.includes('temporary') || text.includes('잠시')) return 'PROVIDER_TEMPORARY';
  if (text.includes('금지') || text.includes('prohibit') || text.includes('과장')) return 'CONTENT_PROHIBITED';
  return 'OTHER';
}

function iso(ms: number | null): string | null {
  return ms === null ? null : new Date(ms).toISOString();
}
