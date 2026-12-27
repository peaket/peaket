// 배너·테마 한 줄의 표시 상태(d5 §7.16).
import type { HomeStatus } from '../../model/home-layout';

const BADGE_CLASS: Readonly<Record<HomeStatus, string>> = {
  '게시 중': 'badge badge-success',
  예정: 'badge badge-primary',
  끝남: 'badge',
  '노출 안 됨': 'badge badge-warning',
};

export function HomeStatusBadge({ status }: { status: HomeStatus }) {
  return <span className={BADGE_CLASS[status]}>{status}</span>;
}
