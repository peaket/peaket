// SCR-049 CS 처리함에 쌓인 정산 건(지급·대사·판매자 확인)의 종류별 수(d5 §7.10, ADR-0679).
// 열람자는 CS 처리함을 열지 못해 수만 본다. 처리하는 두 역할에게는 그 종류로 거른 처리함으로 가는 길을 준다.
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { kindLabel } from '@/entities/cs-case/kind-label';
import { settlementCaseCountsQuery } from '../model/payout-queries';

export interface SettlementCaseCountsProps {
  canAsk: boolean;
  /** 처리함을 열어 고칠 수 있는 역할인가 */
  canHandle: boolean;
}

export function SettlementCaseCounts({ canAsk, canHandle }: SettlementCaseCountsProps) {
  const read = useQuery({ ...settlementCaseCountsQuery, enabled: canAsk });
  const counts = read.data;
  return (
    <section className="widget" aria-labelledby="h-case-counts">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-case-counts">
          사람이 볼 정산 건
        </h2>
      </div>
      <div className="widget-body row wrap" style={{ gap: 8 }}>
        {read.isPending ? <p className="t-sm muted">정산 건 수를 불러오는 중…</p> : null}
        {read.isLoadingError ? (
          <p className="t-sm" role="status">
            정산 건 수를 읽지 못했습니다.{' '}
            <button className="btn btn-outline btn-sm" type="button" onClick={() => void read.refetch()}>
              다시 시도
            </button>
          </p>
        ) : null}
        {counts?.length === 0 ? <p className="t-sm muted">지급 실패나 판매자 확인처럼 사람이 볼 정산 건이 없습니다.</p> : null}
        {counts?.map(({ kind, openCount }) =>
          canHandle ? (
            <Link key={kind} className="btn btn-outline btn-sm" to={`/cs/inbox?kind=${kind}`}>
              {kindLabel(kind)} {openCount.toLocaleString('ko-KR')}건
            </Link>
          ) : (
            <span key={kind} className="badge">
              {kindLabel(kind)} {openCount.toLocaleString('ko-KR')}건
            </span>
          ),
        )}
      </div>
    </section>
  );
}
