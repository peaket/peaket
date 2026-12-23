'use client';
// 1단계 포스터·상세 이미지(d5 §6.4, ADR-0257 결정 4, ADR-0507). 두 칸을 따로 두어 상세를 먼저 골라도 포스터가 되지 않는다.
// 고른 파일은 탭 메모리에만 있고([공연 등록]이 성공한 뒤 포스터부터 한 장씩 올린다), 임시저장에는 종류·대체 텍스트·순서만 들어간다.
import { useState } from 'react';
import { imagesOfKind, moveImage, placePicked, type ImageDraft, type ImageKind } from '../../model/images';
import { FieldMessage } from './fields';
import type { PickedImage } from './image-files';
import { ImageSlot } from './ImageSlot';

export interface ImageFieldProps {
  images: readonly ImageDraft[];
  files: ReadonlyMap<string, PickedImage>;
  onImages: (next: ImageDraft[]) => void;
  attach: (pairs: readonly [string, File][]) => void;
  drop: (key: string) => void;
  /** 오류 요약에서 온 이미지 오류(있으면 줄마다 대체 텍스트 오류도 보인다) */
  error: string | undefined;
}

export function ImageField({ images, files, onImages, attach, drop, error }: ImageFieldProps) {
  const [overflow, setOverflow] = useState<ImageKind | null>(null);
  const missing = images.filter((x) => !files.has(x.key)).length;

  function pick(kind: ImageKind, picked: File[]) {
    const placed = placePicked(images, kind, picked.length, () => crypto.randomUUID());
    onImages(placed.list);
    attach(placed.assigned.map((key, i) => [key, picked[i]!]));
    setOverflow(placed.overflow > 0 ? kind : null);
  }

  const slot = (kind: ImageKind) => (
    <ImageSlot
      id={`w-images-${kind}`}
      kind={kind}
      rows={imagesOfKind(images, kind)}
      files={files}
      showAltErrors={error !== undefined}
      overflow={overflow === kind}
      onPick={(picked) => pick(kind, picked)}
      onAltChange={(key, alt) => onImages(images.map((x) => (x.key === key ? { ...x, alt } : x)))}
      onMove={(key, dir) => onImages(moveImage(images, key, dir))}
      onRemove={(key) => {
        onImages(images.filter((x) => x.key !== key));
        drop(key);
        setOverflow(null);
      }}
      onRefill={(key, file) => attach([[key, file]])}
    />
  );

  return (
    <div className="col" id="w-images" tabIndex={-1} style={{ outline: 'none', gap: 16 }}>
      <p className="hint">이미지가 없어도 초안으로 등록할 수 있습니다. 고른 이미지는 공연을 등록한 뒤 한 장씩 올립니다.</p>
      {missing > 0 ? (
        <div className="banner banner-warning" role="status">
          <i className="ic ic-alert" aria-hidden="true" />
          <div className="banner-body">이미지는 다시 골라 주세요. 이 브라우저에는 대체 텍스트와 순서만 임시저장합니다({missing}장). 줄마다 [파일 고르기]로 그 대체 텍스트에 맞는 그림을 고릅니다</div>
        </div>
      ) : null}
      {slot('POSTER')}
      {slot('DETAIL')}
      <FieldMessage id="w-images" error={error} />
    </div>
  );
}
