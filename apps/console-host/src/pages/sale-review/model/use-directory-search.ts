// SCR-048 아티스트·공연장 찾기 한 번: 찾는 중, 찾은 것, 없음, 실패를 가른다. 누를 때만 찾는다.
import { useState } from 'react';
import { saleReviewProblem } from './sale-review';

export interface DirectorySearch<T> {
  /** 아직 찾지 않았으면 null */
  found: { q: string; items: readonly T[] } | null;
  isSearching: boolean;
  problem: string | null;
  search(q: string): Promise<void>;
  /** 새로 만든 것을 목록 맨 앞에 둔다 */
  prepend(item: T): void;
}

export function useDirectorySearch<T>(read: (q: string) => Promise<readonly T[]>): DirectorySearch<T> {
  const [found, setFound] = useState<DirectorySearch<T>['found']>(null);
  const [isSearching, setSearching] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  return {
    found,
    isSearching,
    problem,
    search: async (raw) => {
      const q = raw.trim();
      if (q === '' || isSearching) return;
      setSearching(true);
      setProblem(null);
      try {
        setFound({ q, items: await read(q) });
      } catch (e) {
        setFound(null);
        setProblem(saleReviewProblem(e).message);
      } finally {
        setSearching(false);
      }
    },
    prepend: (item) => setFound((prev) => ({ q: prev?.q ?? '', items: [item, ...(prev?.items ?? [])] })),
  };
}
