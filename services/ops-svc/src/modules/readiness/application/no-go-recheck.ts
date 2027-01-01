// 진행 불가(No-Go)로 판정해 멈춘 회차를 다시 열어도 되는지 본다(ADR-0721, docs/features/control-tower.md §2).
// 필수 점검이 모두 통과해야 연다. 그 판정과 상관없이 나중에 건 멈춤에는 이 조건을 묻지 않는다.
import { itemsForScale, previewOf, READINESS_CHECK_FROM_MS, type JudgementStore, type ReadinessProbe, type SaleScheduleSource } from '../domain/readiness.js';

export interface NoGoRecheckDeps {
  readonly judgements: Pick<JudgementStore, 'last'>;
  readonly probe: ReadinessProbe;
  readonly schedules: SaleScheduleSource;
}

export class NoGoRecheck {
  constructor(private readonly deps: NoGoRecheckDeps) {}

  /** 통과하지 못한 필수 점검이 있으면 BAD(실패가 하나라도 있음)·UNKNOWN(모두 읽지 못함), 없으면 undefined. 원천을 읽지 못하면 던진다 */
  async unmet({ eventId, pausedAtMs, nowMs }: { readonly eventId: string; readonly pausedAtMs: number; readonly nowMs: number }): Promise<'BAD' | 'UNKNOWN' | undefined> {
    const last = await this.deps.judgements.last(eventId);
    if (last?.verdict !== 'no-go' || Math.abs(pausedAtMs - last.judgedAtMs) > READINESS_CHECK_FROM_MS) return undefined;
    const [schedule, checked] = await Promise.all([this.deps.schedules.get(eventId), this.deps.probe.check(nowMs)]);
    const items = itemsForScale(checked, schedule?.scale);
    const { failedRequired } = previewOf(items);
    if (failedRequired.length === 0) return undefined;
    return items.some((i) => failedRequired.includes(i.key) && i.status === 'fail') ? 'BAD' : 'UNKNOWN';
  }
}
