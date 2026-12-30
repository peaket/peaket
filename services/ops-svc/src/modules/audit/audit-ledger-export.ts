// 감사 원장의 기간 내보내기(SCR-031 ④, FR-031, ADR-0679): 규제 기관에 낼 원본. 사유가 있어야 하고, 접속기록을 남기지 못하면 자료를 주지 않는다.
import { ProblemError, uuidv7, type Clock } from '@peaket/platform';
import type { AuditLedgerFilter, AuditLedgerRaw, AuditLedgerReader } from './audit-ledger.js';
import { accessLogRetainUntil, type AdminDataAccessStore } from './data-access.js';

/** 한 번에 내보내는 기록 수의 끝 [가정]. 넘으면 기간을 나눈다 */
export const AUDIT_EXPORT_MAX = 10_000;

export interface AuditExportActor {
  readonly accountId: string;
  readonly role: string;
  readonly sourceIp: string;
}

export interface AuditLedgerExport {
  readonly exportId: string;
  readonly exportedAtMs: number;
  readonly records: readonly AuditLedgerRaw[];
}

export class AuditLedgerExports {
  constructor(private readonly d: { readonly ledger: AuditLedgerReader; readonly access: Pick<AdminDataAccessStore, 'record'>; readonly clock: Clock }) {}

  get ledger(): AuditLedgerReader {
    return this.d.ledger;
  }

  /** @throws ProblemError 422 too-many-audit-records, 503 audit-export-unavailable(접속기록을 남기지 못함) */
  async exportRecords(filter: AuditLedgerFilter, reason: string, actor: AuditExportActor): Promise<AuditLedgerExport> {
    const records = await this.d.ledger.raw(filter, AUDIT_EXPORT_MAX + 1);
    if (records.length > AUDIT_EXPORT_MAX) {
      throw new ProblemError({ type: 'too-many-audit-records', status: 422, title: '한 번에 내보낼 수 있는 수를 넘었습니다', detail: `기간을 나눠 주세요. 한 번에 ${AUDIT_EXPORT_MAX}건까지입니다` });
    }
    const exportId = uuidv7(this.d.clock);
    const exportedAtMs = this.d.clock.now();
    await this.#leaveAccessRecord({ exportId, exportedAtMs, filter, reason, actor, count: records.length });
    return { exportId, exportedAtMs, records };
  }

  async #leaveAccessRecord(e: { exportId: string; exportedAtMs: number; filter: AuditLedgerFilter; reason: string; actor: AuditExportActor; count: number }): Promise<void> {
    const { fromMs, toMs, ...conditions } = e.filter;
    try {
      const result = await this.d.access.record({
        id: e.exportId,
        adminAccountId: e.actor.accountId,
        actorRole: e.actor.role,
        promoterId: null,
        action: 'DOWNLOAD',
        targetKind: 'AUDIT_RECORDS',
        eventId: null,
        filter: { from: new Date(fromMs).toISOString(), to: new Date(toMs).toISOString(), ...conditions },
        occurredAtMs: e.exportedAtMs,
        reason: e.reason,
        targetCount: e.count,
        format: 'JSON',
        sourceIp: e.actor.sourceIp,
        sourceService: 'ops-svc',
        recordedAtMs: e.exportedAtMs,
        retainUntilMs: accessLogRetainUntil(e.exportedAtMs),
      });
      if (result === 'recorded') return;
    } catch {
      // 아래에서 같은 답으로 닫는다: 남기지 못한 내보내기는 하지 않는다
    }
    throw new ProblemError({ type: 'audit-export-unavailable', status: 503, title: '접속기록을 남기지 못해 내보내지 않았습니다' });
  }
}
