// 파트너 긴급 공지 모듈의 포트(F-03-5 OPS-410). 저장소·감사·회차 실재 확인을 바깥으로 분리한다.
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
}
