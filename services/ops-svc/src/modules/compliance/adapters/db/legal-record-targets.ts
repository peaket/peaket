// 보전 표시를 걸 수 있는 법정 기록(자료 요청·게시물 통보)의 상태(ADR-0586). 표시는 원장 retention_hold에만 있고, 지우는 정비가 그 원장을 바로 본다.
// 그래서 set은 따로 적는 것이 없다. 지우는 정비와 같은 잠금을 얻어, 지우던 중이면 끝난 뒤의 상태를 답한다.
import type { Database, DbTransaction } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import { lockLegalRecordHolds, type RetentionHoldReason, type RetentionHoldTargetKind, type RetentionTargets, type RetentionTargetState } from '../../../retention-holds/index.js';
import { noticeDeadline } from './agency-record-deadline.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class DrizzleLegalRecordTargets implements RetentionTargets {
  constructor(
    private readonly database: Database,
    private readonly nowMs: () => number,
  ) {}

  async find(kind: RetentionHoldTargetKind, ref: string): Promise<{ state: RetentionTargetState; targetId: string | null }> {
    const state = UUID.test(ref) ? await this.#state(this.database.db as unknown as DbTransaction, kind, ref) : 'NOT_FOUND';
    return { state, targetId: state === 'NOT_FOUND' ? null : ref };
  }

  set(kind: RetentionHoldTargetKind, targetId: string, _hold: RetentionHoldReason | null): Promise<RetentionTargetState> {
    return this.database.transaction(async (tx) => {
      await lockLegalRecordHolds(tx);
      return this.#state(tx, kind, targetId);
    });
  }

  async #state(tx: Pick<DbTransaction, 'execute'>, kind: RetentionHoldTargetKind, id: string): Promise<RetentionTargetState> {
    if (kind !== 'DATA_REQUEST' && kind !== 'NOTICE') throw new Error(`법정 기록이 아닌 대상이다: ${kind}`);
    const { rows } = (await tx.execute(
      kind === 'DATA_REQUEST'
        ? sql`
          select r.subjects_erased_at is null or exists (select 1 from compliance_document d where d.owner_kind = 'DATA_REQUEST' and d.owner_id = r.id)
            or exists (select 1 from provision_ledger l where l.request_id = r.id) as present
          from data_request r where r.id = ${id}::uuid`
        : sql`
          select coalesce(${noticeDeadline} >= ${new Date(this.nowMs())}::timestamptz, true)
            or exists (select 1 from compliance_document d where d.owner_kind = 'NOTICE' and d.owner_id = n.id and d.kind in ('OFFICIAL_LETTER', 'COURT_WARRANT')) as present
          from takedown_notice n where n.id = ${id}::uuid`,
    )) as unknown as { rows: { present: boolean }[] };
    return rows[0] ? (rows[0].present ? 'PRESENT' : 'ERASED') : 'NOT_FOUND';
  }
}
