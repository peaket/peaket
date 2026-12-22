// 파트너 긴급 공지 모듈의 포트(F-03-5 OPS-410). 저장소·감사·회차 실재 확인·core-svc로 넘기기를 바깥으로 분리한다.
import type { PartnerNoticeChannel, PartnerNoticePhase, PartnerNoticeRecord, PartnerNoticeTarget } from './partner-notice.js';

/** 도메인은 프레임워크를 모른다. uuidv7이 요구하는 두 시계 함수만 포트로 둔다 */
export interface PartnerNoticeClock {
  now(): number;
  monotonicMs(): number;
}

export interface PartnerNoticeListQuery {
  readonly eventId?: string;
  /** 이 자리 뒤(sent_at desc, id desc). 커서를 푼 값이다 */
  readonly after?: { readonly sentAtMs: number; readonly id: string };
  readonly limit: number;
}

export interface PartnerNoticeStore {
  insert(record: PartnerNoticeRecord): Promise<void>;
  /** 보낸 계정과 Idempotency-Key로 찾는다(계정별 멱등 범위) */
  findByIdempotency(sentBy: string, idempotencyKey: string): Promise<PartnerNoticeRecord | undefined>;
  list(query: PartnerNoticeListQuery): Promise<readonly PartnerNoticeRecord[]>;
  /** 보내는 중이고 다음 볼 시각이 지난(또는 빈) 공지를 limit건 잡아 다음 볼 시각을 지금 + retryAfterMs로 미룬다. 파드 여럿이 함께 돌려도 한 공지는 한쪽만 잡는다 */
  claimUndelivered(nowMs: number, limit: number, retryAfterMs: number): Promise<readonly PartnerNoticeRecord[]>;
  /** core가 받았다고 답한 뒤에만 부른다. 답이 늦어 그 사이 끝난 공지도 전달됨으로 바로잡는다 */
  markDelivered(noticeId: string, recipientCount: number): Promise<void>;
  /** 아직 보내는 중인 공지만 끝낸다 */
  markNotDelivered(noticeId: string): Promise<void>;
  /** 아직 보내는 중인 공지의 다음 볼 시각을 미룬다 */
  deferDelivery(noticeId: string, untilMs: number): Promise<void>;
}

/** 공지를 core-svc로 넘기고 받은 판매자 수를 준다. 받았다는 답이 아니면 던진다(4xx는 PartnerNoticeRejected) */
export interface PartnerNoticeSender {
  send(notice: PartnerNoticeRecord): Promise<number>;
}

/** core가 공지를 4xx로 거절했다. 상태 코드만 싣는다 */
export class PartnerNoticeRejected extends Error {
  constructor(readonly status: number) {
    super(`core-svc가 긴급 공지를 받지 않았다(status ${status})`);
    this.name = 'PartnerNoticeRejected';
  }
}

/** 같은 계정·같은 Idempotency-Key의 첫 요청이 아직 커밋 전이다. 응용이 409 idempotency-request-in-progress로 바꾼다 */
export class PartnerNoticeInsertConflictError extends Error {
  constructor(cause?: unknown) {
    super('같은 멱등 키의 요청이 먼저 처리 중입니다', { cause });
    this.name = 'PartnerNoticeInsertConflictError';
  }
}

export interface PartnerNoticeAuditInput {
  readonly noticeId: string;
  readonly actorId: string;
  readonly role: string;
  readonly targetKind: PartnerNoticeTarget;
  readonly eventId: string | null;
  readonly phase: PartnerNoticePhase;
  readonly channels: readonly PartnerNoticeChannel[];
  readonly atMs: number;
}

/** 파트너 긴급 공지 접수를 불변 감사 기록에 남긴다(openapi 설명 '감사 기록') */
export interface PartnerNoticeAudit {
  record(input: PartnerNoticeAuditInput): Promise<void>;
}

/**
 * 회차 실재 확인(core 판매 설정, EventOwnerLookup과 같은 모양). 없는 회차는 undefined다.
 * 없으면 회차 검사를 건너뛴다(시험·local 조립).
 */
export interface PartnerNoticeEventLookup {
  find(eventId: string): Promise<{ readonly promoterId: string } | undefined>;
}

export interface PartnerNoticeDeps {
  readonly store: PartnerNoticeStore;
  readonly audit: PartnerNoticeAudit;
  readonly clock: PartnerNoticeClock;
  readonly events?: PartnerNoticeEventLookup;
  /** 공지를 core-svc로 넘기는 부품. 없으면(core 주소가 없는 local·ci) 넘기지 않는다 */
  readonly sender?: PartnerNoticeSender;
  /** 지표 ops_partner_notice_delivery_failures_total */
  readonly deliveryFailures?: { inc(): void };
  readonly log?: { warn(obj: object, msg: string): void; error(obj: object, msg: string): void };
}
