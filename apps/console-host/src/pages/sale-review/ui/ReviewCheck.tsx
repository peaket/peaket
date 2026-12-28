// SCR-048 확인 항목 하나의 표시(d5 §7.9 ② 여섯 가지). 서버에는 휠체어석 확인만 실리고, 나머지는 빠뜨리지 않게 돕는 화면 장치다.
import { withObjectParticle } from '@/shared/lib/josa';
import { REVIEW_CHECKS, type ApprovalDraft, type ReviewCheckKey } from '../model/use-approval-draft';

export interface ReviewCheckProps {
  item: ReviewCheckKey;
  /** 승인을 정할 수 있을 때만 보인다 */
  isShown: boolean;
  isDisabled: boolean;
  draft: ApprovalDraft;
}

export function ReviewCheck({ item, isShown, isDisabled, draft }: ReviewCheckProps) {
  if (!isShown) return null;
  const id = `sr-check-${item}`;
  return (
    <label className="check-row t-sm" htmlFor={id}>
      <input className="cb" type="checkbox" id={id} checked={draft.checked.has(item)} disabled={isDisabled} onChange={() => draft.toggleCheck(item)} />
      {withObjectParticle(REVIEW_CHECKS.find((c) => c.key === item)?.label ?? '')} 확인했습니다
    </label>
  );
}
