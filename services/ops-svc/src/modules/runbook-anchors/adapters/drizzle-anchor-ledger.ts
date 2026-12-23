// 런북 앵커를 감사 체인에 한 번만 넣는 저장소. 사건 키 표(audit_record_intake)와 덧붙이기는 감사 모듈의 것을 그대로 쓴다(ADR-0341 결정 7).
import type { Database } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import { DrizzleAuditIntakeStore } from '../../audit/index.js';
import type { AnchorRecord } from '../domain/anchor.js';
import type { RunbookAnchorLedger } from '../domain/ports.js';

export class DrizzleRunbookAnchorLedger implements RunbookAnchorLedger {
  readonly #intake: DrizzleAuditIntakeStore;

  constructor(private readonly database: Database) {
    this.#intake = new DrizzleAuditIntakeStore(database);
  }

  async stateOf(eventKey: string, recordType: AnchorRecord['recordType'], commandId: string): Promise<'absent' | 'imported' | 'taken'> {
    const [row] = (
      await this.database.db.execute(sql`
        select (c.record_type = ${recordType} and c.record_id = ${commandId}::uuid) as mine
        from audit_record_intake i left join audit_chain c on c.seq = i.seq
        where i.event_key = ${eventKey}`)
    ).rows as { mine: boolean | null }[];
    if (!row) return 'absent';
    return row.mine === true ? 'imported' : 'taken';
  }

  append(eventKey: string, record: AnchorRecord): Promise<{ seq: number; duplicate: boolean }> {
    return this.#intake.accept(eventKey, record);
  }
}
