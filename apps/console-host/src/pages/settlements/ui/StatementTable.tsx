// SCR-049 ③ 정산서 표와 거르기. 계좌는 은행과 끝 4자리만 보인다. 판매자 이름을 누르면 정산서 상세를 연다.
import { useState } from 'react';
import { accountText } from '@/shared/lib/bank-name';
import { countText } from '@/shared/lib/count';
import { problemText } from '../model/payout-problem';
import { formatDateKst, holdLabel, promoterText, signedWon, statusLabel, storeName, won, type StatementRow } from '../model/settlement-payout';
import { STATUS_CHOICES, STORE_CHOICES, isNarrowed, type StatementFilter, type StoreChoice } from '../model/statement-filter';
import type { StatementsRead } from '../model/use-statements-read';
import { StatementDetailDialog } from './StatementDetailDialog';
import { StatementTarget } from './StatementTarget';

function statementBadgeClass(status: string): string {
  if (status === 'HELD' || status === 'DISPUTED') return 'badge badge-warning';
  if (status === 'FAILED') return 'badge badge-danger';
  if (status === 'PAID') return 'badge badge-success';
  return 'badge';
}

/** 칸이 좁은 표에서 쓰는 짧은 이름 */
const shortStoreLabel = ({ pg, pgStore }: StatementRow): string => (pg === 'PORTONE' ? '포트원' : pgStore === null ? '토스 알 수 없는 상점' : `토스 ${storeName(pgStore)}`);

export interface StatementTableProps {
  read: StatementsRead;
  payoutDate: string;
}

export function StatementTable({ read, payoutDate }: StatementTableProps) {
  const { statements, filter, changeFilter, isKnown, isFull, error, retry } = read;
  const [openId, setOpenId] = useState<string | null>(null);
  const opened = statements.find((s) => s.statementId === openId);
  return (
    <section className="widget" aria-labelledby="h-statements">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-statements">정산서 · {filter.isAnyDate ? '모든 지급일' : `${formatDateKst(payoutDate)} 지급`}</h2>
        <span className="badge">{countText(isKnown, statements.length)}</span>
      </div>
      <div className="widget-body">
        <StatementFilters filter={filter} onChange={changeFilter} />
        {error ? (
          <div className="row wrap" role="alert" style={{ gap: 8 }}>
            <p className="t-sm">정산서를 불러오지 못했습니다. {problemText(error)}</p>
            <button className="btn btn-outline btn-sm" type="button" onClick={retry}>다시 시도</button>
          </div>
        ) : null}
        {!isKnown && !error ? <p className="t-sm muted" role="status">정산서를 불러오는 중…</p> : null}
        {isKnown && statements.length === 0 ? (
          <p className="t-sm muted" role="status">{isNarrowed(filter) ? '이 조건에 맞는 정산서가 없습니다.' : filter.isAnyDate ? '정산서가 아직 없습니다.' : '이 지급일의 정산서가 없습니다.'}</p>
        ) : null}
        {statements.length > 0 ? <Statements statements={statements} isAnyDate={filter.isAnyDate} onOpen={setOpenId} /> : null}
        {isFull ? <p className="t-xs muted">정산서는 {statements.length}건까지만 보입니다. 종류나 상점, 상태로 좁혀 주세요.</p> : null}
      </div>
      {opened ? <StatementDetailDialog statement={opened} onClose={() => setOpenId(null)} /> : null}
    </section>
  );
}

function StatementFilters({ filter, onChange }: { filter: StatementFilter; onChange(patch: Partial<StatementFilter>): void }) {
  return (
    <div className="desk-filter">
      <label className="field">
        <span className="label">종류</span>
        <select className="input input-sm" id="statement-kind" value={filter.kind} onChange={(e) => onChange({ kind: e.target.value as StatementFilter['kind'] })}>
          <option value="">전체</option>
          <option value="EVENT">회차</option>
          <option value="PRODUCT">상품</option>
        </select>
      </label>
      <label className="field">
        <span className="label">결제 상점</span>
        <select className="input input-sm" id="statement-store" value={filter.store} onChange={(e) => onChange({ store: e.target.value as '' | StoreChoice })}>
          <option value="">전체</option>
          {STORE_CHOICES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
        </select>
      </label>
      <label className="field">
        <span className="label">상태</span>
        <select className="input input-sm" id="statement-status" value={filter.status} onChange={(e) => onChange({ status: e.target.value })}>
          <option value="">전체</option>
          {STATUS_CHOICES.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
        </select>
      </label>
      <label className="row t-sm" style={{ gap: 6 }}>
        <input className="cb" type="checkbox" id="statement-any-date" checked={filter.isAnyDate} onChange={(e) => onChange({ isAnyDate: e.target.checked })} />
        모든 지급일 보기
      </label>
    </div>
  );
}

function Statements({ statements, isAnyDate, onOpen }: { statements: readonly StatementRow[]; isAnyDate: boolean; onOpen(statementId: string): void }) {
  return (
    <div className="table-wrap table-scroll">
      <table className="table dense">
        <caption className="sr-only">정산서 목록. 판매자를 누르면 정산서 상세가 열립니다. 계좌는 은행과 끝 4자리만 보입니다</caption>
        <thead>
          <tr>
            <th scope="col">판매자·대상</th>
            <th scope="col">결제 상점</th>
            {isAnyDate ? <th scope="col">지급일</th> : null}
            <th scope="col" className="r">거래액</th>
            <th scope="col" className="r">수수료</th>
            <th scope="col" className="r">상계</th>
            <th scope="col" className="r">조정·반품비</th>
            <th scope="col" className="r">지급액</th>
            <th scope="col">상태</th>
            <th scope="col">계좌</th>
          </tr>
        </thead>
        <tbody>
          {statements.map((s) => (
            <tr key={s.statementId}>
              <td>
                <button className="link fw-b" type="button" style={{ color: 'inherit', textAlign: 'left' }} onClick={() => onOpen(s.statementId)}>{promoterText(s.promoterName)}</button>
                <span className="t-xs muted payout-target"><StatementTarget statement={s} /></span>
              </td>
              <td className="payout-nowrap">{shortStoreLabel(s)}</td>
              {isAnyDate ? <td className="payout-nowrap">{formatDateKst(s.payoutDate)}</td> : null}
              <td className="r num">{won(s.grossAmount - s.refundAmount)}</td>
              <td className="r num">{won(s.commissionAmount + s.commissionVat)}</td>
              <td className="r num">{won(s.offsetAmount)}</td>
              <td className="r num">{signedWon(s.adjustmentAmount + s.returnFeeAmount)}</td>
              <td className="r num fw-b">{won(s.payoutAmount)}</td>
              <td><span className={statementBadgeClass(s.status)}>{statusLabel(s.status)}{s.holdReason ? ` · ${holdLabel(s.holdReason)}` : ''}</span></td>
              <td className="payout-nowrap">{s.payoutBankCode ? accountText(s.payoutBankCode, s.payoutAccountLast4) : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
