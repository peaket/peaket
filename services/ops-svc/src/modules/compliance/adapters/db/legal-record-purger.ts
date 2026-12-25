// 법정 기록 파기들의 공통 차례: 역할 바꾸기 → 보전 표시 잠금 → 고르고 지우기(배치마다 한 트랜잭션), 드라이런, 실패 기록.
// 보전 표시의 원본은 retention_hold다(ADR-0586). 표시를 거는 쪽과 같은 잠금 안에서 지우므로, 거는 중이면 끝난 뒤에 고르고 지우는 중이면 거는 쪽이 '이미 지웠다'를 받는다.
import { type SQL, sql } from 'drizzle-orm';
import { type Clock, type Database, type DbTransaction, systemClock } from '@peaket/platform';
import { lockLegalRecordHolds, openHoldOn } from '../../../retention-holds/index.js';
import { recordPurgeFailure } from './purge-failure.js';

export interface LegalRecordPurgeOptions {
  /** 트랜잭션마다 SET LOCAL ROLE ops_audit_purge(운영 CronJob) */
  readonly setRole?: boolean;
  readonly batchSize?: number;
  readonly clock?: Clock;
}

export const iso = (v: Date | string): string => new Date(v).toISOString();

/** 달력으로 years년 뒤(UTC). 세션의 시간대에 따라 하루가 어긋나지 않게 한다 */
export const yearsAfter = (at: SQL, years: number): SQL => sql`((${at} at time zone 'UTC' + make_interval(years => ${years}::int)) at time zone 'UTC')`;

export abstract class LegalRecordPurger {
  protected abstract readonly batch: number;
  protected abstract readonly maxBatches: number;

  constructor(
    private readonly database: Database,
    protected readonly o: LegalRecordPurgeOptions = {},
  ) {}

  /** 지울 것을 고르는 문장(보전 표시가 있는 것은 뺀다) */
  protected abstract due(now: Date): SQL;
  /** 최대 limit개를 지우고, 감사 체인과 파기 기록을 적고, 지운 수를 돌려준다 */
  protected abstract purge(tx: DbTransaction, now: Date, batchId: string, limit: number): Promise<number>;

  protected get clock(): Clock {
    return this.o.clock ?? systemClock;
  }

  async #asPurger(tx: DbTransaction): Promise<void> {
    if (this.o.setRole) await tx.execute(sql`set local role ops_audit_purge`);
  }

  async candidates(nowMs: number): Promise<number> {
    return this.database.transaction(async (tx) => {
      await this.#asPurger(tx);
      const [r] = (await tx.execute(sql`select count(*)::int as n from (${this.due(new Date(nowMs))}) as x`)).rows as { n: number | string }[];
      return Number(r?.n ?? 0);
    });
  }

  async purgeBatch(nowMs: number, batchId: string): Promise<number> {
    return this.database.transaction(async (tx) => {
      await this.#asPurger(tx);
      await lockLegalRecordHolds(tx);
      return this.purge(tx, new Date(nowMs), batchId, this.o.batchSize ?? this.batch);
    });
  }

  /** 드라이런이면 대상 수만 센다. 실패하면 실행 기록에 FAILURE를 남기고 던진다 */
  async run(o: { readonly nowMs: number; readonly runId: string; readonly batchId: string; readonly dryRun: boolean }): Promise<{ candidates: number; purged: number }> {
    let candidates = 0;
    let purged = 0;
    try {
      candidates = await this.candidates(o.nowMs);
      for (let i = 0; !o.dryRun && i < this.maxBatches; i++) {
        const n = await this.purgeBatch(o.nowMs, o.batchId);
        purged += n;
        if (n === 0) break;
      }
      return { candidates, purged };
    } catch (err) {
      await recordPurgeFailure(this.database, (tx) => this.#asPurger(tx), { ...o, candidates, purged });
      throw err;
    }
  }
}

/**
 * 표시를 적는 일은 잠금 없이 먼저 커밋하므로(ops DB 원장이 먼저다), 고른 뒤에 걸린 표시가 있을 수 있다.
 * 지운 것은 되살릴 수 없어 있으면 배치를 되돌리고, 다음 실행이 그것을 뺀 채 다시 고른다
 */
export async function assertNotHeld(tx: DbTransaction, kind: 'DATA_REQUEST' | 'NOTICE', ids: readonly string[]): Promise<void> {
  const held = await tx.execute(sql`select 1 from unnest(${sql.param([...ids])}::uuid[]) as t(id) where ${openHoldOn(kind, sql`t.id`)} limit 1`);
  if (held.rows.length > 0) throw new Error('지우는 사이에 보전 표시가 걸렸다');
}
