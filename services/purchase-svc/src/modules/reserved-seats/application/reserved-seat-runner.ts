// 유보석과 초대권의 실행기(ADR-0711 결정 2·3, docs/features/reserved-seats.md §3.2·§4·§5). 모든 파드가 5초 [가정]마다 돈다.
// 상태는 조건부 쓰기로 바꾸므로 두 파드가 같은 일을 해도 한 번만 바뀐다.
import { type Clock, errorSummary } from '@peaket/platform';
import { type EventOwners, type PaperTickets, PaperTicketsUnavailable } from '../../box-office/index.js';
import { type Invitation, personalDataKeptUntil } from '../domain/invitation.js';
import type { InvitationStore, ReservedSeatLogger, ReservedSeatSignals, ReservedSeatStore } from '../domain/ports.js';
import { BOX_OFFICE_REASONS } from '../domain/reserved-seat.js';
import type { InvitationTickets } from './invitation-tickets.js';
import type { ReleaseScheduledSeats } from './release-seats.js';
import type { SyncReservedSeats } from './sync-reserved-seats.js';

export const RESERVED_SEAT_TICK_MS = 5_000;
/** 한 번에 다루는 회차와 초대권 수 [가정] */
const BATCH = 20;
/** 잡은 초대권을 다른 파드가 다시 잡지 않는 시간 [가정]. 발권 호출의 상한(2초)보다 길다 */
const CLAIM_HOLD_MS = 15_000;
/** 이름을 지울 회차를 살피는 주기: 약 한 시간 [가정] */
const PURGE_EVERY_TICKS = 720;
/** 이보다 오래 맞지 않으면 오류로 남긴다 [가정] */
const UNSYNCED_ALERT_MS = 5 * 60_000;

export interface ReservedSeatRunnerDeps {
  readonly reservations: ReservedSeatStore;
  readonly invitations: InvitationStore;
  readonly release: ReleaseScheduledSeats;
  readonly sync: SyncReservedSeats;
  readonly issuing: InvitationTickets;
  readonly tickets: Pick<PaperTickets, 'voidUnlessEntered'>;
  readonly owners: Pick<EventOwners, 'eventInfo'>;
  readonly signals: ReservedSeatSignals;
  readonly clock: Clock;
  readonly logger: ReservedSeatLogger;
}

export class ReservedSeatRunner {
  #timer: ReturnType<typeof setInterval> | undefined;
  #running: Promise<void> | undefined;
  #ticks = 0;

  constructor(private readonly d: ReservedSeatRunnerDeps) {}

  start(): void {
    this.#timer ??= setInterval(() => void (this.#running ??= this.tick().finally(() => (this.#running = undefined))), RESERVED_SEAT_TICK_MS).unref();
  }

  /** 새로 시작하지 않고, 돌던 틱이 끝나기를 기다린다 */
  async stop(): Promise<void> {
    clearInterval(this.#timer);
    this.#timer = undefined;
    await this.#running;
  }

  /** 한 가지가 실패해도 나머지를 한다. 던지지 않는다 */
  async tick(): Promise<void> {
    const isPurgeTurn = this.#ticks++ % PURGE_EVERY_TICKS === 0;
    await this.#try('release-due', () => this.#releaseDue());
    await this.#try('release-box-office', () => this.#releaseForBoxOffice());
    await this.#try('sync', () => this.d.sync.tick());
    await this.#try('issue', () => this.#issueWaiting());
    await this.#try('cancelled-events', () => this.#endCancelledEvents());
    if (isPurgeTurn) await this.#try('purge', () => this.#clearOldNames());
    await this.#try('backlog', () => this.#reportBacklog());
  }

  async #releaseDue(): Promise<void> {
    const atMs = this.d.clock.now();
    for (const eventId of await this.d.reservations.dueEvents(atMs, BATCH)) {
      const seats = await this.d.release.run({ eventId, atMs });
      this.d.logger.info({ kind: 'reserved-seat-release', eventId, seats, cause: 'SCHEDULED' }, '정한 시각이 되어 유보석을 풀었다');
    }
  }

  async #releaseForBoxOffice(): Promise<void> {
    for (const eventId of await this.d.reservations.boxOfficeEvents(BOX_OFFICE_REASONS, BATCH)) {
      const seats = await this.d.release.forBoxOffice(eventId);
      this.d.logger.info({ kind: 'reserved-seat-release', eventId, seats, cause: 'BOX_OFFICE' }, '매표소가 열려 유보석을 풀었다');
    }
  }

  async #issueWaiting(): Promise<void> {
    const waiting = await this.d.invitations.claimIssuing({ nowMs: this.d.clock.now(), holdMs: CLAIM_HOLD_MS, limit: BATCH });
    await Promise.all(waiting.map((invitation) => this.d.issuing.issue(invitation)));
  }

  async #endCancelledEvents(): Promise<void> {
    await Promise.all((await this.d.invitations.ofCancelledEvents(BATCH)).map((invitation) => this.#endForCancelledEvent(invitation)));
  }

  /** 이미 입장한 표는 그대로 두고 초대권만 끝낸다(온라인·매표소와 같다) */
  async #endForCancelledEvent({ invitationId, eventId, issueGeneration: generation }: Invitation): Promise<void> {
    try {
      await this.d.tickets.voidUnlessEntered({ saleId: invitationId, eventId, generation });
    } catch (err) {
      if (err instanceof PaperTicketsUnavailable) return;
      throw err;
    }
    await this.d.invitations.end({ invitationId, generation, status: 'EVENT_CANCELLED', actor: {}, nowMs: this.d.clock.now() });
  }

  async #clearOldNames(): Promise<void> {
    const nowMs = this.d.clock.now();
    for (const eventId of await this.d.invitations.personalDataDue(nowMs, BATCH)) {
      // 연기된 회차는 새 날짜로 다시 센다. 회차가 없어졌으면 지운다
      const endsAtMs = (await this.d.owners.eventInfo(eventId))?.endsAtMs;
      const untilMs = endsAtMs === undefined ? nowMs : personalDataKeptUntil(endsAtMs);
      if (untilMs > nowMs) await this.d.invitations.keepPersonalDataUntil(eventId, untilMs);
      else this.d.logger.info({ kind: 'invitation-purge', eventId, invitations: await this.d.invitations.clearPersonalData(eventId, nowMs) }, '기한이 지난 초대권의 이름과 번호를 지웠다');
    }
  }

  async #reportBacklog(): Promise<void> {
    const [unsyncedAt, issuingAt] = await Promise.all([this.d.reservations.oldestUnsyncedAt(), this.d.invitations.oldestIssuingAt()]);
    const ageMs = (atMs: number | undefined): number => (atMs === undefined ? 0 : Math.max(0, this.d.clock.now() - atMs));
    this.d.signals.backlog({ unsyncedOldestSeconds: ageMs(unsyncedAt) / 1000, issuingOldestSeconds: ageMs(issuingAt) / 1000 });
    if (ageMs(unsyncedAt) > UNSYNCED_ALERT_MS) this.d.logger.error({ kind: 'reserved-seat-sync', oldestMs: ageMs(unsyncedAt) }, '유보석이 좌석 저장소와 오래 어긋나 있다');
  }

  async #try(step: string, work: () => Promise<void>): Promise<void> {
    try {
      await work();
    } catch (err) {
      this.d.logger.warn({ kind: 'reserved-seat-runner', step, err: errorSummary(err) }, '유보석 실행기의 한 단계가 실패했다. 다음 틱에 다시 한다');
    }
  }
}
