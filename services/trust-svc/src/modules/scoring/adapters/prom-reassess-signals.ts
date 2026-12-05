// 재평가 소비 지표(F-04-21-consume, docs/streaming.md §9, docs/observability.md §5·§8).
// 라벨 값은 고정 열거만 쓴다: pattern(계약 값), mode(OFF·SHADOW·ENFORCE), result(소문자 snake_case). eventKey·대기표 해시는 넣지 않는다.
import { Counter, type Registry } from '@peaket/platform';
import type { CandidateSignalResult, IsolateResult, ReassessMode, ReassessPattern, ReassessSignals } from '../domain/reassess-ports.js';

const ISOLATE_LABEL: Readonly<Record<IsolateResult, CandidateSignalResult>> = {
  ISOLATED: 'isolated',
  NOT_WAITING: 'not_waiting',
  ALREADY_ISOLATED: 'already_isolated',
  CAP_REACHED: 'cap_reached',
};

export class PromReassessSignals implements ReassessSignals {
  readonly #candidates = new Counter({
    name: 'trust_reassess_candidates_consumed_total',
    help: '소비한 재평가 후보(result: shadow·duplicate·off·isolated·not_waiting·already_isolated·cap_reached)',
    labelNames: ['pattern', 'mode', 'result'] as const,
    registers: [],
  });
  readonly #isolations = new Counter({
    name: 'trust_reassess_isolations_total',
    help: '적용 모드에서 IsolateWaiting을 부른 결과(result: isolated·not_waiting·already_isolated·cap_reached)',
    labelNames: ['mode', 'result'] as const,
    registers: [],
  });

  register(registry: Registry): void {
    registry.registerMetric(this.#candidates);
    registry.registerMetric(this.#isolations);
  }

  candidate(pattern: ReassessPattern, mode: ReassessMode, result: CandidateSignalResult): void {
    this.#candidates.inc({ pattern, mode, result });
  }

  isolation(mode: ReassessMode, result: IsolateResult): void {
    this.#isolations.inc({ mode, result: ISOLATE_LABEL[result] });
  }
}
