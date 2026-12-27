// 홈 구성 보기(viewer와 휴대폰, d5 §3.9 SCR-068 행). 고치는 표는 HomeBannerEditor·HomeThemeEditor다.
import { BANNER_MAX, type HomeLayoutView } from '../../model/home-layout';
import { HomeStatusBadge } from './HomeStatusBadge';

export function HomeLayoutReadOnly({ view }: { view: HomeLayoutView }) {
  return (
    <div className="col" style={{ gap: 12 }}>
      <section className="widget" aria-labelledby="h-ro-b">
        <div className="widget-head">
          <h2 className="t-sm fw-b" id="h-ro-b">
            배너
          </h2>
          <span className="t-xs muted">
            {view.banners.length}장 · 최대 {BANNER_MAX}장
          </span>
        </div>
        <div className="widget-body" style={{ padding: 12, display: 'grid', gap: 8 }}>
          {view.banners.map((b) => (
            <article key={b.bannerId ?? b.productionId} className="col" style={{ gap: 2 }}>
              <span className="t-sm fw-b">{b.title ?? b.productionId}</span>
              <span className="t-xs muted">{b.subtitle ?? b.alt}</span>
              <span>
                <HomeStatusBadge status={b.status} /> {b.reason ? <span className="t-xs muted">{b.reason}</span> : null}
              </span>
            </article>
          ))}
        </div>
      </section>
      <section className="widget" aria-labelledby="h-ro-t">
        <div className="widget-head">
          <h2 className="t-sm fw-b" id="h-ro-t">
            테마
          </h2>
        </div>
        <div className="widget-body" style={{ padding: 12, display: 'grid', gap: 8 }}>
          {view.themes.map((t) => (
            <article key={t.themeId ?? t.name} className="col" style={{ gap: 2 }}>
              <span className="t-sm fw-b">{t.name}</span>
              <span className="t-xs muted">공연 {t.productionIds.length}개</span>
              <HomeStatusBadge status={t.status} />
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}
