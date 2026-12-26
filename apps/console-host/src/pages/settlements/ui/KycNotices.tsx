// SCR-049 토스 지급 합계가 KYC 기준에 다가간 셀러의 예고.
import { formatDateKst, won, type BatchDetail } from '../model/settlement-payout';

export function KycNotices({ detail }: { detail: BatchDetail | null }) {
  const noticed = detail?.kycNotices.filter((k) => k.notice);
  return (
    <section className="widget" aria-labelledby="h-kyc">
      <div className="widget-head"><h2 className="t-sm fw-b" id="h-kyc">KYC 예고</h2></div>
      <div className="widget-body col" style={{ gap: 8 }}>
        {noticed?.length === 0 ? <p className="t-sm muted">예고 대상 셀러가 없습니다.</p> : null}
        {noticed?.map((k) => (
          <div key={k.promoterId} className="banner banner-warning" role="status">
            <div className="banner-body">
              <span className="banner-title">KYC 예고</span>
              {k.promoterId} · {formatDateKst(k.from)}~{formatDateKst(k.to)} 토스 지급 합계 {won(k.amount)} (기준 {won(k.threshold)})
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
