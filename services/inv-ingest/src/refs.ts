// 계정 연결 값 묶음(docs/streaming.md §6.4 '계정의 연결 값', ADR-0171 결정 4, LCH-240, F-04-10).
// identity-svc BatchGetInvestigationRefs를 500개 [가정]씩 부르고, 파드 메모리에 10분 [가정] 캐시한다.
// 답하지 않으면 그 묶음만 1분 [가정] 뒤에 다시 묻고, 사건 적재는 멈추지 않는다. 값은 inv_link에만 싣는다(분석 저장소로 보내지 않는다).
export interface InvestigationRefs {
  accountId: string;
  contactRefs: string[];
  deviceRefs: string[];
  identityConflicts: { otherAccountId: string; attemptedAt: number }[];
}

export interface AccountRefSource {
  get(accountIds: readonly string[]): Promise<InvestigationRefs[]>;
}

export interface BatchRefOptions {
  batchSize?: number;
  cacheTtlMs?: number;
  retryMs?: number;
  clock?: () => number;
}

/** 한 번에 묻는 계정 수 [가정](proto: 500개를 넘으면 INVALID_ARGUMENT) */
export const REF_BATCH = 500;
/** 캐시 수명 [가정] */
export const REF_CACHE_MS = 10 * 60_000;
/** 실패한 묶음을 다시 묻는 간격 [가정] */
export const REF_RETRY_MS = 60_000;

export class BatchRefResolver {
  readonly #source: AccountRefSource;
  readonly #batchSize: number;
  readonly #ttl: number;
  readonly #retry: number;
  readonly #clock: () => number;
  readonly #sweepEvery: number;
  readonly #cache = new Map<string, { refs: InvestigationRefs; at: number }>();
  readonly #retryAt = new Map<string, number>();
  #lastSweepAt = Number.NEGATIVE_INFINITY;

  constructor(source: AccountRefSource, o: BatchRefOptions = {}) {
    this.#source = source;
    this.#batchSize = o.batchSize ?? REF_BATCH;
    this.#ttl = o.cacheTtlMs ?? REF_CACHE_MS;
    this.#retry = o.retryMs ?? REF_RETRY_MS;
    this.#clock = o.clock ?? Date.now;
    // 만료 삭제는 조회 때 하되, 캐시가 큰 회차에서 매번 전체를 훑지 않게 1분(다시 묻는 간격)에 한 번만 한다.
    this.#sweepEvery = Math.max(1, Math.min(this.#ttl, REF_RETRY_MS));
  }

  /** 지금 남아 있는 캐시 항목 수(만료 삭제를 시험·계측으로 확인한다). */
  get cacheSize(): number {
    return this.#cache.size;
  }

  /** 다시 묻기를 기다리는 계정 수(실패 기억이 무한히 늘지 않는지 시험한다). */
  get retrySize(): number {
    return this.#retryAt.size;
  }

  /** 10분 TTL을 지난 항목을 지운다(계획 F-04-10 §14.4 4). 지우지 않으면 100만 계정 회차에서 파드 메모리가 계속 는다. */
  #sweep(now: number): void {
    if (now - this.#lastSweepAt < this.#sweepEvery) return;
    this.#lastSweepAt = now;
    for (const [id, hit] of this.#cache) {
      if (now - hit.at >= this.#ttl) this.#cache.delete(id);
    }
    // 다시 묻기 시각이 지난 실패 기억도 지운다. 남겨 두면 실패한 계정 수만큼 영원히 쌓인다.
    for (const [id, at] of this.#retryAt) if (at <= now) this.#retryAt.delete(id);
  }

  /** 묶음 하나를 물어 캐시와 out에 담는다. 실패하면 던지지 않고 그 묶음을 다시 물을 시각만 적는다 */
  async #askBatch(batch: readonly string[], out: Map<string, InvestigationRefs>): Promise<void> {
    try {
      const items = await this.#source.get(batch);
      const at = this.#clock();
      for (const refs of items) {
        this.#cache.set(refs.accountId, { refs, at });
        this.#retryAt.delete(refs.accountId);
        if (batch.includes(refs.accountId)) out.set(refs.accountId, refs);
      }
      for (const id of batch) this.#retryAt.delete(id);
    } catch {
      const at = this.#clock() + this.#retry;
      for (const id of batch) this.#retryAt.set(id, at);
    }
  }

  /**
   * 계정 ID 목록의 연결 값을 돌려준다. 캐시에 있는 것은 다시 묻지 않고, 없는 것만 batchSize씩 나눠 묻는다.
   * 묻기에 실패한 묶음은 retryMs 동안 건너뛰며(그동안 inv_link를 만들지 않는다), 사건 적재는 멈추지 않는다.
   */
  async resolve(accountIds: readonly string[]): Promise<Map<string, InvestigationRefs>> {
    const now = this.#clock();
    this.#sweep(now);
    const out = new Map<string, InvestigationRefs>();
    const missing: string[] = [];
    for (const id of new Set(accountIds)) {
      if (!id) continue;
      const hit = this.#cache.get(id);
      if (hit && now - hit.at < this.#ttl) {
        out.set(id, hit.refs);
        continue;
      }
      const retry = this.#retryAt.get(id);
      if (retry !== undefined && retry > now) continue;
      missing.push(id);
    }
    for (let i = 0; i < missing.length; i += this.#batchSize) {
      await this.#askBatch(missing.slice(i, i + this.#batchSize), out);
    }
    return out;
  }
}
