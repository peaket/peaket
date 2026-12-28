'use client';
// 등록 정보 고치기에서 서버에 올라간 이미지 목록. 작은 그림을 누르면 가장 큰 파생본을 크게 본다.
import { useState } from 'react';
import type { PartnerHomeImage } from '@/shared/api/partner-live';
import { ImageViewer } from '@/shared/ui/ImageViewer';
import { largestDerivative, THUMBNAIL } from '../../model/edit-images';
import type { ImageKind } from '../../model/images';
import { ImageThumb } from './ImageThumb';

export function UploadedImages({ kind, images }: { kind: ImageKind; images: readonly PartnerHomeImage[] }) {
  const [openId, setOpenId] = useState<string | null>(null);
  if (images.length === 0) return null;

  const labelOf = (img: PartnerHomeImage) => (kind === 'POSTER' ? '포스터' : `상세 ${img.order + 1}`);
  const viewable = images.flatMap((img) => {
    const src = largestDerivative(img.derivatives);
    return src ? [{ id: img.imageId, src, name: labelOf(img), alt: img.alt }] : [];
  });
  const openIndex = viewable.findIndex((x) => x.id === openId);

  return (
    <>
      <ul className="col" style={{ gap: 6 }} aria-label={kind === 'POSTER' ? '올라간 포스터' : `올라간 상세 이미지 ${images.length}장`}>
        {images.map((img) => (
          <li key={img.imageId} className="row" style={{ gap: 8 }}>
            {img.derivatives[THUMBNAIL] ? <ImageThumb src={img.derivatives[THUMBNAIL]} name={labelOf(img)} width={39} height={52} onOpen={() => setOpenId(img.imageId)} /> : null}
            <span className={kind === 'POSTER' ? 'badge badge-primary' : 'badge'}>{labelOf(img)}</span>
            <span className="t-sm grow">{img.alt}</span>
            {img.takenDownAt ? <span className="badge badge-danger">운영팀이 내림</span> : null}
          </li>
        ))}
      </ul>
      {openIndex >= 0 ? <ImageViewer images={viewable} startIndex={openIndex} onClose={() => setOpenId(null)} /> : null}
    </>
  );
}
