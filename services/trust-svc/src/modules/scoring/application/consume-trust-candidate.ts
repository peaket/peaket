// 후보 하나를 처리하는 유스케이스(F-04-21-consume, OPS-250, 계획 §3.4·§3.6).
// 차례: 모드 읽기 → 중복 확인 → 효과(그림자 판정 또는 IsolateWaiting) → 중복 표시. 효과를 낸 뒤에 표시하므로 실패하면 같은 묶음을 다시 쓴다.
// 로그에는 eventId·pattern·mode·result만 싣고 pid·eventKey·기기 가명·행동 요약 원문·대기표 해시는 싣지 않는다. 실패는 err.name·err.code만 투영한다.
import type { Clock } from '@peaket/platform';
import type { CandidateDedupe, IsolateResult, ReassessLogger, ReassessModeSource, ReassessSignals, ReassessVerdict, ReassessVerdictSink, TrustCandidate, WaitingIsolation } from '../domain/reassess-ports.js';

export interface ConsumeTrustCandidateOptions {
  mode: ReassessModeSource;
  dedupe: CandidateDedupe;
  isolation: WaitingIsolation;
  verdicts: ReassessVerdictSink;
  signals: ReassessSignals;
  clock: Clock;
  logger?: ReassessLogger;
}

const SIGNAL_OF: Readonly<Record<IsolateResult, 'isolated' | 'not_waiting' | 'already_isolated' | 'cap_reached'>> = {
  ISOLATED: 'isolated',
  NOT_WAITING: 'not_waiting',
  ALREADY_ISOLATED: 'already_isolated',
  CAP_REACHED: 'cap_reached',
};

/** 원 오류는 재시도를 위해 그대로 던지되, 로그에는 비밀 값이 들어갈 수 있는 message를 싣지 않는다(RV-08) */
function errorFields(err: unknown): { name: string; code?: string } {
  const name = err instanceof Error ? err.name : typeof err === 'object' && err !== null && typeof (err as { name?: unknown }).name === 'string' ? (err as { name: string }).name : 'Error';
  const code = typeof err === 'object' && err !== null && typeof (err as { code?: unknown }).code === 'string' ? (err as { code: string }).code : undefined;
  return { name, ...(code !== undefined ? { code } : {}) };
}

export class ConsumeTrustCandidate {
  constructor(private readonly o: ConsumeTrustCandidateOptions) {}

  async run(c: TrustCandidate): Promise<void> {
    const mode = this.o.mode.mode();
    const base = { kind: 'security', event: 'trust_reassess_candidate', eventId: c.eventId, pattern: c.pattern, mode } as const;
    try {
      if (mode === 'OFF') {
        // OFF는 효과도 중복 표시도 남기지 않는다. 10분 창의 후보를 나중에 다시 처리하지 않는 것은 §7 열린 질문 3의 한계다
        this.o.signals.candidate(c.pattern, mode, 'off');
        this.#info({ ...base, result: 'off' });
        return;
      }
      if (await this.o.dedupe.has(c.eventKey)) {
        this.o.signals.candidate(c.pattern, mode, 'duplicate');
        this.#info({ ...base, result: 'duplicate' });
        return;
      }
      if (mode === 'SHADOW') {
        this.#record(c, 'NONE', true);
        await this.o.dedupe.mark(c.eventKey);
        this.o.signals.candidate(c.pattern, mode, 'shadow');
        this.#info({ ...base, result: 'shadow' });
        return;
      }
      const result = await this.o.isolation.isolate({ eventId: c.eventId, pid: c.pid, eventKey: c.eventKey, pattern: c.pattern });
      if (result !== 'ISOLATED' && result !== 'NOT_WAITING' && result !== 'ALREADY_ISOLATED' && result !== 'CAP_REACHED') {
        throw new Error(`모르는 IsolateWaiting 결과: ${String(result)}`);
      }
      this.#record(c, result === 'ISOLATED' ? 'CHALLENGE' : 'NONE', result !== 'ISOLATED');
      await this.o.dedupe.mark(c.eventKey);
      this.o.signals.isolation(mode, result);
      this.o.signals.candidate(c.pattern, mode, SIGNAL_OF[result]);
      if (result === 'CAP_REACHED') {
        this.#warn({ kind: 'security', event: 'trust_reassess_cap_reached', eventId: c.eventId, pattern: c.pattern, mode });
      }
      this.#info({ ...base, result: SIGNAL_OF[result] });
    } catch (err) {
      this.#warn({ kind: 'security', event: 'trust_reassess_candidate_failed', eventId: c.eventId, pattern: c.pattern, mode, err: errorFields(err) });
      throw err;
    }
  }

  #record(c: TrustCandidate, action: 'CHALLENGE' | 'NONE', shadow: boolean): void {
    const v: ReassessVerdict = {
      eventId: c.eventId,
      pid: c.pid,
      category: 'CHALLENGED',
      action,
      shadow,
      occurredAtMs: this.o.clock.now(),
      eventKey: c.eventKey,
    };
    this.o.verdicts.record(v);
  }

  #info(fields: Record<string, unknown>): void {
    try {
      this.o.logger?.info(fields, 'trust_reassess_candidate');
    } catch {
      // 로그 실패는 처리를 바꾸지 않는다
    }
  }

  #warn(fields: Record<string, unknown>): void {
    try {
      this.o.logger?.warn(fields, 'trust_reassess_candidate_failed');
    } catch {
      // 로그 실패는 처리를 바꾸지 않는다
    }
  }
}
