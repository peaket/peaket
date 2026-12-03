// 표본 후보 원장 사본 적재 싱크(BOT-080 잔여, FR-049, ADR-0406). 묶음 소비자(runBatchWorker)가 묶음마다 부른다.
// 판정 사건·대기 기록 사건을 사본 표 행으로 바꿔 표마다 INSERT 한 번으로 쓴다. 모두 성공해야 돌아가고,
// 그 뒤 실행기가 오프셋을 커밋한다. 같은 묶음을 다시 받아도 묶음 표시(dedupToken)와 ReplacingMergeTree로 늘지 않는다.
import type { BatchSink, ClosedBatch } from '@peaket/platform';
import { queueCopyOf, verdictCopyOf } from '../domain/bot-sample.js';
import type { BotSampleLedger, BotSampleQueueRow, BotSampleVerdictRow } from '../domain/ports.js';

/** 실행기가 넘기는 값: 레코드 이름 마지막 조각과 읽은 값 */
export interface DecodedBotSampleEvent {
  readonly record: string;
  readonly value: Readonly<Record<string, unknown>>;
}

export interface BotSampleSinkSignals {
  loaded(table: 'verdict' | 'queue', n: number): void;
  skipped(n: number): void;
}

export class BotSampleSink implements BatchSink<DecodedBotSampleEvent> {
  readonly table = 'trust.bot_sample';

  constructor(private readonly o: { readonly ledger: Pick<BotSampleLedger, 'insertVerdicts' | 'insertQueue'>; readonly signals?: BotSampleSinkSignals }) {}

  async write(batch: ClosedBatch<DecodedBotSampleEvent>): Promise<void> {
    const verdicts: BotSampleVerdictRow[] = [];
    const queue: BotSampleQueueRow[] = [];
    let skipped = 0;
    for (const r of batch.records) {
      if (r.value.record === 'TrustVerdict') {
        const row = verdictCopyOf(r.value.value);
        if (row) verdicts.push(row);
        else skipped++;
      } else if (r.value.record === 'QueueEntryRecord') {
        const row = queueCopyOf(r.value.value);
        if (row) queue.push(row);
        else skipped++;
      } else {
        // 같은 토픽의 다른 레코드(심장 박동·1초 대기 집계 등)는 싣지 않는다
        skipped++;
      }
    }
    if (verdicts.length) {
      await this.o.ledger.insertVerdicts(verdicts, `${batch.dedupToken}:verdict`);
      this.o.signals?.loaded('verdict', verdicts.length);
    }
    if (queue.length) {
      await this.o.ledger.insertQueue(queue, `${batch.dedupToken}:queue`);
      this.o.signals?.loaded('queue', queue.length);
    }
    if (skipped) this.o.signals?.skipped(skipped);
  }
}
