// 홈 구성 미리보기(d5 §7.16): 지금 홈에 나올 배너 슬라이드와 테마 줄을 차례대로 보인다. 예정·끝남·노출 안 됨은 빠진다.
import type { HomeLayoutView } from '../../model/home-layout';
import { bannerKey, themeKey } from '../../model/home-layout-edit';
import type { ProductionNames } from './production-name';

interface HomePreviewProps {
  view: HomeLayoutView;
  nameOf: ProductionNames;
  previews: Readonly<Record<string, string>>;
}

export function HomePreview({ view, nameOf, previews }: HomePreviewProps) {
  const banners = view.banners.filter((b) => b.status === '게시 중');
  const themes = view.themes.filter((t) => t.status === '게시 중');
  return (
    <section className="widget" aria-labelledby="h-hp">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-hp">
          미리보기
        </h2>
        <span className="t-xs muted">게시하면 지금 홈에 나올 것</span>
      </div>
      <div className="widget-body" style={{ gap: 14 }}>
        {banners.length === 0 ? <p className="t-sm muted">지금 나올 배너가 없습니다.</p> : null}
        <div className="home-preview-slides">
          {banners.map((b, i) => (
            <div key={bannerKey(b)} className="home-preview-slide">
              {previews[b.imageId] ? <img className="home-banner-image" src={previews[b.imageId]} alt="" /> : null}
              <span className="t-xs muted">
                {i + 1} / {banners.length}
              </span>
              <span className="t-md fw-b">{b.title || '제목 없음'}</span>
              <span className="t-xs muted">{b.subtitle || '부제 없음'}</span>
            </div>
          ))}
        </div>
        {themes.length === 0 ? <p className="t-sm muted">지금 나올 테마가 없습니다.</p> : null}
        {themes.map((t) => (
          <div key={themeKey(t)} className="col" style={{ gap: 6 }}>
            <span className="t-sm fw-b">{t.name || '이름 없는 테마'}</span>
            <div className="row" style={{ gap: 6, overflowX: 'auto' }}>
              {t.productionIds.map((id) => (
                <span key={id} className="badge badge-outline">
                  {nameOf(id)}
                </span>
              ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
