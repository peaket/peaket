'use client';
// SCR-027 결제사 하나의 정산서들. 태블릿부터는 표, 휴대폰은 카드다. 계좌는 그리지 않는다. 설명과 할 일은 표와 카드 아래에 한 번만 적는다.
import Link from 'next/link';
import { AdminOnly, useAdminGate } from '@/features/admin-only';
import { routes } from '@/shared/config/routes';
import type { SettleGroupView, SettleItemView } from '../../model/settle-live';

export interface SettleStatementGroupProps {
  group: SettleGroupView;
  onDispute: (item: SettleItemView) => void;
}

export function SettleStatementGroup({ group, onDispute }: SettleStatementGroupProps) {
  return (
    <div className="col" style={{ gap: 8 }}>
      <h4 className="t-sm fw-b">{group.title}</h4>
      <div className="table-wrap table-scroll max-md:hidden" role="region" aria-label={`${group.title} 정산서 표`} tabIndex={0}>
        <table className="table dense" style={{ minWidth: 920 }}>
          <caption className="sr-only">{group.title} 정산서, 금액 항목과 지급 상태</caption>
          <thead>
            <tr>
              <th scope="col">결제 상점</th>
              <th scope="col" className="r">
                판매 대금
              </th>
              <th scope="col" className="r">
                환급
              </th>
              <th scope="col" className="r">
                중개수수료
              </th>
              <th scope="col" className="r">
                부가세
              </th>
              <th scope="col" className="r">
                미수금 상계
              </th>
              <th scope="col" className="r">
                지급액
              </th>
              <th scope="col">상태</th>
              <th scope="col">지급 예정</th>
              <th scope="col">
                <span className="sr-only">이의 제기</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {group.items.map((i) => (
              <tr key={i.statementId}>
                <td className="fw-b">{i.storeTitle}</td>
                <td className="r">{i.amounts.gross}</td>
                <td className="r">{i.amounts.refund}</td>
                <td className="r">{i.amounts.commission}</td>
                <td className="r">{i.amounts.vat}</td>
                <td className="r">{i.amounts.offset}</td>
                <td className="r fw-b">
                  {i.amounts.payout}
                  {i.adjustmentText ? <span className="t-xs muted" style={{ display: 'block' }}>{i.adjustmentText}</span> : null}
                </td>
                <td>
                  <StatusCell item={i} />
                </td>
                <td className="num">{i.payoutDateText ?? '—'}</td>
                <td>
                  <DisputeAction item={i} onOpen={() => onDispute(i)} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="col md:hidden" style={{ gap: 12 }} aria-label={`${group.title} 정산서`}>
        {group.items.map((i) => (
          <li key={i.statementId} className="card pad col" style={{ gap: 12 }}>
            <div className="row between" style={{ gap: 8 }}>
              <h5 className="t-md fw-b">{i.storeTitle}</h5>
              <StatusCell item={i} />
            </div>
            <div className="row between" style={{ gap: 8, alignItems: 'baseline' }}>
              <span className="t-sm muted">지급액</span>
              <span className="t-lg num">{i.amounts.payout}</span>
            </div>
            {i.adjustmentText ? <p className="t-xs muted">{i.adjustmentText}</p> : null}
            <dl className="kv" style={{ rowGap: 6 }}>
              <dt>판매 대금</dt>
              <dd>{i.amounts.gross}</dd>
              <dt>환급</dt>
              <dd>{i.amounts.refund}</dd>
              <dt>중개수수료</dt>
              <dd>{i.amounts.commission}</dd>
              <dt>부가세</dt>
              <dd>{i.amounts.vat}</dd>
              <dt>미수금 상계</dt>
              <dd>{i.amounts.offset}</dd>
              <dt>지급 예정</dt>
              <dd>{i.payoutDateText ?? '—'}</dd>
            </dl>
            <DisputeAction item={i} onOpen={() => onDispute(i)} block />
          </li>
        ))}
      </ul>
      <SettleNotes items={group.items} />
    </div>
  );
}

function DisputeAction({ item, onOpen, block = false }: { item: SettleItemView; onOpen: () => void; block?: boolean }) {
  const { isMember } = useAdminGate();
  const cls = block ? 'btn btn-outline btn-block' : 'btn btn-outline btn-sm';
  if (!item.disputable) return null;
  if (isMember)
    return (
      <AdminOnly isMember id={`sl-dp-${item.statementId}${block ? '-m' : ''}`} className={cls}>
        이의 제기
      </AdminOnly>
    );
  return (
    <button className={cls} type="button" aria-haspopup="dialog" onClick={onOpen}>
      이의 제기
    </button>
  );
}

function StatusCell({ item }: { item: SettleItemView }) {
  return (
    <div className="col" style={{ gap: 4, alignItems: 'flex-start' }}>
      <span className={item.holdReasonText ? 'badge badge-warning' : 'badge'}>{item.statusText}</span>
      {item.holdReasonText ? <span className="t-xs">{item.holdReasonText}</span> : null}
      {item.isDisputeOver ? <span className="t-xs muted">이의 기간 끝 {item.disputeDueText}</span> : null}
      {item.disputable && item.disputeDueText ? <span className="t-xs muted">이의 기한 {item.disputeDueText}</span> : null}
    </div>
  );
}

/** 상점마다의 설명과 할 일. 상점이 여럿이면 어느 정산서의 설명인지 앞에 적는다 */
function SettleNotes({ items }: { items: readonly SettleItemView[] }) {
  const lines = items.flatMap((item) => item.notes.map((note) => ({ item, note })));
  if (lines.length === 0) return null;
  return (
    <ul className="col t-sm" style={{ gap: 6 }}>
      {lines.map(({ item, note }) => (
        <li key={`${item.statementId}-${note.text}`}>
          <span className="fw-b">{item.storeTitle}</span> {note.text}{' '}
          {note.opensPayoutAccount ? (
            <Link className="link" href={routes.settingsPayout()}>
              정산 계좌 보기
            </Link>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
