// SCR-070 목록 하나의 '더 보기' 단추. 더 받을 쪽이 없으면 그리지 않는다.
import type { ListName } from '../model/use-investigation-read';
import type { LoadMore } from '../model/use-load-more';

export interface MoreButtonProps {
  list: ListName;
  label: string;
  more: LoadMore;
}

export function MoreButton({ list, label, more }: MoreButtonProps) {
  if (!more.hasMore(list)) return null;
  return (
    <button className="btn btn-outline btn-sm" type="button" disabled={more.loading !== null} onClick={() => void more.loadMore(list)}>
      {more.loading === list ? '더 불러오는 중…' : `${label} 더 보기`}
    </button>
  );
}
