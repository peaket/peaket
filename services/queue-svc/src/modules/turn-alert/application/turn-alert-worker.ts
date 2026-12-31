// 차례 임박 웹 푸시 일꾼(ADR-0533). 진행 중인 회차마다 잠금을 잡은 파드 하나가 신청한 사람 가운데 차례가 임박한 앞부분만 본다.
// 넘기기 직전에 사람마다 지금 참여를 다시 읽어 이미 입장했거나 떠난 사람을 뺀다. 넘긴 신청만 지우고, 같은 참여가 두 번 넘어가도 core의 중복 키가 한 번만 보낸다.
import type { Clock } from '@peaket/platform';
import { TURN_GRACE_MS } from '../../admission/index.js';
import { queueEntryIdOf } from '../../entry-record/index.js';
import { type EventSchedules, heldUntilExtraOpen, saleEndOf, type WithdrawnKeys } from '../../entry/index.js';
import { boundaryOf, saleStatusOf, type StateSnapshots, turnHorizon } from '../../state/index.js';
import { noTurnAlertSignals, TURN_ALERT_EVERY_MS, TURN_ALERT_LOCK_MS, TURN_ALERT_PAGE, TURN_ALERT_SEND_BATCH, TURN_ALERT_WITHIN_S, type TurnAlert, type TurnAlertEntry, type TurnAlertSender, type TurnAlertSignals, type TurnAlertStore } from '../domain/turn-alert.js';

/** 한 바퀴에 쓰는 시간 [가정]. 남은 신청은 다음 바퀴가 이어서 본다 */
const ROUND_BUDGET_MS = 4_000;
/** 사람마다 읽는 일을 함께 하는 수 [가정] */
const READ_CONCURRENCY = 50;

export interface TurnAlertWorkerDeps {
  readonly store: TurnAlertStore;
  readonly sender: TurnAlertSender;
  readonly snapshots: StateSnapshots;
  readonly schedules: EventSchedules;
  readonly events: Pick<WithdrawnKeys, 'activeEvents'>;
  readonly clock: Clock;
  readonly signals?: TurnAlertSignals;
  readonly logger?: { warn(obj: object, msg?: string): void };
  readonly everyMs?: number;
}

type Verdict = { kind: 'send'; alert: TurnAlert } | { kind: 'keep' } | { kind: 'late' } | { kind: 'gone' };

export class TurnAlertWorker {
  #timer: NodeJS.Timeout | undefined;
  #running: Promise<void> | undefined;

  constructor(private readonly d: TurnAlertWorkerDeps) {}

  start(): void {
    if (this.#timer) return;
    this.#timer = setInterval(() => {
      this.#running ??= this.run()
        .catch((err: unknown) => this.#warn(err))
        .finally(() => {
          this.#running = undefined;
        });
    }, this.d.everyMs ?? TURN_ALERT_EVERY_MS);
    this.#timer.unref?.();
  }

  /** 새 바퀴를 멈추고 돌던 바퀴를 기다린다(연결을 닫기 전에) */
  async stop(): Promise<void> {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = undefined;
    await this.#running;
  }

  /** 한 바퀴. 시험은 직접 부른다 */
  async run(): Promise<void> {
    const startedMs = this.d.clock.now();
    for (const eventId of await this.d.events.activeEvents(startedMs)) {
      try {
        if ((await this.d.store.size(eventId)) === 0 || !(await this.d.store.lock(eventId, TURN_ALERT_LOCK_MS))) continue;
        await this.#event(eventId, startedMs + ROUND_BUDGET_MS);
      } catch (err) {
        this.#warn(err, eventId);
      }
    }
  }

  async #event(eventId: string, deadlineMs: number): Promise<void> {
    const now = this.d.clock.now();
    const schedule = await this.d.schedules.get(eventId);
    if (!schedule || now < schedule.opensAtMs) return;
    const [snapshot, platform] = await Promise.all([this.d.snapshots.read(eventId), this.d.snapshots.readPlatform()]);
    const sale = saleStatusOf({ saleEnded: now >= saleEndOf(schedule), notice: snapshot.notice ?? {}, platform });
    if (sale === 'SOLD_OUT' || sale === 'ENDED') return this.d.store.clear(eventId);

    if (await this.d.store.published(eventId)) await this.#number(eventId, deadlineMs);

    // 멈춘 줄에는 예상 시각이 없다. 이미 차례가 온 사람만 본다
    const admitPaused = heldUntilExtraOpen(schedule, now) !== undefined || (snapshot.admit?.paused === true && (snapshot.admit.untilMs === null || now < snapshot.admit.untilMs));
    const moving = !admitPaused && sale !== 'PAUSED' && sale !== 'ALL_HELD';
    const horizon = moving ? turnHorizon(snapshot, boundaryOf(now), TURN_ALERT_WITHIN_S) : snapshot.serving;

    let offset = 0;
    while (this.d.clock.now() < deadlineMs) {
      const page = await this.d.store.due(eventId, horizon, offset, TURN_ALERT_PAGE);
      const verdicts = await mapLimit(page, (e) => this.#judge(eventId, e, snapshot.serving));
      const kept = await this.#settle(eventId, page, verdicts);
      if (page.length < TURN_ALERT_PAGE) return;
      // 지운 만큼 앞으로 당겨지므로 남긴 수만 건너뛴다
      offset += kept;
    }
  }

  /** 로비·묶음 결과가 나온 신청에 번호를 단다. 떠난 사람은 뺀다 */
  async #number(eventId: string, deadlineMs: number): Promise<void> {
    let offset = 0;
    while (this.d.clock.now() < deadlineMs) {
      const page = await this.d.store.unnumbered(eventId, offset, TURN_ALERT_PAGE);
      const stayed = await mapLimit(page, async (e) => {
        const p = await this.d.store.participation(eventId, e.pid);
        if (p.state === 'ADMITTED' || p.state === 'GONE' || p.requestId !== e.requestId) {
          await this.d.store.remove(eventId, [e]);
          this.#count('gone', 1);
          return false;
        }
        if (p.number === null) return true;
        await this.d.store.setNumber(eventId, e, p.number);
        return false;
      });
      if (page.length < TURN_ALERT_PAGE) return;
      offset += stayed.filter(Boolean).length;
    }
  }

  async #judge(eventId: string, e: TurnAlertEntry, serving: number): Promise<Verdict> {
    const p = await this.d.store.participation(eventId, e.pid);
    if (p.state === 'ADMITTED' || p.state === 'GONE' || p.requestId !== e.requestId) return { kind: 'gone' };
    // 결과 키를 잠시 잃었다(다시 쓰기를 기다린다)
    if (p.number === null) return { kind: 'keep' };
    const number = p.number;
    const now = this.d.clock.now();
    let validUntilMs = now + TURN_GRACE_MS;
    if (number <= serving) {
      const turnAt = await this.d.store.turnAt(eventId, number);
      const from = Math.max(turnAt ?? now, p.state === 'WAITING' ? (p.passedAtMs ?? 0) : 0);
      validUntilMs = from + TURN_GRACE_MS;
      if (now >= validUntilMs) return { kind: 'late' };
    }
    if (p.state === 'HOLD') return { kind: 'keep' };
    return { kind: 'send', alert: { accountId: e.accountId, queueEntryId: queueEntryIdOf({ eventId, pid: e.pid, requestId: e.requestId }), validUntilMs } };
  }

  /** 넘기고 지운다. 남긴 신청 수를 돌려준다. 넘기지 못한 묶음은 남겨 다음 바퀴가 다시 본다 */
  async #settle(eventId: string, page: readonly TurnAlertEntry[], verdicts: readonly Verdict[]): Promise<number> {
    const drop = page.filter((_, i) => verdicts[i]!.kind === 'late' || verdicts[i]!.kind === 'gone');
    this.#count('late', verdicts.filter((v) => v.kind === 'late').length);
    this.#count('gone', verdicts.filter((v) => v.kind === 'gone').length);
    if (drop.length > 0) await this.d.store.remove(eventId, drop);
    const sends = page.flatMap((entry, i) => {
      const v = verdicts[i]!;
      return v.kind === 'send' ? [{ entry, alert: v.alert }] : [];
    });
    for (let i = 0; i < sends.length; i += TURN_ALERT_SEND_BATCH) {
      const batch = sends.slice(i, i + TURN_ALERT_SEND_BATCH);
      try {
        await this.d.sender.send(eventId, batch.map((b) => b.alert));
      } catch (err) {
        this.#count('failed', batch.length);
        throw err;
      }
      await this.d.store.remove(eventId, batch.map((b) => b.entry));
      this.#count('handed', batch.length);
    }
    return verdicts.filter((v) => v.kind === 'keep').length;
  }

  #count(result: Parameters<TurnAlertSignals['count']>[0], n: number): void {
    if (n > 0) (this.d.signals ?? noTurnAlertSignals).count(result, n);
  }

  #warn(err: unknown, eventId?: string): void {
    this.d.logger?.warn({ ...(eventId ? { eventId } : {}), err: err instanceof Error ? err.message : String(err) }, '차례 임박 알림 바퀴가 실패했다(다음 바퀴가 다시 본다)');
  }
}

async function mapLimit<T, R>(items: readonly T[], f: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += READ_CONCURRENCY) out.push(...(await Promise.all(items.slice(i, i + READ_CONCURRENCY).map(f))));
  return out;
}
