'use client';
// SCR-003 ② 정렬(CMP-010 Select): 정확도 · 오픈 임박 · 인기. 휴대폰은 이름을 화면 밖에 두고(보드 sr-only), 태블릿 이상은 '정렬'을 보인다.
import { useRouter } from 'next/navigation';
import { useEffect, useId, useState } from 'react';
import { MenuSelect } from '@peaket/ds/MenuSelect';
import { effectiveSort, searchUrl, SORT_OPTIONS, type SearchQuery, type SortKey } from '../model/search';

export function SortSelect({ query }: { query: SearchQuery }) {
  const router = useRouter();
  const id = useId();
  const actual = effectiveSort(query);
  const queryKey = searchUrl(query);
  const [pending, setPending] = useState<SortKey | null>(null);
  // 주소가 바뀌면(선택이 반영되거나 뒤로 가기) 기다리던 표시를 거둔다
  useEffect(() => setPending(null), [queryKey]);
  return (
    <div className="row" style={{ gap: 8 }}>
      <span className="hidden text-sm leading-[19px] text-(--text-muted) md:inline" aria-hidden="true">
        정렬
      </span>
      <div className="w-[118px] md:w-[140px]">
        <MenuSelect
          id={id}
          label="정렬"
          hideLabel
          size="sm"
          options={SORT_OPTIONS}
          value={pending ?? actual}
          onChange={(e) => {
            const next = e.target.value as SortKey;
            setPending(next);
            router.push(searchUrl(query, { sort: next }), { scroll: false });
          }}
        />
      </div>
    </div>
  );
}
