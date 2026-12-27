// 유스케이스: 판매 자격 명단 정비 일 둘(ADR-0261 결정 7·9·13, BUILD_ORDER HOT-250). core-svc relay 프로세스의 정비 리더가 하루 한 번 돈다(platform MaintenanceRunner).
// 정비 역할(core_maintenance) 연결로 모든 테넌트의 명단을 다룬다.
// - sale-eligibility-purge: 파기 시각(destroy_due_at) ≤ 지금인 명단의 구성원을 5,000행 [가정]씩 지우고 명단 행을 지우며 지운 기록(새 사본 판)을 남긴 뒤 사본 지우기를 넘긴다.
//   DB 행은 파기 시각이 지난 뒤 첫 정비에 지워진다(하루 [가정]까지 늦을 수 있다). 사본 지우기가 하나라도 실패하면 일을 실패로 끝낸다(지운 기록은 남아 다음 정비가 다시 지운다, 리뷰 S1).
//   두 시간 [가정] 지난 올리기 기록도 지운다(리뷰 S5).
// - sale-eligibility-copy: 지운 기록의 사본 지우기를 다시 하고, 넘긴 판(copied_seq)이 사본 판(copy_seq)보다 작은 명단(파기 시각 전)을 다시 넘긴다. 회차·수명은 넘기는 지금의
//   규칙·회차로 계산한다(리뷰 H1). 넘겼는데 대기열에서 사라진 사본도 찾아 같은 판으로 다시 넣는다(ADR-0265 결정 4). relay가 10분마다 같은 일을 한 번 더 부른다.
//   하나라도 못 넘기면 일을 실패로 끝내 정비 실패 지표에 남긴다. 사본을 쓰는 쪽이 이어지지 않았으면 구성원을 읽지 않고 넘길 수만 센다(리뷰 C1).
// 넘기지 못한 명단과 다시 지울 기록의 수를 sale_eligibility_copy_pending으로 낸다(리뷰 C2). 기록에는 명단 수·판·결과만 싣고 구성원 계정 ID는 넣지 않는다.
import type { Clock, MaintenanceTask } from '@peaket/platform';
import type { SaleEligibilityCopy } from '../domain/eligibility-ports.js';
import { MEMBER_CHUNK, UPLOAD_LOG_KEEP_MS } from '../domain/sale-eligibility.js';
import type { MaintenanceList, PendingDrop, SaleMaintenanceStore } from '../domain/sale-ports.js';
import { SaleEligibilityMetrics } from './sale-eligibility-metrics.js';

/** 사본 다시 넘기기를 부르는 간격 [가정](ADR-0265 결정 4, docs/data.md `eligv`) */
export const ELIGIBILITY_COPY_EVERY_MS = 10 * 60_000;

/** 한 번에 읽는 명단 수 [가정] */
const LIST_BATCH = 100;

type Log = { info?(o: object, msg?: string): void; warn(o: object, msg?: string): void };

export function saleEligibilityMaintenanceTasks(store: SaleMaintenanceStore, copy: SaleEligibilityCopy, clock: Clock, logger?: Log, metrics: SaleEligibilityMetrics = new SaleEligibilityMetrics()): MaintenanceTask[] {
  const maintenance = new EligibilityMaintenance(store, copy, clock, logger, metrics);
  return [
    { name: 'sale-eligibility-purge', when: 'daily', run: (signal) => maintenance.purgeExpired(signal) },
    { name: 'sale-eligibility-copy', when: 'daily', run: (signal) => maintenance.syncCopies(signal) },
  ];
}

const dropKeyOf = (d: PendingDrop): string => `${d.productionId}:${d.listKey}:${d.copySeq}`;
const copyKeyOf = (l: MaintenanceList): string => `${l.id}:${l.copySeq}`;

class EligibilityMaintenance {
  constructor(
    private readonly store: SaleMaintenanceStore,
    private readonly copy: SaleEligibilityCopy,
    private readonly clock: Clock,
    private readonly logger: Log | undefined,
    private readonly metrics: SaleEligibilityMetrics,
  ) {}

  /** sale-eligibility-purge: 파기 시각이 지난 명단과 오래된 올리기 기록을 지운다 */
  async purgeExpired(signal?: AbortSignal) {
    let purged = 0;
    let dropFailed = 0;
    const uploadsDeleted = await this.store.deleteUploadsBefore(new Date(this.clock.now() - UPLOAD_LOG_KEEP_MS));
    const skipped = new Set<string>();
    for (;;) {
      if (signal?.aborted) break;
      const due = (await this.store.dueForPurge(this.#now(), LIST_BATCH + skipped.size)).filter((l) => !skipped.has(l.id));
      if (due.length === 0) break;
      for (const l of due) {
        if (signal?.aborted) break;
        const out = await this.store.purge(l, this.#now(), MEMBER_CHUNK, signal);
        if (!out) {
          // 그 사이 파기 시각이 늦춰졌다(다음 정비가 다시 본다)
          skipped.add(l.id);
          continue;
        }
        purged++;
        // 사본을 쓰는 쪽이 없으면 지운 기록만 남긴다(사본 정비가 수를 센다)
        if (this.copy.connected && !(await this.#dropOne({ productionId: l.productionId, listKey: l.key, copySeq: out.copySeq }, out.eventIds))) dropFailed++;
      }
    }
    await this.#reportPending();
    if (dropFailed > 0) throw new Error(`파기한 판매 자격 명단 ${purged}개 가운데 사본 지우기 ${dropFailed}개를 넘기지 못했다`);
    return { purged, dropFailed, uploadsDeleted };
  }

  /** sale-eligibility-copy: 밀린 사본 지우기 → 밀린 사본 넣기 → 대기열에서 사라진 사본 다시 넣기 */
  async syncCopies(signal?: AbortSignal) {
    if (!this.copy.connected) {
      // 대기열 Redis 주소가 없다: 50만 행 구성원을 읽지 않고 넘길 수만 지표로 낸다(리뷰 C1·D5)
      const pending = await this.#reportPending();
      this.#warn({ event: 'sale_eligibility_copy_unwired', pending }, '대기열 Redis 주소가 없어 판매 자격 명단 사본을 넘기지 않았다');
      return { unwired: true, pending };
    }
    const drops = await this.#retryDrops(signal);
    const copies = await this.#retryCopies(signal);
    const missing = await this.#restoreMissing(signal);
    const failed = drops.failed + copies.failed + missing.failed;
    await this.#reportPending();
    if (failed > 0) throw new Error(`판매 자격 명단 사본 ${failed}개를 넘기지 못했다`);
    return { copied: copies.copied, dropped: drops.dropped, restored: missing.restored };
  }

  /** 남은 지운 기록을 한 번씩 다시 넘긴다 */
  async #retryDrops(signal?: AbortSignal): Promise<{ dropped: number; failed: number }> {
    let dropped = 0;
    let failed = 0;
    const tried = new Set<string>();
    for (;;) {
      if (signal?.aborted) break;
      const drops = (await this.store.pendingDrops(LIST_BATCH + tried.size)).filter((d) => !tried.has(dropKeyOf(d)));
      if (drops.length === 0) break;
      for (const d of drops) {
        if (signal?.aborted) break;
        tried.add(dropKeyOf(d));
        if (await this.#dropOne(d)) dropped++;
        else failed++;
      }
    }
    return { dropped, failed };
  }

  /** 넘긴 판이 뒤처진 명단을 한 번씩 다시 넘긴다 */
  async #retryCopies(signal?: AbortSignal): Promise<{ copied: number; failed: number }> {
    let copied = 0;
    let failed = 0;
    const tried = new Set<string>();
    for (;;) {
      if (signal?.aborted) break;
      const pending = (await this.store.pendingCopies(this.#now(), LIST_BATCH + tried.size)).filter((l) => !tried.has(copyKeyOf(l)));
      if (pending.length === 0) break;
      for (const l of pending) {
        if (signal?.aborted) break;
        tried.add(copyKeyOf(l));
        const result = await this.#putOne(l);
        if (result === 'ok') copied++;
        if (result === 'failed') failed++;
      }
    }
    return { copied, failed };
  }

  /** 넘긴 명단 가운데 대기열에 사본이 없는 것을 다시 넣는다 */
  async #restoreMissing(signal?: AbortSignal): Promise<{ restored: number; failed: number }> {
    let restored = 0;
    let failed = 0;
    let afterId: string | undefined;
    for (;;) {
      const lists = await this.store.copiedLists(this.#now(), LIST_BATCH, afterId);
      for (const l of lists) {
        if (signal?.aborted) return { restored, failed };
        if (!(await this.copy.isMissing({ eventIds: await this.store.copyEventIds(l), listKey: l.key }))) continue;
        this.#warn({ event: 'sale_eligibility_copy_missing', productionId: l.productionId, listKey: l.key, copySeq: l.copySeq }, '대기열에 판매 자격 명단 사본이 없어 다시 넣는다');
        const result = await this.#putOne(l);
        if (result === 'ok') restored++;
        if (result === 'failed') failed++;
      }
      if (lists.length < LIST_BATCH) return { restored, failed };
      afterId = lists.at(-1)!.id;
    }
  }

  /** 지운 기록 하나의 사본 지우기(성공하면 기록을 지운다). 실패하면 false */
  async #dropOne(d: PendingDrop, eventIds?: string[]): Promise<boolean> {
    try {
      await this.copy.drop({ eventIds: eventIds ?? (await this.store.dropEventIds(d.productionId)), listKey: d.listKey, version: d.copySeq });
      await this.store.dropDone(d);
      this.metrics.copy('ok');
      return true;
    } catch (e) {
      this.metrics.copy('failed');
      this.#warn({ event: 'sale_eligibility_copy_failed', op: 'drop', productionId: d.productionId, listKey: d.listKey, copySeq: d.copySeq, err: (e as Error).name }, '판매 자격 명단 사본 지우기를 넘기지 못했다(다음 정비가 다시 지운다)');
      return false;
    }
  }

  /** 명단 하나를 대기열에 넣는다. 그 사이 판이 바뀌었으면 하지 않는다(새 판이 따로 넘어간다) */
  async #putOne(l: MaintenanceList): Promise<'ok' | 'failed' | 'changed'> {
    const data = await this.store.copyData(l);
    if (!data) return 'changed';
    try {
      await this.copy.put({ productionId: l.productionId, eventIds: data.eventIds, listKey: l.key, version: l.copySeq, accountIds: data.accountIds, expiresAt: data.expiresAt });
      await this.store.markCopied(l.id, l.copySeq);
      this.metrics.copy('ok');
      return 'ok';
    } catch (e) {
      this.metrics.copy('failed');
      this.#warn({ event: 'sale_eligibility_copy_failed', op: 'put', productionId: l.productionId, listKey: l.key, copySeq: l.copySeq, err: (e as Error).name }, '판매 자격 명단 사본을 다시 넘기지 못했다');
      return 'failed';
    }
  }

  /** 넘기지 못한 명단과 다시 지울 기록의 수를 지표로 내고 돌려준다 */
  async #reportPending(): Promise<number> {
    const n = (await this.store.countPendingCopies(this.#now())) + (await this.store.countPendingDrops());
    this.metrics.pending(n);
    return n;
  }

  #warn(o: object, msg: string): void {
    try {
      this.logger?.warn(o, msg);
    } catch {
      // 기록 실패는 정비를 바꾸지 않는다
    }
  }

  #now(): Date {
    return new Date(this.clock.now());
  }
}
