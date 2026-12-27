// 새 결제 일시 정지 조회를 회차별 판단으로 바꾼다(docs/features/seat-hold.md §5 '정지 읽기'·'되돌리는 조건', BUILD_ORDER HOT-070·PRF-201, ADR-0085·ADR-0254 결정 5).
import type { Clock } from '@peaket/platform';
import { type EventPauseState, PAUSE_ANSWER_STALE_MS, PAUSE_OPEN_MIN_MS, PAUSE_READ_DEADLINE_MS, type PaymentPauseSource } from '../domain/hold-lifecycle.js';

export type PauseReadOutcome = 'ok' | 'stale' | 'failed';

/**
 * 정지 조회 한 번의 답을 회차별 상태로 바꾼다.
 * 열림은 연속 두 번이고 첫 열림에서 1초 [가정]가 지나야 인정한다(잠깐의 답 흔들림으로 열림을 서두르지 않게).
 * 조회 실패가 이어지면 PAUSE_ANSWER_STALE_MS까지는 마지막 정지 상태를 지키고, 그 뒤에는 열림으로 본다.
 * 상태는 이 프로세스 메모리에만 둔다(파드마다 따로 판단한다).
 */
export class HoldPauseView {
  /** 마지막으로 정지로 답한 회차 → 정지 시작 */
  readonly #paused = new Map<string, number>();
  /** 회차마다 연속 '열림' 답의 수 */
  readonly #openStreak = new Map<string, number>();
  /** 시작 시각을 모르는(0) 정지를 처음 본 시각 */
  readonly #firstSeen = new Map<string, number>();
  #answered = false;
  readonly #startedAt: number;
  /** 첫 '열림'을 본 시각(회차별). 연속 두 번이어도 이 시각에서 1초 [가정]가 지나야 되돌린다(L6) */
  readonly #firstOpenAt = new Map<string, number>();
  /** 연속 실패가 시작된 시각. 답을 받으면 지운다(L7) */
  #failingSince: number | undefined;

  constructor(
    private readonly source: PaymentPauseSource,
    private readonly clock: Clock,
    private readonly onRead?: (o: PauseReadOutcome) => void,
  ) {
    this.#startedAt = clock.now();
  }

  /** 이번 틱의 회차 판단을 돌려준다. 던지지 않는다 */
  async refresh(eventIds: readonly string[]): Promise<Map<string, EventPauseState>> {
    let answer;
    try {
      answer = eventIds.length > 0 ? await this.source.read(eventIds, { deadlineMs: PAUSE_READ_DEADLINE_MS }) : ({ status: 'OK', pauses: [] } as const);
    } catch {
      answer = { status: 'FAILED' } as const;
    }
    const now = this.clock.now();
    if (answer.status !== 'OK') return this.#onFailure(eventIds, now);
    this.onRead?.('ok');
    this.#answered = true;
    this.#failingSince = undefined;
    const paused = new Map(answer.pauses.map((p) => [p.eventId, p.pausedSinceMs]));
    return new Map(
      eventIds.map((id) => {
        const since = paused.get(id);
        return [id, since !== undefined ? this.#onPaused(id, since, now) : this.#onOpen(id, now)];
      }),
    );
  }

  /** 정지 답: 연속 열림을 지우고 정지로 적는다. 시작 시각을 모르면(0) 처음 본 시각을 쓴다 */
  #onPaused(id: string, since: number, now: number): EventPauseState {
    this.#openStreak.set(id, 0);
    this.#firstOpenAt.delete(id);
    if (since === 0 && !this.#firstSeen.has(id)) this.#firstSeen.set(id, now);
    const at = since === 0 ? this.#firstSeen.get(id)! : since;
    this.#paused.set(id, at);
    return { kind: 'PAUSED', sinceMs: at };
  }

  /** 열림 답: 연속 두 번이고 첫 열림에서 PAUSE_OPEN_MIN_MS가 지났을 때만 열림이다 */
  #onOpen(id: string, now: number): EventPauseState {
    this.#firstSeen.delete(id);
    const streak = (this.#openStreak.get(id) ?? 0) + 1;
    this.#openStreak.set(id, streak);
    if (!this.#firstOpenAt.has(id)) this.#firstOpenAt.set(id, now);
    const settled = streak >= 2 && now - this.#firstOpenAt.get(id)! >= PAUSE_OPEN_MIN_MS;
    if (!settled) return this.#lastKnown(id);
    this.#paused.delete(id);
    return { kind: 'OPEN' };
  }

  /** 조회 실패: PAUSE_ANSWER_STALE_MS까지는 마지막 정지를 지키고, 그 뒤에는 열림으로 본다 */
  #onFailure(eventIds: readonly string[], now: number): Map<string, EventPauseState> {
    // 답을 한 번도 못 받았으면 뜬 시각부터 잰다
    this.#failingSince ??= this.#answered ? now : this.#startedAt;
    const stale = now - this.#failingSince > PAUSE_ANSWER_STALE_MS;
    this.onRead?.(stale ? 'stale' : 'failed');
    // 조회 실패가 끼면 연속 열림을 처음부터 다시 센다(L6)
    this.#openStreak.clear();
    this.#firstOpenAt.clear();
    if (!stale) return new Map(eventIds.map((id) => [id, this.#lastKnown(id)]));
    for (const id of eventIds) this.#paused.delete(id);
    return new Map(eventIds.map((id) => [id, { kind: 'OPEN' }]));
  }

  /** 마지막으로 안 상태: 정지였으면 그 정지, 아니면 아직 모른다 */
  #lastKnown(id: string): EventPauseState {
    const last = this.#paused.get(id);
    return last !== undefined ? { kind: 'PAUSED', sinceMs: last } : { kind: 'UNSETTLED' };
  }
}
