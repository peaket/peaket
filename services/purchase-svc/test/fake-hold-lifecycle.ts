// 홀드 수명 포트(HoldLifecycle)의 시험 대역. 쓰임새(ManageHolds와 그 위의 EndPurchaseSession·SessionSweeper) 시험이 Lua 한 번의 결과를 정해 넣고, 무엇을 어떤 인자로 불렀는지 본다.
// - 타입 짝: 포트를 implements한다. 포트의 메서드나 결과 모양이 바뀌면 타입 검사가 잡는다.
// - 답의 출처: 결과 종류와 모양은 정본 docs/features/seat-hold.md §3·§5와 계획 FIX-hold-list-atomic-2026-12-22 §3.1·§3.2, FIX-hold-overlap-2026-12-23 §3.2의 것이다(지어낸 모양이 아니다).
// - 행동 짝: 어느 조건에서 그 결과가 나는지는 진짜 Lua로 도는 test-int/hold-lifecycle*.int.test.ts·hold-list.int.test.ts가 본다. 여기서는 Lua를 흉내 내지 않는다.
// 답을 정하지 않은 연산을 부르면 던진다. 시험이 모르는 호출이 조용히 지나가지 않게 한다. 너무 많이 불러도 던진다: 답이 바로 오므로 끝없는 되풀이는 시간 초과로도 끝나지 않는다.
import type {
  HeldSeatsResult,
  HoldAmendInput,
  HoldAmendResult,
  HoldExtendResult,
  HoldFreezeResult,
  HoldGraceResult,
  HoldLifecycle,
  HoldMarkResult,
  HoldMemberPage,
  HoldReadResult,
  HoldReleaseOptions,
  HoldReleaseResult,
  HoldTarget,
  SeatCallOptions,
} from '../src/modules/inventory/index.js';

/** 구매 세션의 홀드 하나(홀드 좌석 목록의 h:{holdId} 칸을 나눈 것) */
export interface HeldEntry {
  holdId: string;
  seatIds: string[];
}

/** 목록 읽기(heldSeats)의 OK 답: 목록에 적힌 좌석 ID들(적힌 차례) */
export const listOf = (...seatIds: string[]): HeldSeatsResult => ({ kind: 'OK', seatIds });

/** 연산마다 줄 답. 부를 때마다 앞에서 하나씩 쓰고, 하나 남으면 그 답을 계속 준다. Error면 던진다 */
export interface LifecycleAnswers {
  heldSeats: (HeldSeatsResult | Error)[];
  sessionHolds: (readonly HeldEntry[] | Error)[];
  closeSession: (readonly HeldEntry[] | Error)[];
  read: (HoldReadResult | Error)[];
  release: (HoldReleaseResult | Error)[];
  extend: (HoldExtendResult | Error)[];
  grace: (HoldGraceResult | Error)[];
  amend: (HoldAmendResult | Error)[];
  markOrdered: (HoldMarkResult | Error)[];
}

export type LifecycleOp = keyof LifecycleAnswers;

/** 대역 하나가 받을 수 있는 호출 수. 쓰임새 하나는 세 번까지만 다시 부르므로 넘으면 되풀이가 끝나지 않는 것이다 */
const MAX_CALLS = 100;

export class FakeHoldLifecycle implements HoldLifecycle {
  /** 부른 차례대로: 연산과 인자 그대로 */
  readonly calls: { op: LifecycleOp; args: readonly unknown[] }[] = [];
  readonly #answers: LifecycleAnswers;

  /**
   * @param answers 받은 배열은 복사해 쓴다(시험의 표에 적은 답을 여러 시험이 나눠 써도 섞이지 않는다)
   * @param onCall 부를 때마다 답하기 바로 전에 연산 이름을 받는다(다른 포트와의 차례를 보거나 그사이 시간이 흐르게 할 때)
   */
  constructor(
    answers: Partial<LifecycleAnswers> = {},
    private readonly onCall?: (op: LifecycleOp) => void,
  ) {
    const copy = <T>(list: readonly T[] | undefined): T[] => [...(list ?? [])];
    this.#answers = {
      heldSeats: copy(answers.heldSeats),
      sessionHolds: copy(answers.sessionHolds),
      closeSession: copy(answers.closeSession),
      read: copy(answers.read),
      release: copy(answers.release),
      extend: copy(answers.extend),
      grace: copy(answers.grace),
      amend: copy(answers.amend),
      markOrdered: copy(answers.markOrdered),
    };
  }

  /** 부른 연산 이름(차례대로) */
  ops(): LifecycleOp[] {
    return this.calls.map((c) => c.op);
  }

  /** 그 연산에 넘긴 인자(부른 차례대로) */
  args(op: LifecycleOp): readonly unknown[][] {
    return this.calls.filter((c) => c.op === op).map((c) => [...c.args]);
  }

  /** 그 연산에 넘긴 홀드(부른 차례대로). 홀드를 받는 연산에만 쓴다 */
  targets(op: 'read' | 'release' | 'extend' | 'grace' | 'amend' | 'markOrdered'): HoldTarget[] {
    return this.args(op).map((a) => a[0] as HoldTarget);
  }

  #take<K extends LifecycleOp>(op: K, args: readonly unknown[]): Exclude<LifecycleAnswers[K][number], Error> {
    this.calls.push({ op, args });
    if (this.calls.length > MAX_CALLS) throw new Error(`홀드 수명 연산을 ${MAX_CALLS}번 넘게 불렀다(끝나지 않는 되풀이): ${op}`);
    this.onCall?.(op);
    const queue: LifecycleAnswers[K][number][] = this.#answers[op];
    if (queue.length === 0) throw new Error(`시험이 답을 정하지 않은 연산이다: ${op}`);
    const answer = queue.length > 1 ? queue.shift()! : queue[0]!;
    if (answer instanceof Error) throw answer;
    return answer as Exclude<LifecycleAnswers[K][number], Error>;
  }

  async heldSeats(eventId: string, purchaseSessionId: string, holdId: string, o?: SeatCallOptions): Promise<HeldSeatsResult> {
    const a = this.#take('heldSeats', [eventId, purchaseSessionId, holdId, o]);
    return a.kind === 'OK' ? listOf(...a.seatIds) : a;
  }

  async sessionHolds(eventId: string, purchaseSessionId: string, o?: SeatCallOptions): Promise<HeldEntry[]> {
    return this.#take('sessionHolds', [eventId, purchaseSessionId, o]).map((h) => ({ holdId: h.holdId, seatIds: [...h.seatIds] }));
  }

  async closeSession(eventId: string, purchaseSessionId: string, o?: SeatCallOptions): Promise<HeldEntry[]> {
    return this.#take('closeSession', [eventId, purchaseSessionId, o]).map((h) => ({ holdId: h.holdId, seatIds: [...h.seatIds] }));
  }

  async read(t: HoldTarget, o?: SeatCallOptions): Promise<HoldReadResult> {
    return this.#take('read', [t, o]);
  }

  async release(t: HoldTarget, keepUntilMs: number, o?: HoldReleaseOptions): Promise<HoldReleaseResult> {
    return this.#take('release', [t, keepUntilMs, o]);
  }

  async extend(t: HoldTarget, o?: SeatCallOptions): Promise<HoldExtendResult> {
    return this.#take('extend', [t, o]);
  }

  async grace(t: HoldTarget, o?: SeatCallOptions): Promise<HoldGraceResult> {
    return this.#take('grace', [t, o]);
  }

  async amend(t: HoldTarget, change: HoldAmendInput, keepUntilMs: number, o?: SeatCallOptions): Promise<HoldAmendResult> {
    return this.#take('amend', [t, change, keepUntilMs, o]);
  }

  async markOrdered(t: HoldTarget, maxStayMs: number, keepUntilMs: number, o?: SeatCallOptions): Promise<HoldMarkResult> {
    return this.#take('markOrdered', [t, maxStayMs, keepUntilMs, o]);
  }

  // 결제 정지 멈춤은 만료 반복(ExpirySweeper)의 일이라 이 쓰임새들이 부르지 않는다
  async orderedPage(): Promise<HoldMemberPage> {
    throw new Error('이 대역은 결제 정지 멈춤을 다루지 않는다');
  }
  async frozenPage(): Promise<HoldMemberPage> {
    throw new Error('이 대역은 결제 정지 멈춤을 다루지 않는다');
  }
  async frozenCount(): Promise<number> {
    throw new Error('이 대역은 결제 정지 멈춤을 다루지 않는다');
  }
  async freeze(): Promise<HoldFreezeResult> {
    throw new Error('이 대역은 결제 정지 멈춤을 다루지 않는다');
  }
  async thaw(): Promise<HoldFreezeResult> {
    throw new Error('이 대역은 결제 정지 멈춤을 다루지 않는다');
  }
}
