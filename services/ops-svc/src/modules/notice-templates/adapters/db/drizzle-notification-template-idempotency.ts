// 운영 멱등 기록(SCR-073, ops 0014 idempotency_record). 범위는 계정 × 작업 × 키이고 24시간 [가정] 보관한다.
// 작업 이름은 마이그레이션의 CHECK와 같아야 한다(새 작업은 마이그레이션으로 CHECK를 넓힌다).
import type { Database } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import type {
  NotificationTemplateIdempotency,
  NotificationTemplateIdempotencyRecord,
} from '../../domain/notification-template-ports.js';

const RETENTION_MS = 24 * 60 * 60 * 1000;

export class DrizzleNotificationTemplateIdempotency implements NotificationTemplateIdempotency {
  constructor(private readonly database: Database) {}

  async find(accountRef: string, operation: string, key: string, nowMs: number): Promise<NotificationTemplateIdempotencyRecord | undefined> {
    const rows = (
      await this.database.db.execute(sql`
        select request_hash, result_ref from idempotency_record
        where account_ref = ${accountRef} and operation = ${operation} and idempotency_key = ${key}
          and created_at > ${new Date(nowMs - RETENTION_MS)}`)
    ).rows as { request_hash: Buffer; result_ref: string | null }[];
    const row = rows[0];
    if (!row || row.result_ref === null) return undefined;
    return { requestHash: Buffer.from(row.request_hash).toString('hex'), result: row.result_ref };
  }

  async remember(accountRef: string, operation: string, key: string, requestHash: string, result: string, nowMs: number): Promise<void> {
    await this.database.db.execute(sql`
      insert into idempotency_record (account_ref, operation, idempotency_key, request_hash, result_ref, created_at)
      values (${accountRef}, ${operation}, ${key}, ${Buffer.from(requestHash, 'hex')}, ${result}, ${new Date(nowMs)})
      on conflict (account_ref, operation, idempotency_key) do update
        set request_hash = excluded.request_hash, result_ref = excluded.result_ref, created_at = excluded.created_at`);
  }
}
