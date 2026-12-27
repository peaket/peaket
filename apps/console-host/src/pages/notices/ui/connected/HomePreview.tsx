// 홈 구성 미리보기: 첫 배너와 첫 테마의 글(d5 §7.16).
import type { HomeLayoutView } from '../../model/home-layout';

export function HomePreview({ view }: { view: HomeLayoutView }) {
  return (
    <section className="widget" aria-labelledby="h-hp">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-hp">
          미리보기
        </h2>
        <span className="t-xs muted">홈 슬라이드·테마 줄 모양</span>
      </div>
      <div className="widget-body" style={{ padding: 14, display: 'grid', gap: 10 }}>
        {view.banners.slice(0, 1).map((b) => (
          <div key={b.bannerId ?? 'preview'} className="col" style={{ gap: 2 }}>
            <span className="t-sm fw-b">{b.title || '배너 제목'}</span>
            <span className="t-xs muted">{b.subtitle || b.alt || '부제'}</span>
          </div>
        ))}
        {view.themes.slice(0, 1).map((t) => (
          <div key={t.themeId ?? 'theme-preview'} className="col" style={{ gap: 2 }}>
            <span className="t-xs fw-b">{t.name || '테마 이름'}</span>
            <span className="t-xs muted">공연 {t.productionIds.length}개</span>
          </div>
        ))}
      </div>
    </section>
  );
}
