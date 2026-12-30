// 매표소의 밀린 일을 1분마다 살핀다(ADR-0690, docs/features/box-office.md §8.2·§10).
// 거절된 환불과 끝나지 않은 판매를 사람에게 알리고, 경보가 읽을 지표를 갱신한다. 판매를 옮기지는 않는다(그 일은 walkup-sale-runner가 한다).
// 모든 파드가 돈다. 같은 일을 두 번 알려도 받는 쪽이 한 건으로 모은다.
import { type Clock, errorSummary } from '@peaket/platform';
import type { BoxOfficeCatalog, BoxOfficeLogger, EventInfo, EventOwners, UnsettledEvent, WalkupCaseNotices, WalkupPartnerNotices, WalkupSaleStore, WalkupSignals } from '../domain/ports.js';

/** 살피는 주기 [가정] */
export const WALKUP_WATCH_MS = 60_000;
/** 매표 담당의 권한이 끝나는 때: 공연 종료 2시간 뒤(POL-031) */
export const STAFF_HOURS_AFTER_END_MS = 2 * 60 * 60_000;
/** 입장 시작 1시간 전 [가정]까지 열지 못한 매표소를 늦었다고 본다 */
export const LATE_TO_OPEN_MS = 60 * 60_000;
/** 판매 설정에 끝 시각이 없을 때 공연 길이로 보는 시간 24시간 [가정](관제의 회차 취소와 같다) */
const EVENT_LENGTH_FALLBACK_MS = 24 * 60 * 60_000;
/** 한 번에 알리는 줄 수 [가정]. 남은 것은 다음 번에 알린다 */
const NOTICE_BATCH = 20;
/** 아직 열지 않은 회차를 최근에 켠 것부터 이만큼 본다 [가정] */
const UNOPENED_BATCH = 200;

export interface WalkupWatchDeps {
  readonly store: WalkupSaleStore;
  readonly catalog: Pick<BoxOfficeCatalog, 'event'>;
  readonly owners: EventOwners;
  readonly cases?: WalkupCaseNotices;
  readonly partners: WalkupPartnerNotices;
  readonly signals: Pick<WalkupSignals, 'backlog'>;
  readonly clock: Clock;
  readonly logger: BoxOfficeLogger;
}

export class WalkupWatch {
  #timer: ReturnType<typeof setInterval> | undefined;
  #running: Promise<void> | undefined;

  constructor(private readonly d: WalkupWatchDeps) {}

  start(): void {
    this.#timer ??= setInterval(() => {
      this.#running ??= this.tick().finally(() => {
        this.#running = undefined;
      });
    }, WALKUP_WATCH_MS).unref();
  }

  async stop(): Promise<void> {
    clearInterval(this.#timer);
    this.#timer = undefined;
    await this.#running;
  }

  /** 한 가지가 실패해도 나머지를 이어 간다. 던지지 않는다 */
  async tick(): Promise<void> {
    await this.#guarded('walkup-backlog', () => this.#measure());
    await this.#guarded('walkup-refusal-notice', () => this.#reportRefusals());
    await this.#guarded('walkup-unsettled-notice', () => this.#reportUnsettled());
  }

  async #measure(): Promise<void> {
    const { oldestCollectingAtMs, oldestRefundAtMs, refusedRefunds } = await this.d.store.backlog();
    this.d.signals.backlog({ collectingOldestSeconds: this.#ageSeconds(oldestCollectingAtMs), refundOldestSeconds: this.#ageSeconds(oldestRefundAtMs), refusedRefunds, lateToOpenEvents: await this.#lateToOpen() });
  }

  async #lateToOpen(): Promise<number> {
    const nowMs = this.d.clock.now();
    const events = await Promise.all((await this.d.store.enabledUnopenedEvents(UNOPENED_BATCH)).map((id) => this.d.catalog.event(id)));
    return events.filter((e) => e !== undefined && nowMs >= e.entryOpensAtMs - LATE_TO_OPEN_MS && nowMs < e.eventStartsAtMs).length;
  }

  async #reportRefusals(): Promise<void> {
    const { cases, store, clock } = this.d;
    if (!cases) return;
    for (const refusal of await store.refusedRefundsToReport(NOTICE_BATCH)) {
      await this.#guarded('walkup-refusal-notice', async () => {
        const nowMs = clock.now();
        await cases.refundRefused({ ...refusal, nowMs });
        await store.markRefusalReported({ saleId: refusal.saleId, refundAttempt: refusal.refundAttempt, nowMs });
      });
    }
  }

  async #reportUnsettled(): Promise<void> {
    const { cases, store } = this.d;
    if (!cases) return;
    for (const unsettled of await store.unsettledEventsToReport(NOTICE_BATCH)) {
      await this.#guarded('walkup-unsettled-notice', () => this.#reportUnsettledEvent(cases, unsettled));
    }
  }

  async #reportUnsettledEvent(cases: WalkupCaseNotices, unsettled: UnsettledEvent): Promise<void> {
    const { eventId } = unsettled;
    const info = await this.d.owners.eventInfo(eventId);
    const nowMs = this.d.clock.now();
    if (nowMs < (await this.#staffHoursEndMs(eventId, info))) return;
    await cases.salesUnsettled({ ...unsettled, nowMs });
    if (info?.promoterId !== undefined) await this.d.partners.salesUnsettled({ eventId, promoterId: info.promoterId });
    await this.d.store.markUnsettledReported({ eventId, nowMs });
  }

  async #staffHoursEndMs(eventId: string, info: EventInfo | undefined): Promise<number> {
    if (info?.endsAtMs !== undefined) return info.endsAtMs + STAFF_HOURS_AFTER_END_MS;
    const event = await this.d.catalog.event(eventId);
    return event === undefined ? 0 : event.eventStartsAtMs + EVENT_LENGTH_FALLBACK_MS;
  }

  #ageSeconds(atMs: number | undefined): number {
    return atMs === undefined ? 0 : Math.max(0, (this.d.clock.now() - atMs) / 1_000);
  }

  async #guarded(kind: string, work: () => Promise<void>): Promise<void> {
    try {
      await work();
    } catch (err) {
      this.d.logger.warn({ kind, err: errorSummary(err) }, '매표소의 밀린 일을 살피지 못했다. 다음 번에 다시 한다');
    }
  }
}
