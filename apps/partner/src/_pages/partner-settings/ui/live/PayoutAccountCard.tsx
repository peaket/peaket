// 지금 정산금 지급 계좌. 은행과 끝 4자리만 그린다.
import type { PayoutAccountView } from '../../model/payout-live';

export function PayoutAccountCard({ view }: { view: PayoutAccountView }) {
  return (
    <section className="card pad-lg col gap-4 max-md:gap-3 max-md:p-4" aria-labelledby="h-po-live">
      <h2 className="t-lg" id="h-po-live">
        정산금 지급 계좌
      </h2>
      {view.empty ? null : <p className="t-sm muted">판매 승인을 요청할 때 낸 계좌입니다. 그 뒤 파트너 관리자가 바꿨으면 바꾼 계좌가 보입니다.</p>}
      {view.empty ? (
        <p className="t-sm muted">아직 정산 계좌가 없습니다. 파트너 관리자가 여기서 등록하거나, 공연의 판매 승인을 요청할 때 함께 냅니다.</p>
      ) : (
        <dl className="kv md:grid-cols-[132px_minmax(0,1fr)] md:[&_dd]:text-left" style={{ alignItems: 'center' }}>
          <dt>은행</dt>
          <dd>{view.bankName}</dd>
          <dt>계좌</dt>
          <dd className="num">
            <span aria-hidden="true">****</span>
            {view.last4}
            <span className="sr-only">(끝 4자리)</span>
          </dd>
          <dt>예금주</dt>
          <dd>
            {view.holderVerified ? (
              <span className="badge badge-success">
                <i className="ic ic-check" aria-hidden="true" />
                예금주 확인 완료
              </span>
            ) : (
              <span className="badge badge-warning">예금주 확인 전</span>
            )}
          </dd>
          <dt>지급 보류</dt>
          <dd>
            <PayoutHold view={view} />
          </dd>
        </dl>
      )}
      <div className="banner banner-info">
        <i className="ic ic-info" aria-hidden="true" />
        <div className="banner-body">예금주가 판매자 상호나 대표자와 같은 계좌만 받습니다 · 바꾸면 3영업일 동안 지급이 보류됩니다</div>
      </div>
    </section>
  );
}

function PayoutHold({ view }: { view: PayoutAccountView }) {
  if (view.holdUntilText) {
    return (
      <span className="badge badge-warning">
        <i className="ic ic-clock" aria-hidden="true" />
        {view.holdUntilText}까지 보류(계좌 변경)
      </span>
    );
  }
  if (view.agencySyncPending) return <span className="badge badge-warning">결제사 수정 대기</span>;
  return '없음';
}
