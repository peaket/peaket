'use client';
// 장르별 랭킹은 첫 화면 아래에서 스스로 랭킹 파일을 받는 조각이다. 첫 JS에서 빼고, 화면에 들어올 때만 싣는다.
// 홈 첫 JS 예산(§5.8 '홈·공연 상세·굿즈(ISR)')의 CI 여유를 0.2kB 이상 남긴다(CIFIX-web-budget-2026-12-06).
import { useEffect, useRef, useState, type ComponentType } from 'react';

const loadRanking = () => import('./RankingSection').then((m) => m.RankingSection);

/** 랭킹의 loading 뼈대와 비슷한 높이. 랭킹이 늦게 붙어도 아래 내용이 위로 올라오지 않는다 */
const PLACEHOLDER_HEIGHT = 360;

export function RankingLazy() {
  const [Ranking, setRanking] = useState<ComponentType | null>(null);
  const holder = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let cancelled = false;
    const show = () => {
      void loadRanking()
        .then((loaded) => {
          if (!cancelled) setRanking(() => loaded);
        })
        .catch(() => {
          // 청크를 받지 못하면 랭킹만 빠진다. 홈의 다른 내용은 그대로다.
        });
    };
    const el = holder.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      show();
      return () => {
        cancelled = true;
      };
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        observer.disconnect();
        show();
      },
      { rootMargin: '0px' },
    );
    observer.observe(el);
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, []);
  return Ranking ? (
    <Ranking />
  ) : (
    <div ref={holder} className="col mx-auto w-full max-w-[1280px] px-4 md:px-6 lg:px-8" style={{ minHeight: PLACEHOLDER_HEIGHT }} aria-hidden="true" />
  );
}
