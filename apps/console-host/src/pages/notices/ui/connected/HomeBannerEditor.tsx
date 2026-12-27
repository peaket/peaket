// 홈 배너 표(SCR-068 [홈 구성], d5 §7.16): 더하기, 차례, 칸 고치기, 이미지 올리기.
import { fromKstInput, toKstInput } from '@/shared/lib/kst-input';
import { ALT_MAX, BANNER_MAX, SUBTITLE_MAX, TITLE_MAX, type BannerView } from '../../model/home-layout';
import { moveItem, newBanner, patchBanner, type HomeApproval } from '../../model/home-layout-edit';
import { HomeStatusBadge } from './HomeStatusBadge';

interface HomeBannerEditorProps {
  banners: BannerView[];
  approval?: HomeApproval;
  onChange: (banners: BannerView[]) => void;
  onUpload: (index: number, file: File) => void;
}

export function HomeBannerEditor({ banners, approval, onChange, onUpload }: HomeBannerEditorProps) {
  const patch = (index: number, change: Partial<BannerView>) => onChange(patchBanner(banners, index, change, approval));
  const addBanner = () => {
    if (banners.length < BANNER_MAX) onChange([...banners, newBanner()]);
  };

  return (
    <section className="widget" aria-labelledby="h-hb">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-hb">
          배너
        </h2>
        <span className="t-xs muted">
          {banners.length}장 · 최대 {BANNER_MAX}장
        </span>
        <span className="actions">
          <button className="btn btn-secondary btn-sm" type="button" onClick={addBanner} aria-disabled={banners.length >= BANNER_MAX ? 'true' : undefined}>
            배너 추가
          </button>
        </span>
      </div>
      <div className="widget-body" style={{ padding: 12, display: 'grid', gap: 12 }}>
        <p className="hint">
          배너 이미지는 운영자가 올린 가로형 이미지(가로 1,240×400px 이상 [가정])입니다. 제목 40자·부제 80자와 대체 텍스트를 적어 주세요.
        </p>
        {banners.map((b, i) => (
          <article key={b.bannerId ?? `new-${i}`} className="col" style={{ gap: 6, borderTop: i ? '1px solid var(--border)' : undefined, paddingTop: i ? 10 : 0 }}>
            <div className="row between" style={{ gap: 8 }}>
              <span className="row" style={{ gap: 6 }}>
                <span className="num fw-b">{i + 1}</span>
                <HomeStatusBadge status={b.status} />
                {b.reason ? <span className="t-xs muted">{b.reason}</span> : null}
              </span>
              <span className="row" style={{ gap: 4 }}>
                <button className="btn btn-ghost btn-sm" type="button" onClick={() => onChange(moveItem(banners, i, -1))} aria-label={`${i + 1}번 배너 위로`}>
                  위
                </button>
                <button className="btn btn-ghost btn-sm" type="button" onClick={() => onChange(moveItem(banners, i, 1))} aria-label={`${i + 1}번 배너 아래로`}>
                  아래
                </button>
              </span>
            </div>
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <label className="field">
                <span className="label">공연 ID</span>
                <input className="input input-sm" name={`banner-production-${i}`} type="text" value={b.productionId} onChange={(e) => patch(i, { productionId: e.target.value })} />
              </label>
              <label className="field">
                <span className="label">이미지</span>
                <input
                  className="input input-sm"
                  name={`banner-image-${i}`}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) onUpload(i, file);
                  }}
                />
              </label>
              <label className="field">
                <span className="label">제목 (40자)</span>
                <input className="input input-sm" name={`banner-title-${i}`} type="text" maxLength={TITLE_MAX} value={b.title ?? ''} onChange={(e) => patch(i, { title: e.target.value })} />
              </label>
              <label className="field">
                <span className="label">부제 (80자)</span>
                <input className="input input-sm" name={`banner-subtitle-${i}`} type="text" maxLength={SUBTITLE_MAX} value={b.subtitle ?? ''} onChange={(e) => patch(i, { subtitle: e.target.value })} />
              </label>
            </div>
            <label className="field">
              <span className="label">대체 텍스트 (필수)</span>
              <input className="input input-sm" name={`banner-alt-${i}`} type="text" maxLength={ALT_MAX} value={b.alt} onChange={(e) => patch(i, { alt: e.target.value })} />
            </label>
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <label className="field">
                <span className="label">노출 시작 (KST)</span>
                <input className="input input-sm" name={`banner-from-${i}`} type="datetime-local" value={toKstInput(b.displayFrom)} onChange={(e) => { const at = fromKstInput(e.target.value); if (at) patch(i, { displayFrom: at }); }} />
              </label>
              <label className="field">
                <span className="label">노출 끝 (KST)</span>
                <input className="input input-sm" name={`banner-until-${i}`} type="datetime-local" value={toKstInput(b.displayUntil)} onChange={(e) => { const at = fromKstInput(e.target.value); if (at) patch(i, { displayUntil: at }); }} />
              </label>
            </div>
          </article>
        ))}
        {banners.length === 0 ? <p className="muted">배너가 없습니다. [배너 추가]로 시작하세요.</p> : null}
      </div>
    </section>
  );
}
