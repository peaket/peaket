// 단위 시험용 메모리 재평가 창. RedisReassessWindow(tr:ra: Lua)와 같은 의미다:
// 정렬 집합(점수 = 처리 시각), 10분 경계(정확히 600,000ms 된 원소는 지운다), 문턱, ':over' 표시, 같은 위치 재읽기.
// 운영은 Redis 어댑터를 쓰고, 이 창은 시험에서만 쓴다.
import { WINDOW_MS, thresholdOf, windowStartOf } from '../domain/reassess.js';
import type { CandidateSeed, Pattern, ReassessWindow, SignalPosition } from '../domain/ports.js';

interface Over {
  readonly partition: number;
  readonly offset: string;
  readonly windowStartMs: number;
  readonly detectedAtMs: number;
  readonly evidenceCount: number;
}

interface State {
  /** pid → 처리 시각(ms) */
  readonly members: Map<string, number>;
  over?: Over;
  expiresAt: number;
}

export class MemoryReassessWindow implements ReassessWindow {
  readonly #states = new Map<string, State>();

  async offer(i: {
    readonly eventId: string;
    readonly pid: string;
    readonly pattern: Pattern;
    readonly key: string;
    readonly position: SignalPosition;
    readonly receivedAtMs: number;
  }): Promise<readonly CandidateSeed[]> {
    const now = i.receivedAtMs;
    const threshold = thresholdOf(i.pattern);
    let state = this.#states.get(i.key);
    // 두 Redis 키(base·:over)는 같은 TTL(600,000ms)을 받는다. 지났으면 문맥을 잃고 새로 시작한다
    if (state === undefined || state.expiresAt <= now) {
      state = { members: new Map(), expiresAt: now + WINDOW_MS };
      this.#states.set(i.key, state);
    }
    state.expiresAt = now + WINDOW_MS;

    // 정확히 600,000ms 된 원소도 지운다(경계 포함, §5.3)
    for (const [pid, at] of state.members) {
      if (at <= now - WINDOW_MS) state.members.delete(pid);
    }

    const seed = (pid: string, windowStartMs: number, detectedAtMs: number, evidenceCount: number): CandidateSeed => ({
      eventId: i.eventId,
      pid,
      pattern: i.pattern,
      evidenceCount,
      windowStartMs,
      detectedAtMs,
    });

    const over = state.over;
    if (over !== undefined) {
      // 같은 (partition, offset)을 다시 읽으면 문턱 때의 pid 전체를 같은 windowStart·detectedAt으로 돌려준다
      if (over.partition === i.position.partition && over.offset === i.position.offset) {
        return [...state.members.keys()].map((pid) => seed(pid, over.windowStartMs, over.detectedAtMs, over.evidenceCount));
      }
      // 문턱 뒤 새 pid는 그 pid 하나만. 집합은 문턱에서 멈추므로 evidenceCount는 문턱 값(하한)이다
      if (state.members.has(i.pid)) return [];
      return [seed(i.pid, over.windowStartMs, now, over.evidenceCount)];
    }

    state.members.set(i.pid, now);
    if (state.members.size < threshold) return [];
    state.over = {
      partition: i.position.partition,
      offset: i.position.offset,
      windowStartMs: windowStartOf(now),
      detectedAtMs: now,
      evidenceCount: state.members.size,
    };
    return [...state.members.keys()].map((pid) => seed(pid, state.over!.windowStartMs, state.over!.detectedAtMs, state.over!.evidenceCount));
  }
}
