'use client';
// SCR-023 상품 정산서의 표(태블릿·데스크톱)와 카드(휴대폰). 줄마다 내려받기와 이의 제기가 있다.
import { AdminOnly, useAdminGate } from '@/features/admin-only';
import { StatementDownload } from '@/features/statement-download';
import { downloadStatement, type SettlementStatement } from '@/shared/api/partner-live';
import { adjustmentText, canDispute, disputeDueText, periodText, returnFeeText, statementTitle, statusBadge, statusText, won } from '../../model/settlement-live';

export interface StatementTableProps {
  statements: readonly SettlementStatement[];
  onDispute: (statement: SettlementStatement) => void;
}
export type StatementCardsProps = StatementTableProps;

export function StatementTable({ statements, onDispute }: StatementTableProps) {
  return (
    <div className="table-wrap table-scroll max-md:hidden" role="region" aria-label="결제 상점별 상품 정산서 표" tabIndex={0}>
      <table className="table dense" style={{ minWidth: 920 }}>
        <caption className="sr-only">상품 정산서, 결제 상점별 금액 항목과 지급 상태</caption>
        <thead>
          <tr>
            <th scope="col">결제 상점</th>
            <th scope="col">기간</th>
            <th scope="col" className="r">
              판매 대금
            </th>
            <th scope="col" className="r">
              환급
            </th>
            <th scope="col" className="r">
              수수료·부가세
            </th>
            <th scope="col" className="r">
              상계
            </th>
            <th scope="col" className="r">
              지급액
            </th>
            <th scope="col">상태</th>
            <th scope="col">
              <span className="sr-only">내려받기와 이의 제기</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {statements.map((s, i) => (
            <tr key={s.statementId ?? i}>
              <td className="fw-b">{statementTitle(s)}</td>
              <td className="num">
                <PeriodCell text={periodText(s)} />
              </td>
              <td className="r nowrap">{won(s.grossAmount)}</td>
              <td className="r nowrap">{won(s.refundAmount)}</td>
              <td className="r nowrap">{won((s.commissionAmount ?? 0) + (s.commissionVat ?? 0))}</td>
              <td className="r nowrap">{won(s.offsetAmount)}</td>
              <td className="r nowrap fw-b">
                {won(s.payoutAmount)}
                {s.returnFeeAmount ? <span className="t-xs muted" style={{ display: 'block' }}>{returnFeeText(s.returnFeeAmount)}</span> : null}
                {s.adjustmentAmount ? <span className="t-xs muted" style={{ display: 'block' }}>{adjustmentText(s.adjustmentAmount)}</span> : null}
              </td>
              <td>
                <div className="col" style={{ gap: 4, alignItems: 'flex-start' }}>
                  <span className={statusBadge(s)}>{statusText(s)}</span>
                  {s.disputeDueAt ? <span className="t-xs muted">이의 기한 {disputeDueText(s)}</span> : null}
                </div>
              </td>
              <td>
                <div className="col" style={{ gap: 6, alignItems: 'flex-start' }}>
                  <StatementFile statement={s} />
                  <DisputeButton statement={s} index={i} onOpen={() => onDispute(s)} />
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function StatementCards({ statements, onDispute }: StatementCardsProps) {
  return (
    <ul className="col md:hidden" style={{ gap: 12 }} aria-label="상품 정산서">
      {statements.map((s, i) => (
        <li key={s.statementId ?? i} className="card pad col" style={{ gap: 12 }}>
          <div className="row between wrap" style={{ gap: 8 }}>
            <h4 className="t-md fw-b">{statementTitle(s)}</h4>
            <span className={statusBadge(s)}>{statusText(s)}</span>
          </div>
          <div className="row between" style={{ gap: 8, alignItems: 'baseline' }}>
            <span className="t-sm muted">지급액</span>
            <span className="t-lg num">{won(s.payoutAmount)}</span>
          </div>
          {s.returnFeeAmount ? <p className="t-xs muted">{returnFeeText(s.returnFeeAmount)}</p> : null}
          {s.adjustmentAmount ? <p className="t-xs muted">{adjustmentText(s.adjustmentAmount)}</p> : null}
          <dl className="kv" style={{ rowGap: 6 }}>
            <dt>기간</dt>
            <dd>{periodText(s)}</dd>
            <dt>판매 대금</dt>
            <dd>{won(s.grossAmount)}</dd>
            <dt>환급</dt>
            <dd>{won(s.refundAmount)}</dd>
            <dt>수수료·부가세</dt>
            <dd>{won((s.commissionAmount ?? 0) + (s.commissionVat ?? 0))}</dd>
            <dt>상계</dt>
            <dd>{won(s.offsetAmount)}</dd>
          </dl>
          <StatementFile statement={s} block />
          <DisputeButton statement={s} index={i} block onOpen={() => onDispute(s)} />
        </li>
      ))}
    </ul>
  );
}

/** 이의 제기 버튼. 실무자에게는 이유 글과 함께 꺼 둔다. 표와 휴대폰 카드가 함께 있어 id를 나눈다 */
function DisputeButton({ statement, index, block = false, onOpen }: { statement: SettlementStatement; index: number; block?: boolean; onOpen: () => void }) {
  const { isMember } = useAdminGate();
  if (!canDispute(statement)) return null;
  const className = block ? 'btn btn-outline btn-block' : 'btn btn-outline btn-sm';
  if (isMember)
    return (
      <AdminOnly isMember id={`ps-live-dp-${index}${block ? '-m' : ''}`} className={className}>
        이의 제기
      </AdminOnly>
    );
  return (
    <button className={className} type="button" onClick={onOpen}>
      이의 제기
    </button>
  );
}

/** 날짜 가운데가 아니라 '~' 뒤에서만 줄을 바꾼다 */
function PeriodCell({ text }: { text: string }) {
  const [start, end] = text.split(' ~ ');
  if (end === undefined) return text;
  return (
    <>
      <span className="nowrap">{start} ~</span> <span className="nowrap">{end}</span>
    </>
  );
}

function StatementFile({ statement, block = false }: { statement: SettlementStatement; block?: boolean }) {
  const { statementId } = statement;
  if (!statementId) return null;
  return (
    <StatementDownload
      subject={`${statementTitle(statement)} ${periodText(statement)}`}
      download={(format) => downloadStatement(statementId, format)}
      className={block ? 'btn btn-outline btn-block' : 'btn btn-outline btn-sm'}
    />
  );
}
