'use client';
// SCR-021 5단계의 입력: 적은 값과 칸의 오류. 적기 전에는 서버의 판매자 정보를 보인다. 계좌번호는 이 상태에만 두고 저장소에 두지 않는다.
import { useEffect, useMemo, useState } from 'react';
import { emptySaleReviewForm, formFromStatus, saleReviewFieldId, validateSaleReview, type SaleReviewForm, type SaleReviewIssue, type SaleReviewStatusLike } from './sale-review-live';

const EMPTY_FORM = emptySaleReviewForm();

export function useSaleReviewForm(served: SaleReviewStatusLike | undefined) {
  const initialForm = useMemo(() => (served ? formFromStatus(served) : EMPTY_FORM), [served]);
  /** 사람이 적은 값. 적기 전에는 서버 값을 보이고, 현황을 새로 읽으면 버린다 */
  const [edited, setEdited] = useState<SaleReviewForm | null>(null);
  const [issues, setIssues] = useState<SaleReviewIssue[]>([]);
  const form = edited ?? initialForm;

  useEffect(() => {
    if (issues.length === 0) return;
    document.getElementById(saleReviewFieldId(issues[0]!.field))?.focus();
  }, [issues]);

  return {
    form,
    issues,
    hasIssue: (field: string) => issues.some((i) => i.field === field),
    change: (next: (now: SaleReviewForm) => SaleReviewForm) => setEdited((now) => next(now ?? initialForm)),
    /** 적던 값을 버리고 서버 값에서 다시 시작한다 */
    discard: () => setEdited(null),
    /** 보내도 되는가. 틀린 칸이 있으면 칸에 알린다 */
    check: (): boolean => {
      const found = validateSaleReview(form);
      setIssues(found);
      return found.length === 0;
    },
  };
}

export type SaleReviewFormState = ReturnType<typeof useSaleReviewForm>;
