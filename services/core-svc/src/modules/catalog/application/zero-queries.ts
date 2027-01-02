// 유스케이스: 결과 0건 검색어 주간 목록(docs/features/search.md §11 '0건 검색어 목록', ADR-0414, BUILD_ORDER HOT-280 잔여).
// - ZeroQueryRecorder: 검색(SearchCatalog)이 search_query 줄과 같은 가린 검색어와 결과 수를 넘기면, 0건만 파드 안에서 (주, 검색어)마다 센다.
//   60초 [가정]마다(서비스 프로세스 main.ts가 start) 모은 수를 저장소에 한 번에 더하고 보존이 지난 줄을 지운다. 검색마다 DB에 쓰지 않는다.
//   서로 다른 검색어는 500개 [가정]까지만 모으고, 넘은 새 검색어는 버리고 search_zero_query_dropped_total로 센다(무작위 입력이 메모리·표를 키우지 않게).
//   더하기가 실패하면 모은 수를 되돌려 다음 차례에 더한다(상한 안에서). 계정·IP·요청 ID는 받지도 두지도 않는다.
// - ZeroQueryReport: 관제 목록(openapi listOpsSearchZeroResultQueries). 그 주에 5번 [가정] 이상, 많은 차례로 50개. weekStart가 없으면 지난주다.
import { Inject, Injectable, Optional } from '@nestjs/common';
import { CLOCK, type Clock, Counter, PLATFORM_LOGGER, type PlatformLogger, type Registry, RequestValidationError } from '@peaket/platform';
import { ZERO_RESULT_MIN, ZERO_RESULT_TOP } from '../domain/search.js';
import { countableZeroQuery, isWeekStart, kstWeekStartOf, previousWeekStartOf, ZERO_QUERY_STORE, zeroQueryPurgeOf, type ZeroQueryCount, type ZeroQueryStore } from '../domain/zero-queries.js';

/** 파드 안에서 모으는 서로 다른 (주, 검색어) 상한(500개 [가정]) */
export const ZERO_QUERY_BUFFER_MAX = 500;
/** 모은 수를 저장소에 더하는 주기(60초 [가정]) */
export const ZERO_QUERY_FLUSH_MS = 60_000;

@Injectable()
export class ZeroQueryRecorder {
  #pending = new Map<string, ZeroQueryCount>();
  #timer: ReturnType<typeof setInterval> | undefined;
  #busy = false;
  readonly #dropped = new Counter({
    name: 'search_zero_query_dropped_total',
    help: '파드 안 0건 검색어 모음이 상한(500개)에 차서 버린 검색 수',
    registers: [],
  });

  constructor(
    @Inject(ZERO_QUERY_STORE) private readonly store: ZeroQueryStore,
    @Inject(CLOCK) private readonly clock: Clock,
    @Optional() @Inject(PLATFORM_LOGGER) private readonly logger?: Pick<PlatformLogger, 'warn'>,
  ) {}

  register(registry: Registry): this {
    registry.registerMetric(this.#dropped);
    return this;
  }

  /** 검색 한 번. query는 search_query 줄의 값(정규화 → 가리기 → 50자)이다. 결과가 있거나 셀 수 없는 검색어면 아무것도 하지 않는다 */
  record(query: string, results: number): void {
    if (results !== 0 || !countableZeroQuery(query)) return;
    this.#add({ weekStart: kstWeekStartOf(this.clock.now()), query, count: 1 });
  }

  /**
   * 모은 수를 저장소에 더하고(한 번), 보존이 지난 줄을 지운다. 모음은 부르는 순간 비운다(겹쳐 불러도 같은 수를 두 번 더하지 않는다).
   * 더하기가 실패하면 모은 수를 되돌리고 그 오류로 끝난다. 지우기 실패는 기록만 한다(다음 차례에 다시 지운다)
   */
  async flush(): Promise<{ added: number; purged: number }> {
    const batch = [...this.#pending.values()];
    this.#pending = new Map();
    const at = this.clock.now();
    if (batch.length > 0) {
      try {
        await this.store.add(batch, new Date(at));
      } catch (e) {
        for (const c of batch) this.#add(c);
        throw e;
      }
    }
    let purged = 0;
    try {
      purged = await this.store.purge(zeroQueryPurgeOf(at));
    } catch (e) {
      this.#warn('search_zero_query_purge_failed', e);
    }
    return { added: batch.length, purged };
  }

  /** 주기 일을 건다(main.ts). 겹쳐 돌지 않게 앞 차례가 끝나지 않았으면 건너뛴다 */
  start(): void {
    this.stopTimer();
    const t = setInterval(() => {
      if (this.#busy) return;
      this.#busy = true;
      this.flush()
        .catch((e: unknown) => this.#warn('search_zero_query_flush_failed', e))
        .finally(() => {
          this.#busy = false;
        });
    }, ZERO_QUERY_FLUSH_MS);
    t.unref?.();
    this.#timer = t;
  }

  stopTimer(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = undefined;
  }

  /** 끌 때: 주기 일을 멈추고 남은 수를 한 번 더한다(실패는 기록만) */
  async stop(): Promise<void> {
    this.stopTimer();
    try {
      await this.flush();
    } catch (e) {
      this.#warn('search_zero_query_flush_failed', e);
    }
  }

  #add(c: ZeroQueryCount): void {
    const key = `${c.weekStart}|${c.query}`;
    const had = this.#pending.get(key);
    if (had) {
      had.count += c.count;
      return;
    }
    if (this.#pending.size >= ZERO_QUERY_BUFFER_MAX) {
      this.#dropped.inc(c.count);
      return;
    }
    this.#pending.set(key, { ...c });
  }

  #warn(event: string, e: unknown): void {
    try {
      this.logger?.warn({ event, err: e instanceof Error ? e.name : 'unknown' }, '0건 검색어 모음을 저장소에 반영하지 못했다(다음 차례에 다시 한다)');
    } catch {
      // 기록 실패는 처리를 바꾸지 않는다
    }
  }
}

export interface ZeroQueryWeek {
  weekStart: string;
  minCount: number;
  items: { query: string; count: number }[];
}

@Injectable()
export class ZeroQueryReport {
  constructor(
    @Inject(ZERO_QUERY_STORE) private readonly store: ZeroQueryStore,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** 그 주(월요일 KST 날짜) 목록. 없으면 지난주. 월요일이 아니면 400(validation-failed) */
  async week(weekStart?: string): Promise<ZeroQueryWeek> {
    const week = weekStart ?? previousWeekStartOf(this.clock.now());
    if (!isWeekStart(week)) throw new RequestValidationError('weekStart', [{ parameter: 'weekStart', code: 'format' }]);
    const items = await this.store.top(week, { min: ZERO_RESULT_MIN, limit: ZERO_RESULT_TOP });
    return { weekStart: week, minCount: ZERO_RESULT_MIN, items };
  }
}
