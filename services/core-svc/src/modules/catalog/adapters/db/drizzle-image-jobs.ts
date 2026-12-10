// F-10-2 이미지 작업 원장 저장소(계획 docs/review/plans/F-10-2.md §3·§5, docs/data.md §2 image_job).
// core_app으로 붙어 작업을 적고, 워커가 FOR UPDATE SKIP LOCKED로 집는다. 원본 키 UNIQUE가 멱등 키다.
import { type Database, uuidv7 } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import type { ImageJobKind, ImageJobRecord, ImageJobStore } from '../../domain/image-job.js';

interface Row {
  id: string;
  source_key: string;
  kind: string;
  status: string;
  attempts: number;
  next_attempt_at: Date | string | null;
  lease_until: Date | string | null;
  result_status: string | null;
  width: number | null;
  height: number | null;
  derivative_keys: unknown;
  reject_reason: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

const date = (v: Date | string | null): Date | null => (v === null ? null : v instanceof Date ? v : new Date(v));
const map = (r: Row): ImageJobRecord => ({
  id: r.id,
  sourceKey: r.source_key,
  kind: r.kind as ImageJobKind,
  status: r.status as ImageJobRecord['status'],
  attempts: r.attempts,
  nextAttemptAt: date(r.next_attempt_at as Date | string | null),
  leaseUntil: date(r.lease_until as Date | string | null),
  resultStatus: r.result_status as ImageJobRecord['resultStatus'],
  width: r.width,
  height: r.height,
  derivativeKeys: Array.isArray(r.derivative_keys) ? (r.derivative_keys as string[]) : [],
  rejectReason: r.reject_reason,
  createdAt: date(r.created_at as Date | string)!,
  updatedAt: date(r.updated_at as Date | string)!,
});

/** 이미지 작업 표. 시험은 `enqueue({sourceKey, kind}, now)`로 작업을 만들고 `find`·`leaseDue`·`save`를 본다. */
export class DrizzleImageJobStore implements ImageJobStore {
  constructor(private readonly database: Database) {}

  /** 같은 원본 키는 한 번만 적는다(멱등). */
  async enqueue(record: { sourceKey: string; kind: ImageJobKind; derivativeKeys?: string[] }, now: Date): Promise<ImageJobRecord | undefined> {
    const id = uuidv7({ now: () => now.getTime(), monotonicMs: () => now.getTime() });
    await this.database.db.execute(sql`
      insert into image_job ("id", "source_key", "kind", "status", "attempts", "next_attempt_at", "derivative_keys", "created_at", "updated_at")
      values (${id}::uuid, ${record.sourceKey}, ${record.kind}, 'PENDING', 0, ${now}, ${JSON.stringify(record.derivativeKeys ?? [])}::jsonb, clock_timestamp(), clock_timestamp())
      on conflict ("source_key") do nothing
    `);
    return this.find(record.sourceKey);
  }

  /**
   * 홈 배너 올리기의 첫 단계: 작업 행을 만들되 next_attempt_at을 비워 작업 워커가 집지 않게 한다.
   * 같은 원본 키로 다시 오면(같은 request_id 재시도) 그 행을 그대로 돌려준다.
   */
  async reserve(record: { id: string; sourceKey: string; kind: ImageJobKind; now: Date }): Promise<ImageJobRecord | undefined> {
    await this.database.db.execute(sql`
      insert into image_job ("id", "source_key", "kind", "status", "attempts", "next_attempt_at", "derivative_keys", "created_at", "updated_at")
      values (${record.id}::uuid, ${record.sourceKey}, ${record.kind}, 'PENDING', 0, null, '[]'::jsonb, ${record.now}, ${record.now})
      on conflict ("source_key") do nothing
    `);
    return this.find(record.sourceKey);
  }

  /** 올리기가 끝난 작업을 집을 수 있게 한다. 이미 집혔거나 끝난 행은 바꾸지 않는다 */
  async activate(sourceKey: string, now: Date): Promise<boolean> {
    const r = (await this.database.db.execute(sql`
      update image_job
         set "next_attempt_at" = ${now}, "status" = 'PENDING', "lease_until" = null, "updated_at" = ${now}
       where "source_key" = ${sourceKey}
         and "status" = 'PENDING'
         and "next_attempt_at" is null
         and "result_status" is null
    `)) as unknown as { rowCount?: number };
    return (r.rowCount ?? 0) > 0;
  }

  /** 첫 시도 결과를 받지 않기로 확정한다. DONE·ACCEPTED로 남은 행도 REJECTED로 바꿔 게시가 집지 않게 한다 */
  async reject(sourceKey: string, reason: string, now: Date): Promise<void> {
    await this.database.db.execute(sql`
      update image_job set
        "status" = 'DONE',
        "next_attempt_at" = null,
        "lease_until" = null,
        "result_status" = 'REJECTED',
        "derivative_keys" = '[]'::jsonb,
        "reject_reason" = ${reason},
        "updated_at" = ${now}
      where "source_key" = ${sourceKey}
    `);
  }

  async find(sourceKey: string): Promise<ImageJobRecord | undefined> {
    const r = (await this.database.db.execute(sql`select * from image_job where source_key = ${sourceKey} limit 1`)) as unknown as { rows: Row[] };
    return r.rows[0] ? map(r.rows[0]) : undefined;
  }

  /** due(다음 시도 시각이 된) 작업을 lease를 걸어 집는다. 살아 있는 lease는 SKIP LOCKED가 건너뛴다. */
  async leaseDue(now: Date, limit: number, leaseMs: number): Promise<ImageJobRecord[]> {
    return this.database.transaction(async (tx) => {
      const r = (await tx.execute(sql`
        select * from image_job
        where status in ('PENDING', 'SCANNING', 'RETRYING')
          and next_attempt_at <= ${now}
          and (lease_until is null or lease_until < ${now})
        order by next_attempt_at, created_at, id
        limit ${limit}
        for update skip locked
      `)) as unknown as { rows: Row[] };
      const lease = new Date(now.getTime() + leaseMs);
      for (const row of r.rows) await tx.execute(sql`update image_job set lease_until = ${lease}, status = 'SCANNING', updated_at = ${now} where id = ${row.id}::uuid`);
      return r.rows.map((row) => map({ ...row, lease_until: lease, status: 'SCANNING' }));
    });
  }

  async save(record: ImageJobRecord, leaseUntil?: Date): Promise<boolean> {
    // 집었던 lease가 그대로일 때만 쓴다. 만료 뒤 다른 파드가 집었으면 0행이라 덮어쓰지 않는다(IR-08).
    const ownership = leaseUntil === undefined ? sql`` : sql` and "lease_until" = ${leaseUntil}`;
    const r = (await this.database.db.execute(sql`
      update image_job set
        "status" = ${record.status},
        "attempts" = ${record.attempts},
        "next_attempt_at" = ${record.nextAttemptAt},
        "lease_until" = ${record.leaseUntil},
        "result_status" = ${record.resultStatus},
        "width" = ${record.width},
        "height" = ${record.height},
        "derivative_keys" = ${JSON.stringify(record.derivativeKeys)}::jsonb,
        "reject_reason" = ${record.rejectReason},
        "updated_at" = ${record.updatedAt}
      where "id" = ${record.id}::uuid${ownership}
    `)) as unknown as { rowCount?: number };
    return (r.rowCount ?? 0) > 0;
  }
}
