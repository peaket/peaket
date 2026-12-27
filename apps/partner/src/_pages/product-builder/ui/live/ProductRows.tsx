'use client';
// SCR-023 상품 목록의 표(태블릿·데스크톱)와 카드(휴대폰)
import Link from 'next/link';
import { useState } from 'react';
import type { PartnerProductSummary } from '@/shared/api/partner-live';
import { routes } from '@/shared/config/routes';
import { PRODUCT_STATUS_BADGE, PRODUCT_STATUS_LABEL, kstText, priceView, productTypeLabel, stockText } from '../../model/product-live';

export interface ProductTableProps {
  products: readonly PartnerProductSummary[];
  /** 몇 개까지 읽었는지. 끝까지 읽기 전에는 전체라고 하지 않는다 */
  countText: string;
}
export type ProductCardsProps = ProductTableProps;

export function ProductTable({ products, countText }: ProductTableProps) {
  return (
    <div className="table-wrap table-scroll max-md:hidden" role="region" aria-label="상품 목록 표" tabIndex={0}>
      <table className="table dense" style={{ minWidth: 1000 }}>
        <caption className="sr-only">상품 {countText}의 유형, 상태, 표시 가격, 재고, 판매 기간, 연결 공연</caption>
        <thead>
          <tr>
            <th scope="col">상품</th>
            <th scope="col">유형</th>
            <th scope="col">상태</th>
            <th scope="col">표시 가격</th>
            <th scope="col" className="r">
              재고(남은/전체)
            </th>
            <th scope="col">판매 기간(KST)</th>
            <th scope="col">연결 공연</th>
            <th scope="col">
              <span className="sr-only">고치기</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {products.map((p) => (
            <ProductRow key={p.productId} p={p} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ProductRow({ p }: { p: PartnerProductSummary }) {
  const price = priceView(p);
  return (
    <tr>
      <td>
        <div className="row" style={{ gap: 10 }}>
          <Thumb imageUrl={p.imageUrl} />
          <span className="fw-b">{p.name}</span>
        </div>
      </td>
      <td>{productTypeLabel(p.type)}</td>
      <td>
        <span className={PRODUCT_STATUS_BADGE[p.status]}>{PRODUCT_STATUS_LABEL[p.status]}</span>
      </td>
      <td>
        {price.sub ? (
          <div className="col" style={{ gap: 2 }}>
            <span className="fw-b num">{price.main}</span>
            <span className="t-xs muted num">{price.sub}</span>
          </div>
        ) : (
          <span className="fw-b num">{price.main}</span>
        )}
      </td>
      <td className="r nowrap">{stockText(p)}</td>
      <td>
        <div className="col" style={{ gap: 2 }}>
          <span className="num nowrap">{kstText(p.saleStartsAt)}</span>
          <span className="t-xs muted num nowrap">~ {kstText(p.saleEndsAt)}</span>
        </div>
      </td>
      <td className={p.linkedProductionTitle ? undefined : 'muted'}>{p.linkedProductionTitle ?? '연결하지 않음'}</td>
      <td>
        <Link className="btn btn-outline btn-sm" href={routes.product(p.productId)} aria-label={`${p.name} 고치기`}>
          고치기
        </Link>
      </td>
    </tr>
  );
}

export function ProductCards({ products, countText }: ProductCardsProps) {
  return (
    <ul className="col md:hidden" style={{ gap: 12 }} aria-label={`상품 ${countText}`}>
      {products.map((p) => (
        <li key={p.productId}>
          <ProductCard p={p} />
        </li>
      ))}
    </ul>
  );
}

function ProductCard({ p }: { p: PartnerProductSummary }) {
  const price = priceView(p);
  return (
    <article className="card col" style={{ padding: '14px 16px', gap: 10 }} aria-labelledby={`pl-${p.productId}`}>
      <div className="row" style={{ gap: 12, alignItems: 'flex-start' }}>
        <Thumb imageUrl={p.imageUrl} />
        <div className="col grow" style={{ gap: 2 }}>
          <h3 className="t-md fw-b" id={`pl-${p.productId}`}>
            {p.name}
          </h3>
          <span className="t-xs muted">
            {productTypeLabel(p.type)} · {p.linkedProductionTitle ?? '연결하지 않음'}
          </span>
        </div>
        <span className={PRODUCT_STATUS_BADGE[p.status]}>{PRODUCT_STATUS_LABEL[p.status]}</span>
      </div>
      <dl className="kv">
        <dt>표시 가격</dt>
        <dd className="fw-b">{price.main}</dd>
        <dt>재고(남은/전체)</dt>
        <dd>{stockText(p)}</dd>
        <dt>판매 기간</dt>
        <dd>
          {kstText(p.saleStartsAt)} ~ {kstText(p.saleEndsAt)}
        </dd>
      </dl>
      <Link className="btn btn-outline btn-sm" href={routes.product(p.productId)}>
        고치기
      </Link>
    </article>
  );
}

/** 40px 자리의 두 배 화면까지 선명한 가장 작은 파생본(docs/frontend.md §5.14.1) */
const THUMB_FILE = '320.webp';

/** 상품 사진. 이름이 바로 옆에 있어 장식으로 둔다. 사진이 없거나 받지 못하면 상자 그림이다 */
function Thumb({ imageUrl }: { imageUrl: string | null | undefined }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const isShown = Boolean(imageUrl) && failedUrl !== imageUrl;
  return (
    <span className="card-flat center muted" style={{ width: 40, height: 40, flex: 'none', padding: 0, overflow: 'hidden', borderRadius: 'var(--r-md)' }} aria-hidden="true">
      {isShown ? (
        <img src={`${imageUrl!.replace(/\/+$/, '')}/${THUMB_FILE}`} alt="" width={40} height={40} loading="lazy" decoding="async" style={{ width: '100%', height: '100%', objectFit: 'cover' }} onError={() => setFailedUrl(imageUrl!)} />
      ) : (
        <i className="ic ic-box" />
      )}
    </span>
  );
}
