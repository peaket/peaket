// SCR-065 계약 탭: 계약한 사업자, 지금 조건, 변경 요청, 변경 이력. 승인은 SCR-046에서 한다.
import { Link } from 'react-router';
import { formatBp, formatKst, guaranteeLabel, periodLabel } from '../model/contracts';
import type { ContractTermsRead, PromoterDetail } from '../model/promoter-queries';
import type { ContractChange } from '../model/use-contract-change';
import { ContractBusiness } from './ContractBusiness';
import { ContractChangeForm } from './ContractChangeForm';

export interface ContractTabProps {
  detail: PromoterDetail;
  terms: ContractTermsRead;
  canWrite: boolean;
  change: ContractChange;
}

const approvalPath = (approvalId: string): string => `/cs/approvals/${approvalId}`;

export function ContractTab({ detail, terms, canWrite, change }: ContractTabProps) {
  // 계약 칸은 API 계약에서 선택이라 없을 수 있다
  if (!detail.contract) return null;
  const current = detail.contract;
  const isPending = Boolean(detail.pendingContractApprovalId);
  return (
    <>
      <ContractBusiness detail={detail} />
      {isPending ? (
        <div className="banner banner-warning" role="status">
          <div className="banner-body">
            <span className="banner-title">계약 변경 승인 대기</span>
            승인 대기 · 요청자가 아닌 총괄 책임자가 승인해야 적용됩니다. 승인 전에는 지금 값 {formatBp(current.commissionRateBp)}를 씁니다.
          </div>
          <Link className="btn btn-outline btn-sm" to={approvalPath(detail.pendingContractApprovalId!)}>승인 업무 보기</Link>
        </div>
      ) : null}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2,minmax(0,1fr))', gap: 16 }}>
        <div className="field">
          <span className="label">지금 중개수수료율</span>
          <p className="t-md fw-b">{formatBp(current.commissionRateBp)}</p>
        </div>
        <div className="field">
          <span className="label">지금 계약 보증</span>
          <p className="t-md fw-b">{formatBp(current.guaranteeRateBp)} · {guaranteeLabel(current.guaranteeKind)}</p>
        </div>
      </div>
      <dl className="kv">
        <dt>적용 시작</dt>
        <dd>{formatKst(current.validFrom)}</dd>
        <dt>적용 끝</dt>
        <dd>{periodLabel(current.validUntil)}</dd>
        <dt>승인 업무</dt>
        <dd>{current.approvalId ? <Link className="link" to={approvalPath(current.approvalId)}>승인 업무 보기</Link> : '첫 계약(승인 없음)'}</dd>
      </dl>
      <div className="banner banner-info">
        <div className="banner-body">수수료율·보증 변경은 운영자가 요청하고 총괄 책임자가 승인합니다(2인). 바꾼 값은 승인 뒤 판매 승인을 받는 공연부터 쓰고, 판매 승인 때 회차에 고정됩니다.</div>
      </div>
      {canWrite ? (
        <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
          <button className="btn btn-primary" type="button" onClick={change.toggle} disabled={isPending}>
            변경 요청
          </button>
        </div>
      ) : null}
      {change.isOpen && canWrite && !isPending ? <ContractChangeForm current={current} change={change} /> : null}
      <section className="col" style={{ gap: 8 }} aria-labelledby="h-history">
        <h3 className="t-sm fw-b" id="h-history">변경 이력</h3>
        <ContractHistory terms={terms} />
      </section>
    </>
  );
}

function ContractHistory({ terms }: Pick<ContractTabProps, 'terms'>) {
  if (!terms.data) {
    if (!terms.isError) return <p className="t-sm muted" role="status">변경 이력을 불러오는 중…</p>;
    return (
      <div className="row wrap" role="alert" style={{ gap: 8 }}>
        <p className="t-sm">변경 이력을 불러오지 못했습니다.</p>
        <button className="btn btn-outline btn-sm" type="button" onClick={() => void terms.refetch()}>다시 시도</button>
      </div>
    );
  }
  if (terms.data.length === 0) return <p className="t-sm muted">계약 기간이 없습니다.</p>;
  return (
    <ol className="timeline">
      {terms.data.map((t) => (
        <li className="tl-item" key={`${t.validFrom}-${t.approvalId ?? 'first'}`}>
          <span className={`tl-dot ${t.validUntil ? 'info' : 'ok'}`} aria-hidden="true" />
          <div className="col" style={{ gap: 2 }}>
            <span className="t-sm fw-b">
              수수료율 {formatBp(t.commissionRateBp)} · 보증 {formatBp(t.guaranteeRateBp)} {guaranteeLabel(t.guaranteeKind)}
              {t.validUntil ? '' : ' · 지금 계약'}
            </span>
            <span className="t-xs muted">{formatKst(t.validFrom)} ~ {t.validUntil ? formatKst(t.validUntil) : '상한 없음'} · {t.approvalId ? '변경 승인' : '첫 계약'}</span>
          </div>
        </li>
      ))}
    </ol>
  );
}
