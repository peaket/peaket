// 다시 가입한 사람이 앞 계정으로 산 수(ADR-0633). 좌석을 잡는 길에서 부르므로 회차마다 목록을 메모리에 두고 뒤에서 새로 읽는다.
// 목록은 '산 표를 양도하고 탈퇴한 사람'뿐이라 작다. 탈퇴 → 가입 → 본인확인 → 대기열을 지나야 다시 살 수 있어 30초 늦어도 된다.
// DB를 읽지 못하면 아는 목록으로 답하고, 처음이면 0이다: 이 확인 때문에 모두의 판매를 멈추지 않는다.
import type { Clock } from '@peaket/platform';
import { type PriorPurchase, type PriorPurchaseCounts, priorSeatsOf, type WithdrawnBuyerStore } from '../domain/withdrawn-buyer.js';

/** 목록을 다시 읽는 간격 [가정] */
export const PRIOR_PURCHASES_TTL_MS = 30_000;
/** 처음 읽거나 목록이 오래됐을 때 기다리는 상한 [가정]. 넘으면 이번 요청은 아는 목록(없으면 0)으로 답하고 읽기는 이어진다 */
export const PRIOR_PURCHASES_WAIT_MS = 100;
/** 기억하는 회차 수 상한 [가정] */
const MAX_EVENTS = 1_000;

interface Listed {
  rows: readonly PriorPurchase[];
  /** 이 시각이 지나면 다시 읽는다 */
  staleAtMs: number;
}

export class CachedPriorPurchases implements PriorPurchaseCounts {
  readonly #listed = new Map<string, Listed>();
  readonly #loading = new Map<string, Promise<void>>();

  constructor(
    private readonly d: {
      readonly store: Pick<WithdrawnBuyerStore, 'priorPurchasesOf'>;
      readonly clock: Pick<Clock, 'now'>;
      readonly onError: (err: unknown) => void;
    },
  ) {}

  async countOf(eventId: string, pids: readonly string[]): Promise<number> {
    if (pids.length === 0) return 0;
    // 처음 묻는 회차는 아주 오래된 것과 같다
    const overdueMs = this.d.clock.now() - (this.#listed.get(eventId)?.staleAtMs ?? Number.NEGATIVE_INFINITY);
    if (overdueMs >= 0) {
      const load = this.#load(eventId);
      // 물을 때만 새로 읽으므로, 한산한 회차의 목록은 몇 시간 전 것일 수 있다. 그때는 옛 답을 쓰지 않고 새 목록을 기다린다
      if (overdueMs >= PRIOR_PURCHASES_TTL_MS) await waitAtMost(load, PRIOR_PURCHASES_WAIT_MS);
    }
    return priorSeatsOf(this.#listed.get(eventId)?.rows ?? [], pids);
  }

  /** 같은 회차는 한 번에 하나만 읽는다. 실패해도 다음 간격까지 다시 두드리지 않는다. 던지지 않는다 */
  #load(eventId: string): Promise<void> {
    const running = this.#loading.get(eventId);
    if (running) return running;
    const load = this.d.store
      .priorPurchasesOf(eventId)
      .catch((err: unknown) => {
        this.d.onError(err);
        return this.#listed.get(eventId)?.rows ?? [];
      })
      .then((rows) => this.#keep(eventId, rows))
      .finally(() => this.#loading.delete(eventId));
    this.#loading.set(eventId, load);
    return load;
  }

  #keep(eventId: string, rows: readonly PriorPurchase[]): void {
    this.#listed.delete(eventId);
    this.#listed.set(eventId, { rows, staleAtMs: this.d.clock.now() + PRIOR_PURCHASES_TTL_MS });
    if (this.#listed.size > MAX_EVENTS) this.#listed.delete(this.#listed.keys().next().value!);
  }
}

async function waitAtMost(work: Promise<void>, ms: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([work, new Promise<void>((resolve) => (timer = setTimeout(resolve, ms)))]);
  clearTimeout(timer);
}
