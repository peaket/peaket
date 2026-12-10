// 표본 후보 원장 배정 스케줄(BOT-080 잔여, FR-049, ADR-0406, docs/features/bot-defense.md §13).
// 오픈 24시간 뒤부터 R2(오픈 + 7일) 전까지의 회차마다 원장을 한 번 만들고 PASSED_SAMPLE·HUMAN_BASELINE 배치를 만든다.
// 사본 행 규칙·배정 시점은 domain/bot-sample.ts에 있고 여기서 다시 내보낸다.
import { REVIEW_R2_DUE_MS, type ReviewKind } from '../domain/bot-review.js';
import { ASSIGN_AFTER_OPEN_MS, isAssignDue } from '../domain/bot-sample.js';
import type { BotReviewSource, BotSampleLedger } from '../domain/ports.js';
import type { AssignBotReviewInput, AssignBotReviewResult } from './assign-samples.js';

export { ASSIGN_AFTER_OPEN_MS, BOT_SAMPLE_TOPICS, isAssignDue, queueCopyOf, verdictCopyOf } from '../domain/bot-sample.js';

export interface DueAssignment {
  readonly reviewKind: ReviewKind;
  readonly batchId: string | null;
  readonly created: boolean;
  readonly sampleCount: number;
  readonly populationCount: number;
}

export interface DueEventResult {
  readonly eventId: string;
  /** 이번 실행이 원장을 만들었는가 */
  readonly built: boolean;
  readonly ledgerRows: number;
  readonly assignments: readonly DueAssignment[];
}

export interface RunDueBotReviewAssignmentsDeps {
  readonly ledger: BotSampleLedger;
  readonly source: BotReviewSource;
  readonly assign: { run(input: AssignBotReviewInput): Promise<AssignBotReviewResult> };
  readonly now: () => number;
}

/**
 * 배정 스케줄 한 번(CronJob `bot-review-assign --due`). 배정 시점 창 안의 회차마다
 * ① 원장을 한 번 만들고 ② PASSED_SAMPLE 배치를, 둘째 묶음 후보가 있으면 HUMAN_BASELINE 배치도 만든다.
 * 두 번 돌려도 원장·배치는 하나다(원장은 build가, 배치는 AssignBotReviewSamples가 막는다).
 */
export class RunDueBotReviewAssignments {
  constructor(private readonly deps: RunDueBotReviewAssignmentsDeps) {}

  async run(): Promise<readonly DueEventResult[]> {
    const now = this.deps.now();
    const opened = await this.deps.ledger.openedEvents({ fromMs: now - REVIEW_R2_DUE_MS + 1, toMs: now - ASSIGN_AFTER_OPEN_MS + 1 });
    const results: DueEventResult[] = [];
    for (const e of [...opened].sort((a, b) => a.openAtMs - b.openAtMs || a.eventId.localeCompare(b.eventId))) {
      if (!isAssignDue(e.openAtMs, now)) continue;
      const ledger = await this.deps.ledger.build(e.eventId);
      if (ledger.rows === 0) {
        results.push({ eventId: e.eventId, built: ledger.built, ledgerRows: 0, assignments: [] });
        continue;
      }
      const assignments: DueAssignment[] = [await this.#assign(e.eventId, 'PASSED_SAMPLE')];
      const shadow = await this.deps.source.population({ eventId: e.eventId, reviewKind: 'HUMAN_BASELINE', bundle: 'SHADOW_CHALLENGED' });
      if (shadow > 0) assignments.push(await this.#assign(e.eventId, 'HUMAN_BASELINE'));
      results.push({ eventId: e.eventId, built: ledger.built, ledgerRows: ledger.rows, assignments });
    }
    return results;
  }

  async #assign(eventId: string, reviewKind: ReviewKind): Promise<DueAssignment> {
    const r = await this.deps.assign.run({ eventId, reviewKind });
    return { reviewKind, batchId: r.batchId, created: r.created, sampleCount: r.sampleCount, populationCount: r.populationCount };
  }
}
