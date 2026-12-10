// 계정 병합 확인 유스케이스(I-T31, docs/features/identity.md §2.1 '계정 병합의 첫 구현'). 부르는 쪽은 identity-svc뿐이다.
// 지금 시각을 한 번 읽어 두 판정에 같이 쓰고, 두 읽기는 트랜잭션 없이 함께 부른다(identity가 확정 직전에 다시 부른다, ADR-0148 결정 6).
// 읽기 실패는 삼키지 않고 그대로 던진다(모르면 막는 쪽, ADR-0148 결정 4).
import type { Clock } from '@peaket/platform';
import { type AccountMergeReads, MERGE_BLOCKS_PER_REASON_MAX, type MergeBlock, mergeBlocksOf } from '../domain/account-merge.js';

export interface AccountMergeCheckDeps {
  readonly reads: AccountMergeReads;
  readonly clock: Clock;
}

export class AccountMergeCheck {
  constructor(private readonly d: AccountMergeCheckDeps) {}

  /** 입력은 받는 층이 검사·소문자화한 UUID다 */
  async check(i: { readonly primaryAccountId: string; readonly absorbedAccountId: string }): Promise<readonly MergeBlock[]> {
    const nowMs = this.d.clock.now();
    const [absorbedTicketIds, entryCandidates] = await Promise.all([
      this.d.reads.absorbedTicketIds({ accountId: i.absorbedAccountId, limit: MERGE_BLOCKS_PER_REASON_MAX }),
      this.d.reads.entryCandidates({ accountIds: [i.primaryAccountId, i.absorbedAccountId], nowMs }),
    ]);
    return mergeBlocksOf({ primaryAccountId: i.primaryAccountId, absorbedAccountId: i.absorbedAccountId, absorbedTicketIds, entryCandidates, nowMs });
  }
}
