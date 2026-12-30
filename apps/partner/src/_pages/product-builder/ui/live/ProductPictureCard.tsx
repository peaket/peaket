'use client';
// SCR-023 상품 사진 한 장(ADR-0674 결정 9). 저장된 상품에만 달 수 있어 고치기 화면에만 보인다.
import { useRef } from 'react';
import { pictureFileUrl } from '../../model/product-picture';
import { useProductPicture, type ProductPictureOptions } from '../../model/use-product-picture';
import { NoticeBanner } from './NoticeBanner';
import { FieldError, invalidProps } from './product-fields';

export interface ProductPictureCardProps extends ProductPictureOptions {
  isBusy: boolean;
}

export function ProductPictureCard({ isBusy, ...options }: ProductPictureCardProps) {
  const picture = useProductPicture(options);
  const inputRef = useRef<HTMLInputElement>(null);
  const { imageUrl } = options.saved;
  const savedAlt = options.saved.attributes?.imageAlt;

  return (
    <section className="card col max-md:hidden" style={{ padding: 24, gap: 16 }} aria-labelledby="h-picture">
      <h2 className="t-lg" id="h-picture">
        상품 사진
      </h2>
      <div className="row wrap" style={{ gap: 16, alignItems: 'flex-start' }}>
        <span className="card-flat center muted" style={{ width: 160, height: 160, flex: 'none', padding: 0, overflow: 'hidden' }}>
          {imageUrl ? (
            <img
              src={pictureFileUrl(imageUrl, 320)}
              alt={typeof savedAlt === 'string' ? savedAlt : '올린 상품 사진'}
              width={160}
              height={160}
              decoding="async"
              style={{ width: '100%', height: '100%', objectFit: 'cover' }}
            />
          ) : (
            <span className="t-sm">사진 없음</span>
          )}
        </span>
        <div className="col grow" style={{ gap: 12, minWidth: 260 }}>
          <p className="t-sm muted" id="picture-hint">
            JPEG·PNG·WebP, 10MB까지입니다. 가로 800px 이상인 사진을 한 장 고릅니다. 올리면 스토어에 바로 보입니다.
          </p>
          <div className="row wrap" style={{ gap: 8, position: 'relative' }}>
            <input
              ref={inputRef}
              className="sr-only"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              aria-label="상품 사진 파일"
              tabIndex={-1}
              disabled={isBusy}
              onChange={(e) => {
                const chosen = e.target.files?.[0];
                // 비워 두어야 고친 같은 파일을 다시 골라도 알 수 있다
                e.target.value = '';
                if (chosen) picture.pick(chosen);
              }}
            />
            <button className="btn btn-outline" type="button" disabled={isBusy} aria-describedby="picture-hint picture-e" onClick={() => inputRef.current?.click()}>
              사진 고르기
            </button>
            {imageUrl ? (
              <button className="btn btn-ghost" type="button" disabled={isBusy} onClick={picture.remove}>
                사진 지우기
              </button>
            ) : null}
          </div>
          <FieldError id="picture-e">{picture.fileProblem ?? undefined}</FieldError>
          {picture.file ? (
            <>
              <p className="t-sm" style={{ overflowWrap: 'anywhere' }}>
                고른 파일: {picture.file.name}
              </p>
              <div className="field">
                <label className="label" htmlFor="picture-alt">
                  사진 설명 (필수)
                </label>
                <input
                  className="input"
                  id="picture-alt"
                  type="text"
                  placeholder="예: 파란 불이 켜진 응원봉"
                  value={picture.alt}
                  disabled={isBusy}
                  onChange={(e) => picture.changeAlt(e.target.value)}
                  {...invalidProps('picture-alt-e', picture.altProblem ?? undefined)}
                />
                <span className="hint">화면을 보지 못하는 사람에게 읽어 줍니다</span>
                <FieldError id="picture-alt-e">{picture.altProblem ?? undefined}</FieldError>
              </div>
              <button className="btn btn-primary" type="button" disabled={isBusy} aria-busy={isBusy} style={{ alignSelf: 'flex-start' }} onClick={picture.upload}>
                {isBusy ? <span className="spinner" aria-hidden="true" /> : null}
                {imageUrl ? '이 사진으로 바꾸기' : '사진 올리기'}
              </button>
            </>
          ) : null}
          <NoticeBanner notice={picture.notice} />
        </div>
      </div>
    </section>
  );
}
