// 화면 전환·조회 대기 중 맨 글자만 보이던 자리를 카드 스켈레톤으로 대신한다.
// 화면 낭독기에는 SkeletonGroup이 '불러오는 중'을 읽어 주고, 화면에는 막대만 보인다.
import { Skeleton, SkeletonGroup } from '@peaket/ds/Skeleton';
import { cx } from '@/shared/lib/cx';

const WIDTHS = ['100%', '86%', '68%', '52%'] as const;

export function PageLoadingSkeleton({
  label,
  lines = 3,
  className,
  title = true,
}: {
  /** 화면 낭독기용 상태 글 */
  label: string;
  lines?: number;
  className?: string;
  title?: boolean;
}) {
  return (
    <SkeletonGroup label={label} className={cx('card-flat col px-4 py-5 md:px-5', className)} style={{ gap: 12 }}>
      {title ? <Skeleton variant="title" width="42%" /> : null}
      {Array.from({ length: lines }, (_, i) => (
        <Skeleton key={i} variant="text" width={WIDTHS[i % WIDTHS.length]} />
      ))}
    </SkeletonGroup>
  );
}
