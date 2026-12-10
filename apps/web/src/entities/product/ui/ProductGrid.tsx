'use client';
// 상품 카드 격자(CMP-074 ProductCard simple·with-options, 보드 SCR-015 카탈로그). 휴대폰 2열 · 태블릿 3열 · 데스크톱 4열.
// - 글자 묶음 1행은 [상품 이름(2줄 말줄임) | 장바구니 아이콘 버튼(44×44, ic-cart)], 그 아래 줄은 두 칸을 다 쓴다(ADR-0066).
// - 카드의 링크는 상품 이름 하나다. 그 클릭 영역만 가상 요소로 카드 전체로 넓히고, 장바구니 버튼은 그 위에 따로 누른다.
// - 옵션 있는 상품의 버튼은 aria-haspopup="dialog"와 '… 옵션 고르고 장바구니에 담기', 품절은 aria-disabled + <품절> 배지로 잇는다.
// - 사진이 있으면 파생본(<picture>)을, 없으면 자리 그림 아이콘을 그린다(목업·미리보기).
// - 판매 상태 배지(계약 saleStatus)는 목록 카드가 늘 보인다: 판매 예정·판매 중·품절·판매 종료.
// 누른 뒤의 일(옵션 시트·토스트)은 부르는 쪽(onCart)이 한다.
import Link from 'next/link';
import type { CSSProperties } from 'react';
import { cx } from '@/shared/lib/cx';
import { PicturePoster } from '@/shared/ui/PicturePoster';
import { displayPrice, productHref, saleStatusBadge, type ProductView } from '../model';

const TITLE_CLAMP: CSSProperties = {
  alignSelf: 'center',
  color: 'inherit',
  display: '-webkit-box',
  WebkitLineClamp: 2,
  WebkitBoxOrient: 'vertical',
  overflow: 'hidden',
};
const FULL: CSSProperties = { gridColumn: '1/-1' };
const DISABLED_BTN: CSSProperties = { alignSelf: 'start', background: 'var(--surface-disabled)', color: 'var(--text-disabled)', borderColor: 'transparent' };
const IMAGE_SIZES = '(min-width: 1024px) 280px, (min-width: 768px) 220px, 45vw';

export interface ProductGridProps<P extends ProductView = ProductView> {
  products: readonly P[];
  /** 장바구니 아이콘 버튼을 눌렀을 때(품절이면 부르지 않는다) */
  onCart?: (product: P) => void;
  /** 격자 목록 클래스(기본: 2·3·4열) */
  className?: string;
  /** 목록 이름을 가리킬 제목 id */
  labelledBy?: string;
}

export function ProductGrid<P extends ProductView = ProductView>({ products, onCart, className, labelledBy }: ProductGridProps<P>) {
  return (
    <ul
      className={cx('grid grid-cols-2 gap-x-3 gap-y-6 md:grid-cols-3 md:gap-x-4 md:gap-y-7 lg:grid-cols-4 lg:gap-x-6 lg:gap-y-8', className)}
      aria-labelledby={labelledBy}
    >
      {products.map((p) => (
        <ProductCard key={p.id} product={p} onCart={onCart} />
      ))}
    </ul>
  );
}

function cartLabel(p: ProductView): string {
  if (p.options?.length) return `${p.title} 옵션 고르고 장바구니에 담기`;
  if (p.roundText) return `${p.title} ${p.roundText} 장바구니에 담기`;
  return `${p.title} 장바구니에 담기`;
}

export function ProductCard<P extends ProductView = ProductView>({ product: p, onCart }: { product: P; onCart?: (product: P) => void }) {
  const price = displayPrice(p);
  const soldOut = p.soldOut === true || p.saleStatus === 'SOLD_OUT';
  const soldOutId = `so-${p.id}`;
  const sale = p.saleStatus ? saleStatusBadge(p.saleStatus) : undefined;
  return (
    <li className="relative col gap-2.5 lg:gap-3">
      {p.imageUrl ? (
        <PicturePoster
          src={p.imageUrl}
          alt={p.imageAlt || `${p.title} 상품 사진`}
          width={1}
          height={1}
          sizes={IMAGE_SIZES}
          className="w-full"
          style={{ borderRadius: 'var(--r-lg)', overflow: 'hidden' }}
        />
      ) : (
        <span className="card-flat center muted" style={{ aspectRatio: 1 }} aria-hidden="true">
          <i className={`ic ic-${p.icon} ic-48 md:size-16`} />
        </span>
      )}
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) auto', columnGap: 8, rowGap: 4 }}>
        <Link className="t-sm fw-b after:absolute after:inset-0 after:content-[''] md:text-base md:leading-[22px]" href={productHref(p.id)} style={TITLE_CLAMP}>
          {p.title}
        </Link>
        {soldOut ? (
          <button
            className="icon-btn icon-btn-outline relative z-[1]"
            type="button"
            aria-disabled="true"
            aria-label={cartLabel(p)}
            aria-describedby={soldOutId}
            style={DISABLED_BTN}
          >
            <i className="ic ic-cart" aria-hidden="true" />
          </button>
        ) : (
          <button
            className="icon-btn icon-btn-outline relative z-[1]"
            type="button"
            aria-haspopup={p.options?.length ? 'dialog' : undefined}
            aria-label={cartLabel(p)}
            style={{ alignSelf: 'start' }}
            onClick={() => onCart?.(p)}
          >
            <i className="ic ic-cart" aria-hidden="true" />
          </button>
        )}
        {p.roundText ? (
          <span className="t-xs muted" style={FULL}>
            {p.roundText}
          </span>
        ) : null}
        <span className="t-md fw-b num lg:text-xl lg:leading-[27px]" style={FULL}>
          {price.main}
        </span>
        {price.sub ? (
          <span className="t-xs muted num" style={FULL}>
            {price.sub}
          </span>
        ) : null}
        <span className="t-xs muted" style={FULL}>
          판매자 {p.sellerName}
        </span>
        {soldOut || sale || p.stockText || p.ticketOnly ? (
          <span className="row wrap" style={{ ...FULL, gap: 4 }}>
            {soldOut ? (
              <span className={sale?.cls ?? 'badge badge-danger'} id={soldOutId}>
                {sale?.text ?? '품절'}
              </span>
            ) : sale ? (
              <span className={sale.cls}>{sale.text}</span>
            ) : null}
            {!soldOut && p.stockText ? <span className="badge">{p.stockText}</span> : null}
            {p.ticketOnly ? <span className="badge badge-primary">티켓 보유자 전용</span> : null}
          </span>
        ) : null}
      </div>
    </li>
  );
}
