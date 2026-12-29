// 알림 템플릿 모듈의 포트(SCR-073, ADR-0391). 저장소·코드 판·제공자·멱등 기록을 바깥으로 분리한다.
// 도메인은 프레임워크를 모르고, 어댑터가 PostgreSQL·메모리·제공자를 맡는다.
import type {
  NotificationTemplateDefinition,
  NotificationTemplateEventRecord,
  NotificationTemplateRecord,
} from './notification-template.js';
import type { NotificationLocale, NotificationStatus, ProviderStatus, RejectReasonCode } from './notification-template.js';
import type { NoticeTemplateAudit } from './ports.js';

export interface NotificationTemplateListQuery {
  readonly kind?: string;
  readonly locale?: NotificationLocale;
  readonly status?: NotificationStatus;
  /** 이 자리 뒤(created_at desc, id desc). 커서를 푼 값이다 */
  readonly after?: { readonly createdAtMs: number; readonly id: string };
  readonly limit: number;
}

/**
 * 활성 전환은 새 판을 ACTIVE로 올리고 옛 ACTIVE를 RETIRED로 내리는 두 쓰기를 같은 트랜잭션에 묶어야 한다.
 * retire가 없으면 next만 저장한다. 기대 상태(expectedStatus)는 동시 상태 전이를 막는 조건이다.
 */
export interface NotificationTemplateRetireWrite {
  readonly record: NotificationTemplateRecord;
  readonly expectedStatus: 'ACTIVE';
  readonly event: NotificationTemplateEventRecord;
}

/** 발송기에 내줄 판과, 장부가 맡은 (kind, locale). 한 번이라도 활성한 적이 있으면 장부가 맡은 것이다(ADR-0660) */
export interface SendableNotificationTemplates {
  readonly templates: readonly NotificationTemplateRecord[];
  readonly managed: readonly { readonly kind: string; readonly locale: NotificationLocale }[];
}

export interface NotificationTemplateStore {
  /** 같은 (kind, locale, version)이 있으면 NotificationTemplateExistsError를 던진다 */
  insert(record: NotificationTemplateRecord, event: NotificationTemplateEventRecord): Promise<void>;
  findById(id: string): Promise<NotificationTemplateRecord | undefined>;
  findByVersion(kind: string, locale: NotificationLocale, version: number): Promise<NotificationTemplateRecord | undefined>;
  /** 같은 (kind, locale)의 지금 ACTIVE 판 */
  activeOf(kind: string, locale: NotificationLocale): Promise<NotificationTemplateRecord | undefined>;
  list(query: NotificationTemplateListQuery): Promise<readonly NotificationTemplateRecord[]>;
  /** 같은 (kind, locale)의 이전 판(작은 version 가운데 가장 큰 것) */
  previousOf(record: NotificationTemplateRecord): Promise<NotificationTemplateRecord | undefined>;
  /** 기대 상태일 때만 저장한다. 사건 기록은 같은 트랜잭션에 넣는다 */
  save(next: NotificationTemplateRecord, expectedStatus: NotificationStatus, events: readonly NotificationTemplateEventRecord[], retire?: NotificationTemplateRetireWrite): Promise<boolean>;
  eventsOf(templateId: string): Promise<readonly NotificationTemplateEventRecord[]>;
  /** 제공자 번호가 있는 ACTIVE와 retiredAfterMs 뒤에 내려온 RETIRED. 긴급 중지(사유 코드 EMERGENCY)로 내린 판은 뺀다 */
  sendable(retiredAfterMs: number): Promise<SendableNotificationTemplates>;
}

/** 같은 (kind, locale, version)이 이미 있다(새 키로 만든 요청). 응용이 409 notification-template-version-exists로 바꾼다 */
export class NotificationTemplateExistsError extends Error {
  constructor(readonly templateCode: string) {
    super(`이미 있는 알림 템플릿 판입니다: ${templateCode}`);
    this.name = 'NotificationTemplateExistsError';
  }
}

/** 코드에 고정된 판을 읽는다. 없으면 422다 */
export interface NotificationTemplateCatalog {
  get(kind: string, locale: NotificationLocale, version: number): NotificationTemplateDefinition | undefined;
}

export interface NotificationTemplateProviderSubmission {
  readonly provider: 'SOLAPI';
  /** 등록했거나 입양한 제공자 ID. 결과를 모르면 null이고, 나중에 상태 새로 고침이 입양한다 */
  readonly providerTemplateId: string | null;
  readonly providerStatus: ProviderStatus;
  /** 제공자가 등록 단계에서 바로 반려했을 때 옮긴 사유 코드. 없으면 OTHER다 */
  readonly rejectReasonCode?: RejectReasonCode | null;
}

export interface NotificationTemplateProviderRefresh {
  readonly providerStatus: ProviderStatus;
  readonly rejectReasonCode: RejectReasonCode | null;
  /** 제공자가 준 자유 글. 감사·사건에는 원문 대신 옮긴 사유 코드만 남긴다 */
  readonly comments: string | null;
  /** 상태 새로 고침이 제공자 목록에서 찾아 입양한 ID. 모르면 비우거나 null이다 */
  readonly providerTemplateId?: string | null;
}

/** 제공자(카카오 심사) 제출·상태 확인. 닿지 못하면 NotificationTemplateProviderUnavailableError를 던진다 */
export interface NotificationTemplateProvider {
  submit(record: NotificationTemplateRecord, def: NotificationTemplateDefinition): Promise<NotificationTemplateProviderSubmission>;
  refresh(record: NotificationTemplateRecord): Promise<NotificationTemplateProviderRefresh>;
}

/** 정합이 제공자에서 ACTIVE 판의 정지·삭제를 발견했을 때 남기는 SEV2 경보(ADR-0391 결정 7) */
export interface NotificationTemplateAlertInput {
  /** 같은 판은 한 건으로 모은다(경보 저장소의 멱등 키) */
  readonly eventKey: string;
  readonly kind: 'NOTIFICATION_TEMPLATE_SUSPENDED';
  readonly severity: 'SEV2';
  readonly source: 'ops-svc';
  readonly reason: string;
  /** 본문 원문·수신자 정보는 넣지 않는다 */
  readonly detail: Record<string, unknown>;
  readonly atMs: number;
}

/** ops_alert 저장소에 경보를 연다. 없으면 경보를 남기지 않는다 */
export interface NotificationTemplateAlerts {
  raise(input: NotificationTemplateAlertInput): Promise<void>;
}

/**
 * 알림 템플릿 지표(ADR-0391 결정 9, notify §4.12.7). 라벨에는 계정·주문·전화번호를 쓰지 않는다.
 * status·reviewAge는 정합 한 바퀴가 현재 장부를 세어 게이지로 내고, 나머지는 사건때마다 카운터를 올린다.
 */
export interface NotificationTemplateSignals {
  /** `kind|locale|status` → 판 수. 정합 한 바퀴마다 지금 장부로 다시 세운다 */
  statusCounts(counts: ReadonlyMap<string, number>): void;
  /** 내부 검토·제공자 심사에서 가장 오래 기다린 판의 나이(시간). 없으면 0 */
  reviewAgeHours(input: { readonly internal: number; readonly provider: number }): void;
  /** 제공자 제출 결과. submitted·approved·rejected·suspended·unknown·error */
  submitted(result: 'submitted' | 'approved' | 'rejected' | 'suspended' | 'unknown' | 'error'): void;
  /** 제공자 반려 사유 코드별 수 */
  rejected(reason: string): void;
  /** 장부와 제공자가 달라 정합이 바로잡은 수 */
  reconcileMismatch(): void;
  /** 검토·제출·활성 때 지금 코드의 해시와 달랐던 수 */
  hashMismatch(): void;
}

export class NotificationTemplateProviderUnavailableError extends Error {
  constructor(cause?: unknown) {
    super('알림 발송기(제공자)에 닿지 못했습니다', cause === undefined ? undefined : { cause });
    this.name = 'NotificationTemplateProviderUnavailableError';
  }
}

export interface NotificationTemplateIdempotencyRecord {
  /** 요청 지문 SHA-256(hex) */
  readonly requestHash: string;
  /** 처음 응답 본문(JSON). 같은 키로 다시 오면 그대로 돌려준다 */
  readonly result: string;
}

/** 만들기·검토·제출·활성·폐기의 Idempotency-Key. 범위는 계정 × 작업 × 키다 */
export interface NotificationTemplateIdempotency {
  find(accountRef: string, operation: string, key: string, nowMs: number): Promise<NotificationTemplateIdempotencyRecord | undefined>;
  remember(accountRef: string, operation: string, key: string, requestHash: string, result: string, nowMs: number): Promise<void>;
}

export interface NotificationTemplateDeps {
  readonly store: NotificationTemplateStore;
  readonly catalog: NotificationTemplateCatalog;
  readonly provider: NotificationTemplateProvider;
  readonly idempotency: NotificationTemplateIdempotency;
  readonly audit: NoticeTemplateAudit;
  readonly clock: { now(): number; monotonicMs(): number };
  /** 없으면 시험·메모리 조립이라 경보를 남기지 않는다 */
  readonly alerts?: NotificationTemplateAlerts;
  /** 없으면 지표를 세지 않는다 */
  readonly signals?: NotificationTemplateSignals;
}
