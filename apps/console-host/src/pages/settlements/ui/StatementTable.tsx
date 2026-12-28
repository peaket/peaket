// SCR-049 ③ 지급일의 정산서 표. 계좌는 은행과 끝 4자리만 보인다.
import { countText } from '@/shared/lib/count';
import { formatDateKst, holdLabel, PG_STORE_LABEL, statusLabel, won, type StatementRow } from '../model/settlement-payout';

function statementBadgeClass(status: string): string {
  if (status === 'HELD') return 'badge badge-warning';
  if (status === 'FAILED') return 'badge badge-danger';
  return 'badge';
}

export interface StatementTableProps {
  statements: readonly StatementRow[];
  payoutDate: string;
  isReady: boolean;
}

export function StatementTable({ statements, payoutDate, isReady }: StatementTableProps) {
  return (
    <section className="widget" aria-labelledby="h-statements">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-statements">정산서 · {formatDateKst(payoutDate)} 지급</h2>
        <span className="badge">{countText(isReady, statements.length)}</span>
      </div>
      <div className="table-wrap">
        <table className="table dense">
          <caption className="sr-only">지급일의 정산서 목록. 계좌는 은행과 끝 4자리만 보입니다</caption>
          <thead>
            <tr><th scope="col">종류</th><th scope="col">결제사·상점</th><th scope="col" className="r">거래액</th><th scope="col" className="r">수수료</th><th scope="col" className="r">상계</th><th scope="col" className="r">지급액</th><th scope="col">상태</th><th scope="col">계좌</th></tr>
          </thead>
          <tbody>
            {statements.map((s) => (
              <tr key={s.statementId}>
                <td>{s.kind === 'PRODUCT' ? '상품' : '회차'}</td>
                <td>{s.pg === 'TOSS' ? '토스' : '포트원'} {PG_STORE_LABEL[s.pgStore]}</td>
                <td className="r num">{won(s.grossAmount - s.refundAmount)}</td>
                <td className="r num">{won(s.commissionAmount + s.commissionVat)}</td>
                <td className="r num">{won(s.offsetAmount)}</td>
                <td className="r num">{won(s.payoutAmount)}</td>
                <td><span className={statementBadgeClass(s.status)}>{statusLabel(s.status)}{s.holdReason ? ` · ${holdLabel(s.holdReason)}` : ''}</span></td>
                <td>{s.payoutBankCode ? `${s.payoutBankCode} ****${s.payoutAccountLast4 ?? ''}` : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
