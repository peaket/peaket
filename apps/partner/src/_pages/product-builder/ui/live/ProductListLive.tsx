'use client';
// SCR-023 [상품 목록] 실제 API 판(openapi listPartnerProducts). 거르고 이어 읽는다. 줄은 ProductRows가 그린다. 목업 ProductListSection은 ?state= 미리보기에 남긴다.
import Link from 'next/link';
import { useState } from 'react';
import { apiKey } from '@peaket/api-client/query/key';
import { listProducts, type PartnerProductPage, type PartnerProductSummary, type ProductStatus } from '@/shared/api/partner-live';
import { usePagedList } from '@/shared/lib/use-paged-list';
import { EmptyCard, ErrorCard, LoadingCard } from '@/shared/ui/Async';
import { ListRest, readCountText } from '@/shared/ui/ListRest';
import { ProductCards, ProductTable } from './ProductRows';
import { ProductionsReadState, useAllProductions } from './productions-read';
import { SelectField } from './SelectField';

const NOTE =
  '표시 가격은 굿즈 스토어 목록에 보이는 금액입니다. 택배만 되는 상품은 배송비를 더한 총액을, 현장 수령(무료)도 되는 상품은 상품가와 택배 배송비 별도를 함께 보입니다.';

const STATUS_OPTIONS: readonly { value: '' | ProductStatus; label: string }[] = [
  { value: '', label: '전체 상태' },
  { value: 'ON_SALE', label: '판매 중' },
  { value: 'NOT_STARTED', label: '판매 전' },
  { value: 'SOLD_OUT', label: '품절' },
  { value: 'HIDDEN', label: '숨김' },
  { value: 'DRAFT', label: '초안' },
  { value: 'ENDED', label: '판매 끝' },
];

/** 서버는 쪽을 나눈 뒤에 상태로 거르므로, 한 줄도 없는 쪽 뒤에 더 있을 수 있다 */
function NoProducts({ hasMore, isFiltered }: { hasMore: boolean; isFiltered: boolean }) {
  if (hasMore) return <EmptyCard title="지금까지 찾은 상품 가운데 조건에 맞는 것이 아직 없습니다">[더 보기]를 누르면 이어서 찾습니다.</EmptyCard>;
  if (isFiltered) return <EmptyCard title="조건에 맞는 상품이 없습니다">다른 조건으로 찾아 보세요.</EmptyCard>;
  return <EmptyCard title="아직 만든 상품이 없습니다">[상품 만들기]로 첫 상품을 만들어 보세요.</EmptyCard>;
}

export function LiveProductListSection({ newHref }: { newHref: string }) {
  const [kind, setKind] = useState<'' | 'goods' | 'addon'>('');
  const [q, setQ] = useState('');
  const [appliedQ, setAppliedQ] = useState('');
  const [status, setStatus] = useState<'' | ProductStatus>('');
  /** 연결한 공연. 비었으면 전체 */
  const [productionId, setProductionId] = useState('');
  const productionsRead = useAllProductions();
  const { list, reload, readMore } = usePagedList<PartnerProductSummary, PartnerProductPage>({
    queryKey: apiKey('/v1/partner/products', { query: { kind, q: appliedQ, status, linkedProductionId: productionId } }),
    start: () => (cursor, signal) =>
      listProducts(
        {
          ...(kind === '' ? {} : { ticketLinked: kind === 'addon' }),
          ...(status ? { status: [status] } : {}),
          ...(appliedQ ? { q: appliedQ } : {}),
          ...(productionId ? { linkedProductionId: productionId } : {}),
          ...(cursor ? { cursor } : {}),
          limit: 100,
        },
        signal,
      ),
    idOf: (p) => p.productId,
  });

  const items = list.status === 'ready' ? list.items : [];
  const isFiltered = kind !== '' || status !== '' || appliedQ !== '' || productionId !== '';
  const countText = list.status === 'ready' ? readCountText(items.length, list.nextCursor) : '';

  return (
    <section className="col" style={{ gap: 16 }} aria-labelledby="h-plist">
      <div className="section-title">
        <div className="row" style={{ gap: 10 }}>
          <h2 id="h-plist">상품 목록</h2>
          <span className="t-sm muted">{countText}</span>
        </div>
        <Link className="btn btn-primary max-md:hidden" href={newHref}>
          <i className="ic ic-plus" aria-hidden="true" />
          상품 만들기
        </Link>
      </div>
      <div className="row wrap" style={{ gap: 8 }} role="group" aria-label="상품 유형으로 거르기">
        <button className={kind === '' ? 'chip is-selected' : 'chip'} type="button" aria-pressed={kind === ''} onClick={() => setKind('')}>
          전체
        </button>
        <button className={kind === 'goods' ? 'chip is-selected' : 'chip'} type="button" aria-pressed={kind === 'goods'} onClick={() => setKind('goods')}>
          굿즈
        </button>
        <button className={kind === 'addon' ? 'chip is-selected' : 'chip'} type="button" aria-pressed={kind === 'addon'} onClick={() => setKind('addon')}>
          티켓 연동 부가 상품
        </button>
      </div>
      <form
        className="toolbar max-lg:grid max-lg:grid-cols-3 max-md:grid-cols-2"
        role="search"
        aria-label="상품 찾기"
        style={{ alignItems: 'flex-end', gap: 12 }}
        onSubmit={(e) => {
          e.preventDefault();
          setAppliedQ(q.trim());
        }}
      >
        <div className="field max-md:col-span-2 lg:w-[280px]">
          <label className="label" htmlFor="pl-q">
            상품 이름
          </label>
          <div className="input-group input-group-sm">
            <i className="ic ic-search ic-16" aria-hidden="true" />
            <input id="pl-q" name="q" type="search" placeholder="상품 이름 찾기" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
        </div>
        <div className="field lg:w-[180px]">
          <label className="label" htmlFor="pl-status">
            상태
          </label>
          <div className="input-group input-group-sm">
            <select id="pl-status" value={status} onChange={(e) => setStatus(e.target.value as '' | ProductStatus)}>
              {STATUS_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
            <i className="ic ic-chevron-down ic-16" aria-hidden="true" />
          </div>
        </div>
        <SelectField
          id="pl-production"
          label="연결 공연"
          value={productionId}
          onChange={setProductionId}
          options={[{ value: '', label: '전체 공연' }, ...productionsRead.productions.map((p) => ({ value: p.productionId, label: p.title }))]}
        />
        <button className="btn btn-outline max-lg:col-span-3 max-md:col-span-2" type="submit">
          찾기
        </button>
      </form>
      <ProductionsReadState read={productionsRead} />

      {list.status === 'loading' ? <LoadingCard label="상품 목록을 불러오는 중입니다" /> : null}
      {list.status === 'failed' ? <ErrorCard title="상품 목록을 불러오지 못했습니다" error={list.error} onRetry={reload} fallback="잠시 뒤 다시 불러와 주세요." /> : null}
      {list.status === 'ready' && items.length === 0 ? <NoProducts hasMore={list.nextCursor !== null} isFiltered={isFiltered} /> : null}

      {items.length > 0 ? (
        <>
          <ProductTable products={items} countText={countText} />
          <ProductCards products={items} countText={countText} />
        </>
      ) : null}
      <ListRest list={list} onMore={readMore} />
      <p className="t-xs muted">{NOTE}</p>
    </section>
  );
}
