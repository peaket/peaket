// 홈 구성 보기(viewer와 휴대폰, d5 §3.9 SCR-068 행). 고치는 표는 HomeBannerEditor·HomeThemeEditor다.
import { kstDateTime } from '@/shared/lib/kst';
import { BANNER_MAX, THEME_MAX, type HomeLayoutView } from '../../model/home-layout';
import { bannerKey, themeKey } from '../../model/home-layout-edit';
import { HomeStatusBadge } from './HomeStatusBadge';
import type { ProductionNames } from './production-name';

const periodText = ({ displayFrom, displayUntil }: { displayFrom: string; displayUntil: string }): string => `${kstDateTime(displayFrom)} ~ ${kstDateTime(displayUntil)}`;

export function HomeLayoutReadOnly({ view, nameOf }: { view: HomeLayoutView; nameOf: ProductionNames }) {
  return (
    <>
      <section className="widget" aria-labelledby="h-ro-b">
        <div className="widget-head">
          <h2 className="t-sm fw-b" id="h-ro-b">
            배너
          </h2>
          <span className="t-xs muted">
            {view.banners.length}장 · 최대 {BANNER_MAX}장
          </span>
        </div>
        <div className="widget-body" style={{ gap: 12 }}>
          {view.banners.length === 0 ? <p className="t-sm muted">배너가 없습니다.</p> : null}
          {view.banners.map((b) => (
            <article key={bannerKey(b)} className="col home-item" style={{ gap: 2 }}>
              <span className="t-sm fw-b">{b.title ?? nameOf(b.productionId)}</span>
              <span className="t-xs muted">{b.subtitle ?? b.alt}</span>
              <span className="t-xs muted">{nameOf(b.productionId)}</span>
              <span className="t-xs muted">{periodText(b)}</span>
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
          <span className="t-xs muted">
            {view.themes.length}개 · 최대 {THEME_MAX}개
          </span>
        </div>
        <div className="widget-body" style={{ gap: 12 }}>
          {view.themes.length === 0 ? <p className="t-sm muted">테마가 없습니다.</p> : null}
          {view.themes.map((t) => (
            <article key={themeKey(t)} className="col home-item" style={{ gap: 2 }}>
              <span className="t-sm fw-b">{t.name}</span>
              <span className="t-xs muted">{t.productionIds.map(nameOf).join(' · ')}</span>
              <span className="t-xs muted">{periodText(t)}</span>
              <span>
                <HomeStatusBadge status={t.status} /> {t.reason ? <span className="t-xs muted">{t.reason}</span> : null}
              </span>
            </article>
          ))}
        </div>
      </section>
    </>
  );
}
