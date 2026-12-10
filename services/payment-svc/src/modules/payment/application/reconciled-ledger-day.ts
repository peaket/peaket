// 대사 완료 원장의 payment 쪽 유스케이스(R-T16 ⑬, F-07-16 G-1, ADR-0434 결정 4·5).
// 설정된 결제사가 그날 모두 DONE일 때만 RECONCILED이고, 하나라도 RUNNING·FAILED이거나 행이 없으면 PENDING이다.
// 결제사가 하나도 설정되지 않은 조립은 확인할 수 없으므로 PENDING으로 닫는다(불완전한 법정 보고를 만들지 않는다).
import { PaymentInputError } from '../domain/confirm-command.js';
import type { PgName } from '../domain/payment-gateway.js';
import { isKstDate, type ReconciledLedgerDay, type ReconciledLedgerReader } from '../domain/reconciled-ledger.js';

export interface GetReconciledLedgerDayDeps {
  reader: ReconciledLedgerReader;
  /** 시작 조립에서 결제사 어댑터가 있는 결제사(PaymentGateways.of(pg) !== undefined) */
  activePgs: readonly PgName[];
}

export class GetReconciledLedgerDay {
  constructor(private readonly d: GetReconciledLedgerDayDeps) {}

  /** @throws PaymentInputError 날짜 모양이 틀림(INVALID_ARGUMENT) */
  async execute(input: { reportDate: string }): Promise<ReconciledLedgerDay> {
    if (!isKstDate(input.reportDate)) throw new PaymentInputError('report_date');
    const runs = await this.d.reader.runsFor(input.reportDate);
    if (this.d.activePgs.length === 0) return { reconciled: false };
    if (!this.d.activePgs.every((pg) => runs.get(pg) === 'DONE')) return { reconciled: false };
    const events = [...(await this.d.reader.totals(input.reportDate))].sort((a, b) => a.eventId.localeCompare(b.eventId));
    return { reconciled: true, events };
  }
}
