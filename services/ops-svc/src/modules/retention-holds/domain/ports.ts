import type { AuditRecord } from '../../audit/index.js';
import type { RetentionHoldReason, RetentionHoldRecord, RetentionHoldStatus, RetentionHoldTargetKind } from './retention-hold.js';

export type RetentionTargetState = 'NOT_FOUND' | 'ERASED' | 'PRESENT' | 'SEPARATED';

/** 표시를 가진 쪽(ORDER는 purchase-svc, MERCH_ORDER·APPEAL은 core-svc, ENTRY_RECORD는 ticket-svc, DATA_REQUEST·NOTICE는 ops-svc의 법정 기록). 닿지 못하면 던진다 */
export interface RetentionTargets {
  find(kind: RetentionHoldTargetKind, ref: string): Promise<{ readonly state: RetentionTargetState; readonly targetId: string | null }>;
  /** 걸거나(사유) 푼다(null). 같은 값을 다시 보내도 같다 */
  set(kind: RetentionHoldTargetKind, targetId: string, hold: RetentionHoldReason | null): Promise<RetentionTargetState>;
}

export interface RetentionHoldQuery {
  readonly statuses: readonly RetentionHoldStatus[];
  readonly targetKind?: RetentionHoldTargetKind;
  readonly targetId?: string;
  readonly cursor?: string;
  readonly limit: number;
}

export interface RetentionHoldStore {
  /** 행과 감사 기록을 한 트랜잭션에 쓴다. 같은 기록에 열린 표시가 있으면 'exists' */
  insert(h: RetentionHoldRecord, idempotencyKey: string, requestHash: string, audit: AuditRecord): Promise<'inserted' | 'exists'>;
  findByIdempotency(createdBy: string, idempotencyKey: string): Promise<{ readonly hold: RetentionHoldRecord; readonly requestHash: string } | undefined>;
  find(holdId: string): Promise<RetentionHoldRecord | undefined>;
  /** 판이 맞을 때만 바꾼다. 감사 기록이 있으면 같은 트랜잭션에 쓴다 */
  update(next: RetentionHoldRecord, expectedVersion: number, audit?: AuditRecord): Promise<boolean>;
  /** 최근에 건 것부터 */
  list(q: RetentionHoldQuery): Promise<{ readonly items: readonly RetentionHoldRecord[]; readonly nextCursor: string | null }>;
}

export interface RetentionHoldAlerts {
  handle(i: { readonly eventKey: string; readonly kind: string; readonly severity: 'SEV1' | 'SEV2' | 'SEV3'; readonly source: string; readonly reason: string; readonly detail?: Record<string, unknown> }): Promise<unknown>;
  resolve(i: { readonly eventKey: string; readonly kind: string; readonly reason: string }): Promise<unknown>;
}
