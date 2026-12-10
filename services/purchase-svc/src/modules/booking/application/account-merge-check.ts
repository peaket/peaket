// 계정 병합 확인 유스케이스(I-T31, docs/features/identity.md §2.1 '계정 병합의 첫 구현'). 부르는 쪽은 identity-svc뿐이다.
// 지금 시각을 한 번 읽어 모든 판정에 같이 쓴다. DB 읽기는 함께 보내지 않고 차례로 부른다: 핫패스 풀을 함께 쓰므로 한 호출이 연결을 여럿 잡지 않게 한다
// (ticket 묶음 IR-06). 계정 묶음 읽기와 세션 저장소 읽기는 그 뒤에 하고, 세션 읽기는 후보 세션마다 한 번이다(좌석 Redis라 함께 보낸다).
// 읽기 실패는 삼키지 않고 그대로 던진다(모르면 막는 쪽, ADR-0148 결정 4). identity가 확정 직전에 다시 부른다(ADR-0148 결정 6).
import type { Clock } from '@peaket/platform';
import {
  type AccountMergeReads,
  MERGE_BLOCKS_PER_REASON_MAX,
  MERGE_LEDGER_WINDOW_MS,
  type MergeBlock,
  mergeBlocksOf,
  mergeSessionAlive,
  type MergeSessionCandidate,
  type MergeSessionReads,
} from '../domain/account-merge.js';
import type { MergedAccounts } from '../domain/ports.js';

export interface AccountMergeCheckDeps {
  readonly reads: AccountMergeReads;
  readonly sessions: MergeSessionReads;
  readonly accounts: MergedAccounts;
  readonly clock: Clock;
  /** 홀드 1회 연장 길이(inventory HOLD_EXTENSION_MS). 원장이 연장을 적지 않아 판정에 더한다 */
  readonly holdExtensionMs: number;
}

export interface AccountMergeCheckResult {
  readonly blocks: readonly MergeBlock[];
  /** 흡수 계정의 계정 묶음 주문 가운데 '내 주문'에 보이는 것의 수(대표 계정의 내 주문에 함께 보일 것) */
  readonly absorbedOrders: number;
}

export class AccountMergeCheck {
  constructor(private readonly d: AccountMergeCheckDeps) {}

  /** 입력은 받는 층이 검사·소문자화한 UUID다 */
  async check(i: { readonly primaryAccountId: string; readonly absorbedAccountId: string }): Promise<AccountMergeCheckResult> {
    const nowMs = this.d.clock.now();
    const window = { accountIds: [i.primaryAccountId, i.absorbedAccountId], sinceMs: nowMs - MERGE_LEDGER_WINDOW_MS };
    const heldHolds = await this.d.reads.heldHolds(window);
    const candidates = await this.d.reads.sessionCandidates(window);
    // 상한은 두 계정 합계라 계정마다 상한만큼 읽으면 충분하다
    const primaryOrders = await this.d.reads.pendingOrders({ accountId: i.primaryAccountId, limit: MERGE_BLOCKS_PER_REASON_MAX });
    const absorbedOrders = await this.d.reads.pendingOrders({ accountId: i.absorbedAccountId, limit: MERGE_BLOCKS_PER_REASON_MAX });
    // '내 주문'과 같은 기준: 흡수 계정에 앞서 합쳐진 계정의 주문도 함께 옮겨 보인다
    const absorbedGroup = await this.d.accounts.accountIdsOf(i.absorbedAccountId);
    const absorbedVisible = await this.d.reads.visibleOrderCount({ accountIds: absorbedGroup });
    const aliveSessions = await this.aliveOf(candidates, nowMs);
    const blocks = mergeBlocksOf({
      primaryAccountId: i.primaryAccountId,
      absorbedAccountId: i.absorbedAccountId,
      heldHolds,
      aliveSessions,
      pendingOrders: [...primaryOrders, ...absorbedOrders],
      nowMs,
      holdExtensionMs: this.d.holdExtensionMs,
    });
    return { blocks, absorbedOrders: absorbedVisible };
  }

  /** 후보 가운데 좌석 Redis에 살아 있는 세션. 같은 세션 ID는 한 번만 읽는다 */
  private async aliveOf(candidates: readonly MergeSessionCandidate[], nowMs: number): Promise<MergeSessionCandidate[]> {
    const sessionIds = [...new Set(candidates.map((c) => c.sessionId))];
    if (sessionIds.length === 0) return [];
    const states = await Promise.all(sessionIds.map(async (id) => [id, await this.d.sessions.read(id)] as const));
    const stateOf = new Map(states);
    return candidates.filter((c) => mergeSessionAlive(c, stateOf.get(c.sessionId), nowMs));
  }
}
