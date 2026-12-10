// OPS-190 60초 스위퍼(ADR-0398). 진행 중인 회차마다 잠금을 잡은 파드 하나가
// ① 판매 종료·매진으로 남은 대기를 끝내고 ② serving이 지난 대기의 15분 만료를 처리한다.
// 스위퍼가 중간에 죽으면 잠금이 만료된 뒤 다른 파드가 이어서 한다. 이미 낸 사건은 eventKey로 소비자가 지운다.
import type { Clock } from '@peaket/platform';
import { TURN_GRACE_MS } from './modules/admission/index.js';
import { keepUntilOf, saleEndOf, type EventSchedules } from './modules/entry/index.js';
import type { WithdrawnKeys } from './modules/entry/index.js';
import type { QueueEntryLedger, QueueEntryRecorder } from './modules/entry-record/index.js';
import type { SaleStates } from './modules/sale/index.js';

export const QUEUE_ENTRY_SWEEP_EVERY_MS = 60_000;
/** 잠금은 다음 주기보다 조금 짧게 잡아 죽은 파드의 잠금이 오래 남지 않게 한다 */
export const QUEUE_ENTRY_SWEEP_LOCK_MS = 55_000;

export interface QueueEntrySweeperDeps {
  readonly ledger: QueueEntryLedger;
  readonly recorder: QueueEntryRecorder;
  readonly events: Pick<WithdrawnKeys, 'activeEvents'>;
  readonly schedules: EventSchedules;
  readonly sales: Pick<SaleStates, 'current'>;
  readonly clock: Clock;
  readonly graceMs?: number;
  readonly everyMs?: number;
  readonly lockMs?: number;
  readonly logger?: { warn(obj: object, msg?: string): void };
}

export interface QueueEntrySweepResult {
  readonly events: number;
  readonly ended: number;
}

export class QueueEntrySweeper {
  #timer: NodeJS.Timeout | undefined;

  constructor(private readonly d: QueueEntrySweeperDeps) {}

  async run(): Promise<QueueEntrySweepResult> {
    const now = this.d.clock.now();
    const eventIds = await this.d.events.activeEvents(now);
    let ended = 0;
    for (const eventId of eventIds) {
      try {
        if (!(await this.d.ledger.lock(eventId, this.d.lockMs ?? QUEUE_ENTRY_SWEEP_LOCK_MS))) continue;
        const schedule = await this.d.schedules.get(eventId);
        if (!schedule) continue;
        const sale = await this.d.sales.current(eventId);
        const saleEnded = now >= saleEndOf(schedule) || sale?.state === 'ENDED';
        const soldOutLastNumber = sale?.state === 'SOLD_OUT' ? await this.d.ledger.soldOutLastSeq(eventId) : undefined;
        const serving = await this.d.ledger.serving(eventId);
        ended += await this.d.recorder.sweep(eventId, {
          nowMs: now,
          graceMs: this.d.graceMs ?? TURN_GRACE_MS,
          serving,
          saleEnded,
          ...(soldOutLastNumber !== undefined ? { soldOutLastNumber } : {}),
          expireAtMs: keepUntilOf(schedule),
        });
      } catch (err) {
        this.d.logger?.warn({ eventId, err: err instanceof Error ? err.message : String(err) }, 'QueueEntryRecord 스위퍼가 회차를 건너뛰었다');
      }
    }
    return { events: eventIds.length, ended };
  }

  start(): void {
    if (this.#timer) return;
    this.#timer = setInterval(() => {
      void this.run().catch((err: unknown) => this.d.logger?.warn({ err: err instanceof Error ? err.message : String(err) }, 'QueueEntryRecord 스위퍼 실패'));
    }, this.d.everyMs ?? QUEUE_ENTRY_SWEEP_EVERY_MS);
    this.#timer.unref?.();
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = undefined;
  }
}
