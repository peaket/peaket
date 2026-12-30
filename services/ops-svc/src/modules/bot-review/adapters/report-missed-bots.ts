// 공연 리포트의 봇 회고가 읽는 표본 검토 결과(FR-049, docs/features/analytics.md §8.2 7번). 놓친 봇은 통과한 세션의 표본에서 추정한다.
// 표본 원장은 부르지 않는다. 행동 신호의 보존이 끝난 뒤에도 판정 수는 남아 있다.
import { interimOf } from '../domain/bot-review.js';
import type { BotReviewStore } from '../domain/ports.js';

export interface MissedBotEstimate {
  readonly reviewedCount: number;
  readonly targetCount: number;
  readonly missedBotRate?: number;
  readonly ci95Low?: number;
  readonly ci95High?: number;
}

export class ReportMissedBots {
  constructor(private readonly store: Pick<BotReviewStore, 'findBatch' | 'countJudgements'>) {}

  async missedBots(eventId: string): Promise<MissedBotEstimate | undefined> {
    const batch = await this.store.findBatch(eventId.toLowerCase(), 'PASSED_SAMPLE');
    if (!batch) return undefined;
    const counts = await this.store.countJudgements(batch.batchId);
    return { reviewedCount: counts.human + counts.bot + counts.undecided, targetCount: batch.targetCount, ...interimOf(counts) };
  }
}
