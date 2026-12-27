'use client';
// SCR-026 숫자 위의 안내: 판매 단계별 집계 안내, 갱신이 늦음, 집계를 한 번도 읽지 못함.
import Link from 'next/link';
import { routes } from '@/shared/config/routes';
import type { SalePhase } from '../model/live';

interface PhaseBannerProps {
  phase: SalePhase;
  openAtText: string;
  asOfText: string;
  productionId: string;
}

/** hasNoTallyYet은 서버가 아직 집계할 것이 없다고(404) 답한 회차다 */
export function SaleNotice({ hasNoTallyYet, ...banner }: PhaseBannerProps & { hasNoTallyYet: boolean }) {
  return hasNoTallyYet && banner.phase === 'unknown' ? <NotApprovedBanner /> : <PhaseBanner {...banner} />;
}

function NotApprovedBanner() {
  return (
    <div className="banner banner-info" role="status">
      <i className="ic ic-info" aria-hidden="true" />
      <div className="banner-body">
        <span className="banner-title">판매 승인 전이라 아직 집계가 없습니다</span>
        이 회차가 승인되고 판매를 시작하면 집계가 보입니다
      </div>
    </div>
  );
}

function PhaseBanner({ phase, openAtText, asOfText, productionId }: PhaseBannerProps) {
  const report = routes.eventTab(productionId, 'settlement');
  if (phase === 'before') {
    return (
      <div className="banner banner-info" role="status">
        <i className="ic ic-info" aria-hidden="true" />
        <div className="banner-body">
          <span className="banner-title">아직 오픈 전입니다. 오픈 뒤 첫 집계를 받습니다</span>
          오픈 {openAtText}
          {asOfText === '—' ? '' : ` · 집계 기준 ${asOfText}`}
        </div>
      </div>
    );
  }
  if (phase === 'ended') {
    return (
      <div className="banner banner-info" role="status">
        <i className="ic ic-info" aria-hidden="true" />
        <div className="banner-body">
          <span className="banner-title">판매가 끝났습니다. 확정 숫자는 판매 요약 리포트에서 봅니다</span>
          {asOfText === '—' ? '' : `마지막 집계 기준 ${asOfText} · `}
          <Link className="link" href={report}>
            판매 요약 리포트
          </Link>
        </div>
      </div>
    );
  }
  return (
    <div className="banner banner-info" role="status">
      <i className="ic ic-info" aria-hidden="true" />
      <div className="banner-body">
        <span className="banner-title">약 1분 지연된 잠정 집계입니다. 확정 숫자는 판매 요약 리포트에서 봅니다</span>
        집계 기준 {asOfText} · 1분마다 갱신합니다 ·{' '}
        <Link className="link" href={report}>
          판매 요약 리포트
        </Link>
      </div>
    </div>
  );
}

/** 마지막 집계를 둔 채 새 값을 받지 못하고 있다 */
export function StaleNotice({ reason, fetching, onRetry }: { reason: string | null; fetching: boolean; onRetry: () => void }) {
  return (
    <div className="banner banner-warning" role="status">
      <i className="ic ic-alert" aria-hidden="true" />
      <div className="banner-body">
        <span className="banner-title">갱신이 늦어 마지막 집계를 보여 주고 있습니다</span>
        {reason ?? '다시 확인하는 중입니다.'}
        <button className="btn btn-outline btn-sm" type="button" onClick={onRetry} disabled={fetching} style={{ marginLeft: 8 }}>
          지금 다시 확인
        </button>
      </div>
    </div>
  );
}

/** 집계를 한 번도 받지 못했다 */
export function TallyFailure({ message, fetching, onRetry }: { message: string | null; fetching: boolean; onRetry: () => void }) {
  return (
    <section className="card state" role="alert">
      <h3 className="t-md fw-b">실시간 집계를 불러오지 못했습니다</h3>
      <p className="t-sm muted">{message ?? '잠시 뒤 다시 시도해 주세요.'}</p>
      <button className="btn btn-secondary" type="button" onClick={onRetry} disabled={fetching} aria-busy={fetching}>
        <i className="ic ic-refresh" aria-hidden="true" />
        다시 확인
      </button>
    </section>
  );
}
