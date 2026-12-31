// 부정 예매 회차 기록의 보존 끝 파기(나눠 두면 공연일 + 1년, 아니면 + 30일, docs/data.md §6, ADR-0668, FR-044).
// 회차 일정이 core-svc에 있어 릴레이의 정비 일이 아니라 ops-svc 프로세스가 돈다. 1시간 [가정]마다 보고, 파드가 여럿이어도 같은 문장이라 겹쳐도 된다.
// 일정을 읽지 못한 회차는 지우지 않고 그 바퀴를 실패로 둔다. 26시간 넘게 끝까지 돈 바퀴가 없으면 fraud_event_retention_stale 경보가 울린다.
import { Gauge, type Registry } from '@prometheus-io/client';
import type { Clock, PlatformLogger } from '@peaket/platform';
import type { FraudRetention } from '../modules/investigations/index.js';
import type { SaleScheduleSource } from '../modules/readiness/index.js';

export const FRAUD_EVENT_RETENTION_INTERVAL_MS = 3_600_000;
/** 한 트랜잭션에서 목록을 지우는 시험 수 [가정] */
const TRIAL_LISTS_PER_ROUND = 100;

export class FraudEventRetentionJob {
  readonly #lastSuccess: Gauge;
  #timer: ReturnType<typeof setInterval> | undefined;
  #running = false;

  constructor(
    private readonly d: {
      store: Pick<FraudRetention, 'eventsWithRecords' | 'purgeEvents' | 'purgeTrialLists'>;
      schedule: Pick<SaleScheduleSource, 'get'>;
      /** 판매 끝부터 회차 기록을 두는 기간. 조사 원천의 보존 끝과 같다 */
      keepMs: number;
      clock: Clock;
      logger: Pick<PlatformLogger, 'info' | 'warn'>;
      registry: Registry;
    },
  ) {
    this.#lastSuccess = new Gauge({ name: 'fraud_event_retention_last_success_timestamp_seconds', help: '부정 예매 회차 기록 파기가 끝까지 돈 마지막 시각(유닉스 초). 시작할 때는 시작한 시각이다', registers: [d.registry] });
    this.#mark();
  }

  async runOnce(): Promise<{ purged: number; kept: number; unknown: number }> {
    // 규칙 돌려 보기의 걸린 목록은 회차 일정과 상관없이 90일이면 지운다(ADR-0701)
    while ((await this.d.store.purgeTrialLists(TRIAL_LISTS_PER_ROUND)) === TRIAL_LISTS_PER_ROUND);
    const out = { purged: 0, kept: 0, unknown: 0 };
    for (const eventId of await this.d.store.eventsWithRecords()) {
      try {
        const schedule = await this.d.schedule.get(eventId);
        if (!schedule || !Number.isFinite(schedule.saleEndsAtMs)) out.unknown += 1;
        else if (this.d.clock.now() < schedule.saleEndsAtMs + this.d.keepMs) out.kept += 1;
        else {
          await this.d.store.purgeEvents([eventId]);
          out.purged += 1;
        }
      } catch (err) {
        out.unknown += 1;
        this.d.logger.warn({ eventId, err }, '부정 예매 회차 기록을 지우지 못했다(다음에 다시 한다)');
      }
    }
    if (out.unknown === 0) this.#mark();
    else this.d.logger.warn({ ...out }, '회차 일정을 모르거나 지우지 못한 부정 예매 회차 기록이 남았다');
    if (out.purged > 0) this.d.logger.info({ ...out }, '부정 예매 회차 기록 보존 끝 파기');
    return out;
  }

  start(): void {
    if (this.#timer) return;
    const tick = (): void => {
      if (this.#running) return;
      this.#running = true;
      void this.runOnce()
        .catch((err: unknown) => this.d.logger.warn({ err }, '부정 예매 회차 기록 파기 실패'))
        .finally(() => (this.#running = false));
    };
    this.#timer = setInterval(tick, FRAUD_EVENT_RETENTION_INTERVAL_MS);
    this.#timer.unref?.();
    tick();
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = undefined;
  }

  #mark(): void {
    this.#lastSuccess.set(Math.floor(this.d.clock.now() / 1000));
  }
}
