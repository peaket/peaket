// SCR-046 부정 예매 조치의 승인 대기·실행 실패 목록(F-04-15, IR-05). 실행 실패 줄은 상세에서 다시 실행한다고 알린다.
import { Link } from 'react-router';
import { approvalStatusLabel, fraudApprovalListNote } from '../model/fraud-summary';

export function FraudApprovalList({ items }: { items: readonly Record<string, unknown>[] }) {
  return (
    <ul className="col" style={{ gap: 8 }}>
      {items.map((r) => {
        const status = String(r.status ?? '');
        const note = fraudApprovalListNote(status);
        return (
          <li key={String(r.approvalId)} className="card-flat pad col" style={{ gap: 4 }}>
            <span>
              <Link to={`/cs/approvals/${String(r.approvalId)}`}>{String(r.approvalId)}</Link>
              {' · '}
              {approvalStatusLabel(status)}
            </span>
            {note ? <span className="t-xs muted">{note}</span> : null}
          </li>
        );
      })}
    </ul>
  );
}
