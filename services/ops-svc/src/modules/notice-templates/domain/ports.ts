// 대기실 공지 템플릿 모듈의 포트(F-03-5 OPS-410). 저장소·감사·재인증·현재 사용 여부를 바깥으로 분리한다.
import type { NoticeTemplateApprovalRecord, NoticeTemplateRecord, NoticeTemplateStatus } from './notice-template.js';

/** 도메인은 프레임워크를 모른다. uuidv7이 요구하는 두 시계 함수만 포트로 둔다 */
export interface NoticeTemplateClock {
  now(): number;
  monotonicMs(): number;
}

export interface NoticeTemplateListQuery {
  readonly status?: NoticeTemplateStatus;
  /** 이 자리 뒤(created_at desc, id desc). 커서를 푼 값이다 */
  readonly after?: { readonly createdAtMs: number; readonly id: string };
  readonly limit: number;
}

export interface NoticeTemplateStore {
  /** 같은 templateId가 있으면 NoticeTemplateExistsError를 던진다 */
  insert(record: NoticeTemplateRecord): Promise<void>;
  find(templateId: string): Promise<NoticeTemplateRecord | undefined>;
  /** 만든 계정과 Idempotency-Key로 찾는다(계정별 멱등 범위) */
  findByIdempotency(createdBy: string, idempotencyKey: string): Promise<NoticeTemplateRecord | undefined>;
  list(query: NoticeTemplateListQuery): Promise<readonly NoticeTemplateRecord[]>;
  /** 판(version)이 같을 때만 저장한다. 승인 기록은 같은 트랜잭션에 넣는다 */
  save(next: NoticeTemplateRecord, expectedVersion: number, approval?: NoticeTemplateApprovalRecord): Promise<boolean>;
  approvalsOf(templateId: string): Promise<readonly NoticeTemplateApprovalRecord[]>;
}

/** 같은 templateId가 이미 있다(새 키로 만든 요청). 응용이 409로 바꾼다 */
export class NoticeTemplateExistsError extends Error {
  constructor(readonly templateId: string) {
    super(`이미 있는 공지 템플릿입니다: ${templateId}`);
    this.name = 'NoticeTemplateExistsError';
  }
}

/** 같은 계정·같은 Idempotency-Key의 첫 요청이 아직 커밋 전이다. 응용이 409 idempotency-request-in-progress로 바꾼다 */
export class NoticeTemplateInsertConflictError extends Error {
  constructor(cause?: unknown) {
    super('같은 멱등 키의 요청이 먼저 처리 중입니다', { cause });
    this.name = 'NoticeTemplateInsertConflictError';
  }
}

/** 알림 템플릿(SCR-073)의 상태 변경도 같은 ops 감사 체인에 남긴다. 본문 원문은 넣지 않는다 */
export type NotificationTemplateAuditAction =
  | 'NOTIFICATION_TEMPLATE_REGISTERED'
  | 'NOTIFICATION_TEMPLATE_REVIEWED'
  | 'NOTIFICATION_TEMPLATE_SUBMITTED'
  | 'NOTIFICATION_TEMPLATE_PROVIDER_REFRESHED'
  | 'NOTIFICATION_TEMPLATE_ACTIVATED'
  | 'NOTIFICATION_TEMPLATE_RETIRED';

export interface NoticeTemplateAuditInput {
  readonly action: 'NOTICE_TEMPLATE_CREATED' | 'NOTICE_TEMPLATE_UPDATED' | 'NOTICE_TEMPLATE_APPROVED' | NotificationTemplateAuditAction;
  /** notice_template.id(내부 UUID). 감사 체인의 record_id도 UUID여야 한다 */
  readonly templateId: string;
  readonly slug: string;
  readonly actorId: string;
  readonly role: string;
  readonly version: number;
  readonly reviewedVersion?: number;
  /** 알림 템플릿 활성 때 내려간 옛 판 ID */
  readonly previousTemplateId?: string;
  /** 알림 템플릿 폐기·활성 사유(원문 본문 아님) */
  readonly reason?: string;
  /** 알림 템플릿 긴급 폐기 여부 */
  readonly emergency?: boolean;
  readonly atMs: number;
}

/** 공지 템플릿 만들기·고치기·승인을 불변 감사 기록에 남긴다(openapi 설명 '감사 기록에 남긴다') */
export interface NoticeTemplateAudit {
  record(input: NoticeTemplateAuditInput): Promise<void>;
}

/** 명령 7로 대기실에 지금 걸린 템플릿인가. 고칠 수 없으면 409다(openapi updateOpsNoticeTemplate) */
export interface NoticeTemplateUsage {
  inUse(slug: string): Promise<boolean>;
}

/** commander 승인의 재인증(act APPROVAL, 패스키 포함). identity 재인증 토큰 확인기와 같은 모양이다 */
export interface NoticeTemplateReauth {
  verify(token: string | undefined, o: { readonly sessionId: string; readonly act: 'APPROVAL' }): Promise<{ readonly accountId: string; readonly factors: readonly string[] }>;
}

export interface NoticeTemplateDeps {
  readonly store: NoticeTemplateStore;
  readonly audit: NoticeTemplateAudit;
  readonly reauth: NoticeTemplateReauth;
  readonly clock: NoticeTemplateClock;
  readonly usage?: NoticeTemplateUsage;
}
