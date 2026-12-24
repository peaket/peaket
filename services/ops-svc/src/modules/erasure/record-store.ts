// 파기 기록을 ops DB(erasure_record)에 넣고 읽는다(ADR-0555, FR-044).
import { sql } from 'drizzle-orm';
import type { Clock, Database, ErasureRecord, MaintenanceTask } from '@peaket/platform';

/** 대상 ID를 남기는 기간 40일 [가정]. 가장 긴 백업 상한(35일)보다 길다(docs/security/data-classification.md '파기 감사 로그의 보존') */
export const ERASURE_REFS_KEEP_MS = 40 * 24 * 60 * 60_000;

/** 다시 지운 실행의 결과. 기록에 지운 사람의 ID는 넣지 않는다 */
export interface ErasureRun {
  readonly id: string;
  readonly service: string;
  readonly restoredTo: string;
  readonly plan: string;
  readonly requestedBy: string;
  readonly approvedBy: string;
  readonly result: 'SUCCESS' | 'FAILURE';
  readonly records: number;
  readonly applied: number;
  readonly changed: number;
  /** 다시 지운 뒤 남은 행 수. 세기 전에 실패했으면 없다 */
  readonly remaining?: number;
  readonly startedAt: string;
  readonly finishedAt: string;
}

export interface ErasureRecordSource {
  /** 그 서비스가 fromMs부터 지운 기록 */
  list(service: string, fromMs: number): Promise<ErasureRecord[]>;
  saveRun(run: ErasureRun): Promise<void>;
}

const pgArray = (values: readonly string[]) => sql`${`{${values.join(',')}}`}::text[]`;

export class DrizzleErasureRecordStore implements ErasureRecordSource {
  constructor(private readonly database: Database) {}

  /** 같은 eventKey는 한 번만 남는다. refs는 checkErasure가 ID 꼴을 확인한 값이다 */
  async add(r: ErasureRecord, nowMs: number): Promise<void> {
    await this.database.db.execute(sql`
      insert into erasure_record (event_key, service, target, basis, ref_kind, refs, ref_count, tables, erased_at, recorded_at)
      values (${r.eventKey}::uuid, ${r.service}, ${r.target}, ${r.basis}, ${r.refKind}, ${pgArray(r.refs)}, ${r.refs.length}, ${JSON.stringify(r.tables)}::jsonb,
              ${r.erasedAt}::timestamptz, ${new Date(nowMs).toISOString()}::timestamptz)
      on conflict (event_key) do nothing`);
  }

  async list(service: string, fromMs: number): Promise<ErasureRecord[]> {
    const { rows } = await this.database.db.execute(sql`
      select event_key::text, service, target, basis, ref_kind, refs, tables, erased_at
      from erasure_record where service = ${service} and erased_at >= ${new Date(fromMs).toISOString()}::timestamptz`);
    return (rows as { event_key: string; service: string; target: string; basis: ErasureRecord['basis']; ref_kind: ErasureRecord['refKind']; refs: string[] | null; tables: ErasureRecord['tables']; erased_at: Date | string }[]).map((r) => {
      if (r.refs === null) throw new Error('대상 ID를 이미 비운 기록이 있다(40일). 이 시점의 백업은 이 기록으로 다시 지울 수 없다');
      return { eventKey: r.event_key, service: r.service, target: r.target, basis: r.basis, refKind: r.ref_kind, refs: r.refs, tables: r.tables, erasedAt: new Date(r.erased_at).toISOString() };
    });
  }

  async saveRun(r: ErasureRun): Promise<void> {
    await this.database.db.execute(sql`
      insert into erasure_reapply_run (id, service, restored_to, plan, requested_by, approved_by, result, records, applied, changed, remaining, started_at, finished_at)
      values (${r.id}::uuid, ${r.service}, ${r.restoredTo}::timestamptz, ${r.plan}, ${r.requestedBy}::uuid, ${r.approvedBy}::uuid, ${r.result}, ${r.records}, ${r.applied}, ${r.changed}, ${r.remaining ?? null},
              ${r.startedAt}::timestamptz, ${r.finishedAt}::timestamptz)`);
  }
}

/**
 * 40일이 지난 기록의 대상 ID를 비운다(릴레이 정비 리더, 하루 한 번). 종류·건수·시각은 남긴다.
 */
export function erasureRefsPurgeTask(database: Database, clock: Clock): MaintenanceTask {
  return {
    name: 'erasure-refs-purge',
    when: 'daily',
    run: async () => {
      const before = new Date(clock.now() - ERASURE_REFS_KEEP_MS).toISOString();
      const r = await database.db.execute(sql`update erasure_record set refs = null where erased_at < ${before}::timestamptz and refs is not null`);
      return { purged: r.rowCount ?? 0 };
    },
  };
}
