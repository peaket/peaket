// 취소 남용 표시의 사람 확인 예매 제한·소명 풀기 도메인(F-06-4 남은 몫 2026-12-04, GAT-310, R-T13, ADR-0422 결정 4, FR-061, POL-038 ⑤).
// 정본: docs/features/transfer-refund.md §3.2 '예매 제한(남용)' 행(요청 시스템 표시, 승인 cs_lead 확인, 소명 기한 1일 이상), §7.1 '남용 표시' 행,
// ADR-0422 결정 4(확인·풀기는 시스템이 만드는 승인 업무 BOOKING_RESTRICTION, 제한 30일·소명 기한 실행 + 3일 [가정], 사유 ABUSE).
// 순수 값과 포트만 둔다. 시계·난수를 쓰지 않는다.
import { createHash } from 'node:crypto';
import type { FraudApprovalStatus } from './fraud-action.js';
import type { RestrictionRowOfApproval } from './ports.js';

/** 사람 확인 남용 제한의 사유 코드(booking_restriction.reason_code, ops 0060) */
export const ABUSE_RESTRICTION_REASON_CODE = 'ABUSE';
/** 남용 제한 기간: 실행 + 30일 [가정](ADR-0422 결정 4) */
export const ABUSE_RESTRICTION_DAYS = 30;
/** 소명 기한: 실행 + 3일 [가정](정본 '1일 이상', POL-046 ③과 같은 값) */
export const ABUSE_APPEAL_DAYS = 3;
/** 확인·풀기 승인 업무 만료: 요청 + 5영업일 [가정](POL-038 공통) */
export const ABUSE_APPROVAL_BUSINESS_DAYS = 5;
/** 시스템이 만든 승인 업무의 요청자(시스템 행위자 가명 참조, ADR-0340 결정 8과 같은 값) */
export const SYSTEM_REQUESTER = '00000000-0000-0000-0000-000000000000';
/** 이미 제한 중인 계정의 표시를 시스템이 닫을 때의 결과 메모(ADR-0422 결정 4) */
export const ALREADY_RESTRICTED_NOTE = '이미 예매 제한 중이라 확인 요청을 만들지 않음';

/** BOOKING_RESTRICTION 승인 업무의 세 갈래: ABUSE_FLAG 걸기 확인(대상 = 남용 표시 건 ID), APPEAL 소명 풀기(대상 = 소명 ID), DIRECT_LIFT CS 책임자가 스스로 풀기(대상 = 제한 ID, ADR-0679) */
export type BookingRestrictionReason = 'ABUSE_FLAG' | 'APPEAL' | 'DIRECT_LIFT';

/** approval_request kind BOOKING_RESTRICTION 한 행(docs/data.md approval_request) */
export interface BookingRestrictionApproval {
  readonly approvalId: string;
  readonly reasonCode: BookingRestrictionReason;
  readonly targetRef: string;
  /** 제한을 걸거나 풀 계정(응답·로그에 싣지 않는다) */
  readonly targetAccountId: string;
  readonly reasonText: string;
  readonly requestedBy: string;
  /** 요청자 역할. 시스템 표시·소명이면 system, 사람이 현장 확인 건에서 넘겼으면 그 사람의 역할(ADR-0532) */
  readonly requesterRole: string;
  readonly status: FraudApprovalStatus;
  readonly dueAtMs: number;
  readonly executionDueAtMs: number | null;
  readonly approverId: string | null;
  readonly closeReason: string | null;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
  readonly version: number;
}

/** BOOKING_RESTRICTION 승인 업무 저장소(ops approval_request, ADR-0422 결정 4) */
export interface BookingRestrictionApprovalStore {
  /** 넣는다. 같은 승인 ID(같은 갈래·대상)가 이미 있으면 그대로 두고 false. tx는 부르는 쪽의 DB 트랜잭션이다(메모리판은 쓰지 않는다) */
  insert(r: BookingRestrictionApproval, tx?: unknown): Promise<boolean>;
  get(approvalId: string): Promise<BookingRestrictionApproval | null>;
  /** requesterId를 주면 그 계정이 요청한 업무만 */
  list(q: { status?: readonly string[]; requesterId?: string; limit: number }): Promise<BookingRestrictionApproval[]>;
  /** from 상태일 때만 바꾸고 판을 1 올린다(비교 뒤 바꾸기). approverId·reason이 있으면 승인 표를 남긴다 */
  setStatus(i: {
    approvalId: string;
    status: FraudApprovalStatus;
    from: readonly FraudApprovalStatus[];
    approverId?: string;
    reason?: string | null;
    closeReason?: string | null;
    executionDueAtMs?: number | null;
    nowMs: number;
  }): Promise<boolean>;
  /** 두 곳 반영을 기다리는 승인(EXECUTING·처리 기한 있음)을 처리 기한·ID 차례로 limit개 */
  waitingExecutions(limit: number): Promise<BookingRestrictionApproval[]>;
}

/** 남용 제한·소명이 닿는 CS 처리함(남용 표시 건·소명 건) */
export interface AbuseCasePort {
  find(caseId: string): Promise<{ readonly caseId: string; readonly status: string; readonly targetRef: string } | undefined>;
  findOpen(kind: 'APPEAL', targetRef: string): Promise<{ readonly caseId: string } | undefined>;
  resolveAsSystem(caseId: string, resultNote: string, nowMs: number): Promise<unknown>;
}

/** 남용 제한 행 저장소(booking_restriction, ops 0060 사유 ABUSE). FraudRestrictionRows를 구현한 저장소가 함께 구현한다 */
export interface AbuseRestrictionRows {
  /**
   * 사유 ABUSE 행(판 = 계정의 가장 큰 판 + 1)과 보낼 사본 둘을 계정 잠금 안 한 트랜잭션에 쓴다. 같은 잠금 안에서 그 계정에 끝나지 않은 ACTIVE 행(끝 > 지금, 사유 무관)이
   * 있으면 쓰지 않고 undefined다(ADR-0422 결정 4·7)
   */
  restrictAbuse(i: { accountId: string; restrictionId: string; startsAtMs: number; endsAtMs: number; appealDueAtMs: number; confirmedBy: string; approvalId: string; nowMs: number }): Promise<RestrictionRowOfApproval | undefined>;
  /** 계정 잠금 안에서 ACTIVE 행을 LIFTED(판 = 계정의 가장 큰 판 + 1)로 바꾸고 계정 사본(효력 제한, 없으면 이 행의 LIFTED)을 보낼 사본 둘에 넣는다. ACTIVE가 아니면 undefined */
  liftRestriction(i: { restrictionId: string; approvalId: string; nowMs: number }): Promise<RestrictionRowOfApproval | undefined>;
  restrictionOf(restrictionId: string): Promise<RestrictionRowOfApproval | undefined>;
  /** 그 계정의 끝나지 않은 ACTIVE 제한(사유 무관) */
  activeOfAccount(accountId: string, nowMs: number): Promise<readonly RestrictionRowOfApproval[]>;
}

/** 제한 중인 계정 목록의 한 줄(SCR-045 [예매 제한], ADR-0679) */
export interface ActiveRestrictionRow {
  readonly restrictionId: string;
  readonly accountId: string;
  readonly reasonCode: string;
  readonly startsAtMs: number;
  readonly endsAtMs: number;
  readonly appealDueAtMs: number;
}

export type ActiveRestrictionPosition = Pick<ActiveRestrictionRow, 'startsAtMs' | 'restrictionId'>;

export interface ActiveRestrictionReader {
  /** 끝나지 않은 ACTIVE 제한. 최근에 건 것부터 after 뒤의 것을 limit줄까지 */
  activeRestrictions(q: { nowMs: number; after?: ActiveRestrictionPosition; limit: number }): Promise<readonly ActiveRestrictionRow[]>;
}

/** 갈래·대상이 정하는 승인 ID(`booking-restriction:{갈래}:{대상}`의 SHA-256 앞 16바이트). 같은 건·같은 소명에 승인 업무가 둘 생기지 않는다 */
export function bookingRestrictionApprovalId(reason: BookingRestrictionReason, targetRef: string): string {
  const h = createHash('sha256').update(`booking-restriction:${reason}:${targetRef}`).digest('hex').slice(0, 32);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}
