'use client';
// 상품 상세를 서버에서 못 읽었을 때(5xx·연결 실패)의 화면(openapi getShopProduct, docs/frontend.md §4.1 '오류 모양').
// 서버 title·detail은 보이지 않고 문의 번호(traceId)와 [다시 시도]만 보인다. [다시 시도]는 페이지를 다시 불러온다(ISR 다시 읽기).
import Link from 'next/link';
import { AppShell } from '@/widgets/app-shell';

export interface ProductLoadErrorProps {
  traceId?: string;
  dark?: boolean;
}

export function ProductLoadError({ traceId, dark = false }: ProductLoadErrorProps) {
  return (
    <AppShell dark={dark} current="shop">
      <main className="page-main" id="main" tabIndex={-1}>
        <div className="mx-auto col w-full max-w-[600px] gap-5 px-4 pt-6 pb-12 md:px-6 lg:pt-12">
          <Link className="row t-sm muted" href="/shop" style={{ gap: 2, alignSelf: 'flex-start' }}>
            <i className="ic ic-chevron-left ic-16" aria-hidden="true" />
            굿즈 스토어
          </Link>
          <div className="card state col" role="alert" style={{ gap: 12 }}>
            <span className="state-icon is-danger">
              <i className="ic ic-alert-circle" aria-hidden="true" />
            </span>
            <h1 className="t-lg">상품을 불러오지 못했습니다</h1>
            <p className="t-sm muted">잠시 뒤 다시 시도해 주세요. 계속되면 고객센터에 문의해 주세요.</p>
            {traceId ? <p className="t-xs muted">문의 번호 {traceId}</p> : null}
            <div className="row" style={{ gap: 8 }}>
              <button className="btn btn-primary" type="button" onClick={() => window.location.reload()}>
                <i className="ic ic-refresh" aria-hidden="true" />
                다시 시도
              </button>
              <Link className="btn btn-outline" href="/shop">
                굿즈 스토어로
              </Link>
            </div>
          </div>
        </div>
      </main>
    </AppShell>
  );
}
