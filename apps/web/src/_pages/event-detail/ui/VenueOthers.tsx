'use client';
// 이 공연장의 다른 공연(d5 §5.2 ⑮). 화면에 가까워지면 공개 검색(공연장 필터)으로 받아 카드 줄로 보인다. 없거나 받지 못하면 검색 링크만 남긴다.
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import type { ProductionCard } from '@peaket/api-client/model';
import { searchHref } from '@/shared/config/genres';
import { PicturePoster } from '@/shared/ui/PicturePoster';

const MAX = 8;
const STATUS_TEXT: Partial<Record<NonNullable<ProductionCard['saleStatus']>, { text: string; cls: string }>> = {
  UPCOMING: { text: '오픈 예정', cls: 'badge badge-primary' },
  ON_SALE: { text: '판매 중', cls: 'badge badge-success' },
  SOLD_OUT: { text: '매진', cls: 'badge badge-danger' },
};

async function load(placeId: string, productionId: string): Promise<ProductionCard[]> {
  const [{ listSearchResults }, api] = await Promise.all([import('@peaket/api-client/endpoints/catalog'), import('@/shared/api')]);
  api.ensureBrowserApi();
  const r = await listSearchResults({ placeId: [placeId] });
  return (r.data.items ?? []).filter((c) => c.eventId && c.title && c.productionId !== productionId).slice(0, MAX);
}

export function VenueOthers({ placeId, placeName, productionId }: { placeId: string; placeName: string; productionId: string }) {
  const [cards, setCards] = useState<ProductionCard[]>([]);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    let live = true;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        io.disconnect();
        load(placeId, productionId).then(
          (list) => live && setCards(list),
          () => undefined,
        );
      },
      { rootMargin: '400px' },
    );
    io.observe(el);
    return () => {
      live = false;
      io.disconnect();
    };
  }, [placeId, productionId]);

  return (
    <div ref={root} className="col gap-3">
      <div className="row between gap-3">
        <h3 className="t-md fw-b">이 공연장의 다른 공연</h3>
        <Link className="link-more" href={searchHref.venue(placeId)} aria-label={`${placeName} 공연 전체보기`}>
          전체보기
          <i className="ic ic-chevron-right" aria-hidden="true" />
        </Link>
      </div>
      {cards.length > 0 ? (
        <ul className="relative -mx-4 row items-stretch gap-3 overflow-x-auto px-4 [scrollbar-width:none] md:mx-0 md:px-0 lg:gap-4">
          {cards.map((c) => {
            const status = STATUS_TEXT[c.saleStatus ?? 'ON_SALE'];
            return (
              <li key={c.productionId} className="w-[132px] flex-none md:w-[160px]">
                <Link className="col gap-2" href={`/events/${encodeURIComponent(c.eventId!)}`} style={{ color: 'inherit' }}>
                  <PicturePoster src={c.posterUrl} alt={c.posterAlt || `${c.title} 포스터`} width={300} height={400} sizes="160px" className="rounded-(--r-md)" fallbackLabel={c.title} />
                  <span className="t-sm fw-b line-clamp-2">{c.title}</span>
                  {status ? (
                    <span className="row">
                      <span className={status.cls}>{status.text}</span>
                    </span>
                  ) : null}
                </Link>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
