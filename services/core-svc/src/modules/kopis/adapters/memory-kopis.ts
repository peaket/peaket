// 메모리 어댑터: 원장 대역과 전송 기록(시험·조립 전, ADR-0433 결정 2). 원장 대역은 실제 원장 어댑터(남긴 몫 G-1)와 같은 포트 계약 시험을 돈다.
import type { LedgerDayTotals } from '../domain/daily-report.js';
import type { KopisAttempt, KopisOverdueCases, KopisReportRow, KopisReportStore, ReconciledLedger } from '../domain/ports.js';

/** 대사가 끝난 날만 회차별 합을 준다. 기본은 PENDING */
export class MemoryReconciledLedger implements ReconciledLedger {
  readonly #days = new Map<string, LedgerDayTotals[]>();

  /** 그날 대사를 모든 결제사에서 끝냄으로 두고 회차별 합을 둔다 */
  async reconcile(reportDate: string, events: readonly LedgerDayTotals[]): Promise<void> {
    this.#days.set(
      reportDate,
      events.map((e) => ({ ...e })),
    );
  }

  async day(reportDate: string): Promise<{ status: 'RECONCILED'; events: LedgerDayTotals[] } | { status: 'PENDING' }> {
    const events = this.#days.get(reportDate);
    return events ? { status: 'RECONCILED', events: events.map((e) => ({ ...e })) } : { status: 'PENDING' };
  }
}

const key = (reportDate: string, eventId: string) => `${reportDate}/${eventId}`;
const copy = (r: KopisReportRow): KopisReportRow => ({ ...r });

export class MemoryKopisReportStore implements KopisReportStore {
  readonly #rows = new Map<string, KopisReportRow>();

  /** 모든 줄(날짜·회차 차례) */
  async rows(): Promise<KopisReportRow[]> {
    return [...this.#rows.values()].sort((a, b) => a.reportDate.localeCompare(b.reportDate) || a.eventId.localeCompare(b.eventId)).map(copy);
  }

  async rowsBetween(from: string, to: string): Promise<KopisReportRow[]> {
    return (await this.rows()).filter((r) => r.reportDate >= from && r.reportDate <= to);
  }

  /**
   * 전송 시도 하나를 원장에 적는다(성공·실패 모두). 행이 없으면 새로 만들고, 있으면 시도 수를 더한다.
   * 실패는 처음 한 번만 firstFailedAt을 남기고, 한 번 FAILED로 끝난 줄(넘김 보고를 낸 줄)은 다시 실패해도
   * RETRYING으로 돌아가지 않고 FAILED로 남는다(성공하면 SENT가 된다).
   */
  async recordAttempt(a: KopisAttempt): Promise<KopisReportRow> {
    const prev = this.#rows.get(key(a.reportDate, a.eventId));
    const base: KopisReportRow = prev ?? {
      reportDate: a.reportDate,
      eventId: a.eventId,
      payloadHash: a.payloadHash,
      status: 'RETRYING',
      attempts: 0,
      sentAt: null,
      firstFailedAt: null,
      lastError: null,
      overdueRaisedAt: null,
      onsaleDeferredSince: null,
    };
    const next: KopisReportRow =
      a.failure === undefined
        ? { ...base, payloadHash: a.payloadHash, attempts: base.attempts + 1, status: 'SENT', sentAt: a.at }
        : {
            ...base,
            payloadHash: a.payloadHash,
            attempts: base.attempts + 1,
            status: base.status === 'FAILED' ? 'FAILED' : 'RETRYING',
            firstFailedAt: base.firstFailedAt ?? a.at,
            lastError: a.failure,
          };
    this.#rows.set(key(a.reportDate, a.eventId), next);
    return copy(next);
  }

  async markOverdue(reportDate: string, eventId: string, at: Date): Promise<void> {
    const row = this.#rows.get(key(reportDate, eventId));
    if (!row || row.status === 'SENT' || row.overdueRaisedAt !== null) return;
    this.#rows.set(key(reportDate, eventId), { ...row, status: 'FAILED', overdueRaisedAt: at });
  }

  async markDeferred(reportDate: string, eventIds: readonly string[], since: Date): Promise<void> {
    for (const eventId of eventIds) {
      const row = this.#rows.get(key(reportDate, eventId));
      if (row && row.status !== 'SENT') this.#rows.set(key(reportDate, eventId), { ...row, onsaleDeferredSince: since });
    }
  }

  async unsentDatesThrough(through: string): Promise<string[]> {
    const dates = new Set([...this.#rows.values()].filter((r) => r.status !== 'SENT' && r.reportDate <= through).map((r) => r.reportDate));
    return [...dates].sort().reverse();
  }
}

/** CS 처리함 건 자리의 첫 구현: 경고 로그 한 줄(건 요청 사건에 KOPIS_REPORT_FAILED를 더하는 일은 남긴 몫 G-2) */
export class LoggingKopisOverdueCases implements KopisOverdueCases {
  constructor(private readonly log: { warn(obj: object, msg?: string): void }) {}

  async raise(o: { reportDate: string; eventId: string }): Promise<void> {
    this.log.warn({ kind: 'kopis-report-case-unwired', reportDate: o.reportDate, eventId: o.eventId }, 'CS 처리함 건 연결이 없어 공연예술통합전산망 하루 넘김을 로그로만 남긴다');
  }
}
