// 계정 병합 확인(CheckAccountMerge)의 ticket-svc 판정 규칙과 읽기 포트(docs/features/identity.md §2.1 '계정 병합의 첫 구현', POL-034, I-T31).
// 계약: docs/api/proto/peaket/ticket/v1/ticket.proto AccountMergeCheckService. 판정 규칙의 자리는 계획 docs/review/plans/F-05-11-merge.md §3.
// - ABSORBED_HAS_TICKETS: 보유자나 결제자가 흡수 계정인 표(상태 무관). 흡수 계정은 본인확인 전이라 표가 없어야 한다(불변식).
// - TICKET_IN_ENTRY_WINDOW: 보유자가 두 계정 가운데 하나이고 끝난 상태(REFUNDED·VOIDED)가 아니며 입장 동결 중인 회차(ADR-0051 결정 10).
//   동결 판정은 양도·돌려주기와 같은 ownershipFrozen 하나를 쓴다(마감을 모를 때의 대체값도 그쪽에만 있다).
import type { EventTimes } from './entry-time.js';
import type { TicketStatus } from './ticket.js';
import { ownershipFrozen } from './transfer.js';

export type MergeBlockReason = 'ABSORBED_HAS_TICKETS' | 'TICKET_IN_ENTRY_WINDOW';

export interface MergeBlock {
  readonly reason: MergeBlockReason;
  /** 그 사유가 걸린 계정(대표나 흡수) */
  readonly accountId: string;
  /** ABSORBED_HAS_TICKETS면 티켓 ID, TICKET_IN_ENTRY_WINDOW면 회차 ID */
  readonly refId: string;
}

/** 입장 창 후보: 보유자·회차마다 한 줄. 시각은 event_entry_time(없으면 ticket.event_starts_at), 모르는 시각은 비운다. 마감은 entry_close.closed_at(없으면 생략) */
export interface MergeEntryCandidate extends EventTimes {
  readonly accountId: string;
  readonly eventId: string;
  readonly entryClosesAtMs?: number;
}

/**
 * 입장 창에서 세지 않는 끝 상태. 다시 바뀌지 않는 둘만 뺀다: CANCEL_REQUESTED(입장 기록 대조 대기)·FLAGGED(CS 판단 대기)는
 * 아직 입장 키와 얽혀 있어 센다(양도용 ENDED_STATUSES와 다르다, 계획 §3 2)
 */
export const MERGE_WINDOW_EXCLUDED_STATUSES: ReadonlySet<TicketStatus> = new Set<TicketStatus>(['REFUNDED', 'VOIDED']);

/** 사유마다 돌려주는 블록 수 상한 [가정](계획 §3 5). identity는 사유가 있는지만 쓴다 */
export const MERGE_BLOCKS_PER_REASON_MAX = 100;

/** 읽기 포트(메모리·Drizzle 둘이 같은 계약을 통과한다, test/account-merge-reads-contract.ts) */
export interface AccountMergeReads {
  /** 보유자나 결제자가 accountId인 티켓 ID. 상태 무관, 겹침 없이 오름차순, limit개까지 */
  absorbedTicketIds(i: { readonly accountId: string; readonly limit: number }): Promise<readonly string[]>;
  /**
   * 보유자가 accountIds 가운데 하나, 상태가 MERGE_WINDOW_EXCLUDED_STATUSES 밖, 소유권 동결 시작(ownershipFreezeAtMs, 시각을 모르면 늘 지난 것) ≤ nowMs,
   * entry_close 행이 없거나 closed_at > nowMs이거나 closed_at이 동결 시작보다 이른(연기 전 날짜의 마감) (보유자, 회차) 후보. 마감을 모를 때의 대체값은 여기서 적용하지 않는다(ownershipFrozen 몫)
   */
  entryCandidates(i: { readonly accountIds: readonly string[]; readonly nowMs: number }): Promise<readonly MergeEntryCandidate[]>;
}

/** 소문자 UUID 글자 순(PostgreSQL uuid 정렬과 같다) */
const byId = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * 두 읽기 결과를 막는 사유 목록으로 묶는다. 순서: ABSORBED_HAS_TICKETS 전부(티켓 ID 오름차순) →
 * TICKET_IN_ENTRY_WINDOW(대표 계정 먼저, 그다음 흡수 계정, 계정 안에서는 회차 ID 오름차순). 사유마다 상한까지 자른다.
 */
export function mergeBlocksOf(i: {
  readonly primaryAccountId: string;
  readonly absorbedAccountId: string;
  readonly absorbedTicketIds: readonly string[];
  readonly entryCandidates: readonly MergeEntryCandidate[];
  readonly nowMs: number;
}): MergeBlock[] {
  const absorbed: MergeBlock[] = [...new Set(i.absorbedTicketIds)]
    .sort(byId)
    .slice(0, MERGE_BLOCKS_PER_REASON_MAX)
    .map((ticketId) => ({ reason: 'ABSORBED_HAS_TICKETS', accountId: i.absorbedAccountId, refId: ticketId }));

  // 계정 순서는 ID가 아니라 역할(대표 → 흡수)로 정한다
  const accountOrder = [i.primaryAccountId, i.absorbedAccountId];
  const window: MergeBlock[] = [];
  for (const accountId of accountOrder) {
    const events = new Set<string>();
    for (const c of i.entryCandidates) {
      if (c.accountId === accountId && ownershipFrozen(c, c.entryClosesAtMs, i.nowMs)) events.add(c.eventId);
    }
    for (const eventId of [...events].sort(byId)) window.push({ reason: 'TICKET_IN_ENTRY_WINDOW', accountId, refId: eventId });
  }
  return [...absorbed, ...window.slice(0, MERGE_BLOCKS_PER_REASON_MAX)];
}
