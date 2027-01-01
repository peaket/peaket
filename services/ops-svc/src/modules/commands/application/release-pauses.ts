// 끝날 시각이 지난 입장 일시정지(명령 2)를 지표를 보고 연다(ADR-0719 결정 2, ADR-0721).
// - 정상이면 새 판으로 풀고, 입장 제어의 ack를 받은 뒤에만 AUTO_EXPIRED로 적는다. 보내지 못했으면 멈춘 채로 두고 다음 바퀴에 다시 한다
// - 정상이 아니거나 읽지 못하면 까닭을 명령에 남기고 관제 경보를 연다. 담당자 호출은 Alertmanager가 지표로 한다.
//   ops-svc의 ops_admission_pause_held와 입장 제어의 admission_pause_overdue_seconds 둘을 봐서, ops-svc가 죽어도 울린다
// - 사람이 그사이 늘리거나 풀었으면 손대지 않는다
import { randomUUID } from 'node:crypto';
import type { OpsAlertStore } from '../../alerts/index.js';
import type { Command } from '../domain/command.js';
import { writeAutoExpired, writeReleaseHeld } from '../domain/command-writes.js';
import { CORE_METRIC_KEYS, coreMetricProblems, isPauseDue, type CoreMetrics, type NoGoCheck, type PauseReleaseProblem } from '../domain/pause-release.js';
import type { CommandSendResult, CommandSignals, CommandStore } from '../domain/ports.js';

/** 경보 기록의 kind. eventKey는 회차 ID다 */
export const PAUSE_HELD_ALERT = 'admission-pause-held';
/** 방금 보낸 제어(연장, 다른 파드의 풀기)의 답을 기다리는 시간. ack 시한 10초에 결과를 적는 몫을 더했다 */
const SENDING_MS = 15_000;
/** 한 바퀴에 읽는 쪽 수 상한(쪽마다 100) */
const PAGES = 5;

export interface ReleaseDuePausesDeps {
  readonly store: Pick<CommandStore, 'list' | 'mutate'>;
  /** 입장 제어에 풀기를 보낸다. 판을 매기는 잠금 안에서 본 명령이 onlyIf에 맞을 때만 보낸다 */
  send(command: Command, onlyIf: (current: Command) => boolean): Promise<CommandSendResult>;
  /** 없으면 지표를 읽지 못한 것으로 본다 */
  readonly metrics?: CoreMetrics;
  readonly noGo?: NoGoCheck;
  readonly alerts?: OpsAlertStore;
  readonly signals: Pick<CommandSignals, 'pausesHeld'>;
}

type Outcome = 'RELEASED' | 'HELD' | 'SKIPPED';

export class ReleaseDuePauses {
  constructor(private readonly deps: ReleaseDuePausesDeps) {}

  async runOnce(nowMs: number): Promise<{ released: number; held: number }> {
    const pauses = await this.#pausesInForce();
    const due = pauses.filter((c) => isPauseDue(c, nowMs));
    const outcomes = await Promise.all(due.map((c) => this.#settle(c, pauses, nowMs)));
    const heldEvents = new Set(due.flatMap((c, i) => (outcomes[i] === 'HELD' && c.eventId !== undefined ? [c.eventId] : [])));
    this.deps.signals.pausesHeld([...heldEvents]);
    await this.#resolveEnded(heldEvents, nowMs);
    return { released: outcomes.filter((o) => o === 'RELEASED').length, held: outcomes.filter((o) => o === 'HELD').length };
  }

  async #pausesInForce(): Promise<Command[]> {
    const out: Command[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < PAGES; page += 1) {
      const p = await this.deps.store.list({ type: 'ADMISSION_PAUSE', states: ['DISPATCHED', 'ACKED'], limit: 100, ...(cursor !== undefined ? { cursor } : {}) });
      out.push(...p.items);
      if (!p.nextCursor) break;
      cursor = p.nextCursor;
    }
    return out;
  }

  async #settle(command: Command, pauses: readonly Command[], nowMs: number): Promise<Outcome> {
    // 같은 회차를 나중에 또 멈췄으면 그 명령이 멈춤을 잇는다. 여기서 풀면 새 멈춤까지 풀린다
    const newer = pauses.filter((c) => c.eventId === command.eventId && c.createdAtMs > command.createdAtMs);
    if (newer.some((c) => c.state === 'ACKED')) {
      await this.deps.store.mutate(command.commandId, async (w) => isPauseDue(w.current, nowMs) && (await writeAutoExpired(w, { reason: 'superseded', nowMs })));
      return 'SKIPPED';
    }
    if (newer.length > 0) return 'SKIPPED';
    const problems = await this.#problemsOf(command, nowMs);
    return problems.length > 0 ? this.#hold(command, problems, nowMs) : this.#release(command, nowMs);
  }

  async #problemsOf(command: Command, nowMs: number): Promise<PauseReleaseProblem[]> {
    const unreadable = CORE_METRIC_KEYS.map((key) => ({ key, status: 'UNKNOWN' }) as const);
    const core = this.deps.metrics ? this.deps.metrics.healthy(nowMs).then(coreMetricProblems, () => unreadable) : unreadable;
    const readiness = this.deps.noGo && command.eventId !== undefined ? this.deps.noGo.unmet({ eventId: command.eventId, pausedAtMs: command.createdAtMs, nowMs }).catch(() => 'UNKNOWN' as const) : undefined;
    const [coreProblems, unmet] = await Promise.all([core, readiness]);
    return [...coreProblems, ...(unmet ? [{ key: 'READINESS', status: unmet } as const] : [])];
  }

  async #release(command: Command, nowMs: number): Promise<Outcome> {
    const sent = await this.deps.send(command, (current) => isPauseDue(current, nowMs) && (current.controlSentAtMs === undefined || nowMs - current.controlSentAtMs >= SENDING_MS));
    if (sent.status === 'FAILED') return sent.error === 'state-changed' ? 'SKIPPED' : this.#hold(command, [{ key: 'SENDING', status: 'UNKNOWN' }], nowMs);
    // 보내는 동안 사람이 새 판(연장·풀기)을 보냈으면 그 판이 이긴다
    const done = await this.deps.store.mutate(command.commandId, async (w) => (sent.controlVersion === undefined || w.current.controlVersion === sent.controlVersion) && (await writeAutoExpired(w, { reason: 'healthy', nowMs })));
    return done ? 'RELEASED' : 'SKIPPED';
  }

  async #hold(command: Command, problems: readonly PauseReleaseProblem[], nowMs: number): Promise<Outcome> {
    await this.deps.store.mutate(command.commandId, (w) => writeReleaseHeld(w, { problems, nowMs }));
    if (command.eventId !== undefined) {
      await this.deps.alerts?.open({
        alertId: randomUUID(),
        eventKey: command.eventId,
        kind: PAUSE_HELD_ALERT,
        severity: 'SEV2',
        source: 'ops-svc',
        reason: '입장 멈춤이 끝날 시각이 지났지만 정상으로 보이지 않아 멈춘 채로 두었습니다. 운영 명령에서 까닭을 보고 풀거나 늘려 주세요',
        detail: { commandId: command.commandId, problems },
        nowMs,
      });
    }
    return 'HELD';
  }

  async #resolveEnded(heldEvents: ReadonlySet<string>, nowMs: number): Promise<void> {
    for (const eventKey of (await this.deps.alerts?.openKeys(PAUSE_HELD_ALERT)) ?? []) {
      if (!heldEvents.has(eventKey)) await this.deps.alerts?.resolve({ eventKey, kind: PAUSE_HELD_ALERT, reason: 'pause-ended', nowMs });
    }
  }
}
