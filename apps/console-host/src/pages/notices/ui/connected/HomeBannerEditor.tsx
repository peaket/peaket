// 홈 배너 표(SCR-068 [홈 구성], d5 §7.16): 더하기·지우기, 차례, 공연 고르기, 이미지 올리기, 글과 노출 기간.
import { useState } from 'react';
import { ALT_MAX, BANNER_MAX, SUBTITLE_MAX, TITLE_MAX, type ApprovedProduction, type BannerView } from '../../model/home-layout';
import { bannerKey, moveItem, newBanner, patchBanner, removeItem, type HomeApproval } from '../../model/home-layout-edit';
import { HomeItemHead } from './HomeItemHead';
import { HomePeriodFields } from './HomePeriodFields';
import { ProductionPickerDialog } from './ProductionPickerDialog';
import type { ProductionNames } from './production-name';

interface HomeBannerEditorProps {
  banners: BannerView[];
  approval?: HomeApproval;
  productions: readonly ApprovedProduction[];
  nameOf: ProductionNames;
  /** 이 화면에서 올린 이미지의 주소 */
  previews: Readonly<Record<string, string>>;
  onChange: (banners: BannerView[]) => void;
  onUpload: (index: number, file: File) => void;
  busy: boolean;
}

export function HomeBannerEditor({ banners, approval, productions, nameOf, previews, onChange, onUpload, busy }: HomeBannerEditorProps) {
  const [pickingFor, setPickingFor] = useState<number | null>(null);
  const patch = (index: number, change: Partial<BannerView>) => onChange(patchBanner(banners, index, change, approval));
  const isFull = banners.length >= BANNER_MAX;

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
          <button className="btn btn-secondary btn-sm" type="button" onClick={() => (isFull ? undefined : onChange([...banners, newBanner()]))} aria-disabled={isFull ? 'true' : undefined}>
            배너 추가
          </button>
        </span>
      </div>
      <div className="widget-body" style={{ gap: 12 }}>
        <p className="hint">이미지는 가로 1,240×400px 이상의 가로형 JPEG·PNG·WebP로 10MB까지 올립니다. 이미지 안의 일시·장소는 대체 텍스트에도 적어 주세요.</p>
        {banners.map((b, i) => (
          <article key={bannerKey(b)} className="col home-item" aria-label={`${i + 1}번 배너`}>
            <HomeItemHead kind="배너" index={i} count={banners.length} status={b.status} reason={b.reason} onMove={(delta) => onChange(moveItem(banners, i, delta))} onRemove={() => onChange(removeItem(banners, i))} />
            <div className="field">
              <span className="label" id={`banner-production-label-${i}`}>
                공연 (필수)
              </span>
              <button className="input input-sm event-field" type="button" aria-haspopup="dialog" aria-labelledby={`banner-production-label-${i} banner-production-${i}`} onClick={() => setPickingFor(i)}>
                <span id={`banner-production-${i}`} className={b.productionId ? undefined : 'muted'}>
                  {b.productionId ? nameOf(b.productionId) : '공연을 골라 주세요'}
                </span>
                <i className="ic ic-chevron-down" aria-hidden="true" />
              </button>
            </div>
            <label className="field">
              <span className="label">이미지 (필수)</span>
              <input
                className="input input-sm"
                style={{ paddingTop: 8 }}
                name={`banner-image-${i}`}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                disabled={busy}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) onUpload(i, file);
                }}
              />
            </label>
            <BannerImage imageId={b.imageId} alt={b.alt} url={previews[b.imageId]} />
            <label className="field">
              <span className="label">제목 (필수, {TITLE_MAX}자까지)</span>
              <input className="input input-sm" name={`banner-title-${i}`} type="text" maxLength={TITLE_MAX} value={b.title ?? ''} onChange={(e) => patch(i, { title: e.target.value })} />
            </label>
            <label className="field">
              <span className="label">부제 (필수, {SUBTITLE_MAX}자까지)</span>
              <input className="input input-sm" name={`banner-subtitle-${i}`} type="text" maxLength={SUBTITLE_MAX} value={b.subtitle ?? ''} onChange={(e) => patch(i, { subtitle: e.target.value })} />
            </label>
            <label className="field">
              <span className="label">대체 텍스트 (필수)</span>
              <input className="input input-sm" name={`banner-alt-${i}`} type="text" maxLength={ALT_MAX} value={b.alt} onChange={(e) => patch(i, { alt: e.target.value })} />
            </label>
            <HomePeriodFields name={`banner-${i}`} period={b} onChange={(period) => patch(i, period)} />
          </article>
        ))}
        {banners.length === 0 ? <p className="muted">배너가 없습니다. [배너 추가]로 시작하세요.</p> : null}
      </div>
      {pickingFor !== null ? (
        <ProductionPickerDialog
          productions={productions}
          chosenIds={[banners[pickingFor]?.productionId ?? '']}
          onSelect={(productionId) => {
            patch(pickingFor, { productionId });
            setPickingFor(null);
          }}
          onClose={() => setPickingFor(null)}
        />
      ) : null}
    </section>
  );
}

/** 방금 올린 이미지는 그림으로, 전에 올린 이미지는 있다는 사실만 보인다(서버가 그 주소를 주지 않는다) */
export function BannerImage({ imageId, alt, url }: { imageId: string; alt: string; url: string | undefined }) {
  const [brokenUrl, setBrokenUrl] = useState<string | null>(null);
  if (!imageId) return <p className="t-xs muted">아직 올린 이미지가 없습니다.</p>;
  if (!url) return <p className="t-xs muted">올려 둔 이미지를 씁니다. 바꾸려면 새 파일을 골라 주세요.</p>;
  if (brokenUrl === url) return <p className="t-xs muted">이미지를 올렸습니다. 미리보기는 불러오지 못했습니다.</p>;
  return <img className="home-banner-image" src={url} alt={alt || '올린 배너 이미지 미리보기'} onError={() => setBrokenUrl(url)} />;
}
