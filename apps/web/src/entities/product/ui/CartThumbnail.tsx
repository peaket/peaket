// 장바구니·주문서 상품 줄의 작은 사진. 사진이 있으면 상품 카드·상세와 같은 파생본(PicturePoster)을 쓰고, 없으면 자리 그림 아이콘을 둔다.
import { PicturePoster } from '@/shared/ui/PicturePoster';

export interface CartThumbnailProps {
  imageUrl?: string;
  imageAlt?: string;
  title: string;
  icon: 'box' | 'bag';
  /** 한 변 픽셀(기본 64, 드로어 56) */
  size?: number;
}

export function CartThumbnail({ imageUrl, imageAlt, title, icon, size = 64 }: CartThumbnailProps) {
  if (imageUrl) {
    return (
      <PicturePoster
        src={imageUrl}
        alt={imageAlt || `${title} 상품 사진`}
        width={1}
        height={1}
        sizes={`${size}px`}
        className="shrink-0"
        style={{ width: size, height: size, flex: 'none', borderRadius: 'var(--r-md)', overflow: 'hidden' }}
      />
    );
  }
  return (
    <span className="card-flat center muted" style={{ width: size, height: size, flex: 'none' }} aria-hidden="true">
      <i className={`ic ic-${icon} ic-24`} />
    </span>
  );
}
