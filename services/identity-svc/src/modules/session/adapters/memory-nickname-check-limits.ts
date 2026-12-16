// 닉네임 확인의 세션별 요청 수(메모리, 로컬·시험. 운영은 RedisNicknameCheckLimits). ADR-0235 결정 5.
import type { Clock } from '@peaket/platform';
import type { NicknameCheckLimits } from '../domain/ports.js';
import { NICKNAME_CHECK_LIMIT, NICKNAME_CHECK_WINDOW_MS } from '../domain/signup.js';

export class MemoryNicknameCheckLimits implements NicknameCheckLimits {
  readonly #windows = new Map<string, { count: number; until: number }>();

  constructor(private readonly clock: Clock) {}

  /**
   * 이번 요청을 세션의 60초 창에 세고, 창 안의 요청 수가 한도(30) 이하이면 허용한다.
   * 창은 처음 요청에서 열리고 60초가 지나면 새로 연다(고정 창). 넘으면 이 창이 끝날 때까지 남은 시간을 retryAfterMs로 준다.
   */
  async allow(sessionId: string) {
    const now = this.clock.now();
    let w = this.#windows.get(sessionId);
    if (!w || w.until <= now) {
      w = { count: 0, until: now + NICKNAME_CHECK_WINDOW_MS };
      this.#windows.set(sessionId, w);
    }
    w.count++;
    return w.count <= NICKNAME_CHECK_LIMIT ? ({ allowed: true } as const) : ({ allowed: false, retryAfterMs: Math.max(1, w.until - now) } as const);
  }
}
