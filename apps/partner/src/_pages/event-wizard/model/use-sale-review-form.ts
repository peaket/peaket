'use client';
// SCR-021 5단계의 입력: 적은 값과 칸의 오류. 적기 전에는 서버의 판매자 정보를 보인다. 계좌번호는 이 상태에만 두고 저장소에 두지 않는다.
import { useEffect, useMemo, useState } from 'react';
import { emptySaleReviewForm, formFromStatus, saleReviewFieldId, saleReviewView, sellerFieldsToReview, validateSaleReview, type SaleReviewForm, type SaleReviewIssue, type SaleReviewStatusLike } from './sale-review-live';

const EMPTY_FORM = emptySaleReviewForm();

export function useSaleReviewForm(served: SaleReviewStatusLike | undefined, { hasRegisteredPayout, isWheelchairShort }: { hasRegisteredPayout: boolean; isWheelchairShort: boolean }) {
  const initialForm = useMemo(() => (served ? formFromStatus(served) : EMPTY_FORM), [served]);
  /** 사람이 적은 값. 적기 전에는 서버 값을 보인다 */
  const [edited, setEdited] = useState<SaleReviewForm | null>(null);
  const [issues, setIssues] = useState<SaleReviewIssue[]>([]);
  /** 등록한 계좌가 있어도 결제사 등록이 덜 끝나 서버가 계좌를 달라고 했다 */
  const [isPayoutRequired, setPayoutRequired] = useState(false);
  const form = edited ?? initialForm;
  const asksPayout = !hasRegisteredPayout || isPayoutRequired;

  useEffect(() => {
    if (issues.length === 0) return;
    document.getElementById(saleReviewFieldId(issues[0]!.field))?.focus();
  }, [issues]);

  /** 적던 값과 그 값의 오류를 버리고 서버 값에서 다시 시작한다 */
  const discard = () => {
    setEdited(null);
    setIssues([]);
  };

  return {
    form,
    issues,
    asksPayout,
    askPayout: () => setPayoutRequired(true),
    /** 저장된 값과 달라 PEAKET 검토로 갈 판매자 정보의 항목 이름 */
    fieldsToReview: sellerFieldsToReview(form, served?.seller ?? null),
    hasIssue: (field: string) => issues.some((i) => i.field === field),
    change: (next: (now: SaleReviewForm) => SaleReviewForm) => setEdited((now) => next(now ?? initialForm)),
    discard,
    /** 현황을 다시 읽었다. 읽지 못했으면(undefined) 적던 값을 둔다. 고칠 수 없는 상태가 됐으면 계좌번호까지 남기지 않는다 */
    settle: (reread: SaleReviewStatusLike | undefined, { keepsTyped }: { keepsTyped: boolean }) => {
      if (reread === undefined) return;
      if (!keepsTyped || !saleReviewView(reread).editable) discard();
    },
    /** 보내도 되는가. 틀린 칸이 있으면 칸에 알린다 */
    check: (): boolean => {
      const found = validateSaleReview(form, { asksPayout, isWheelchairShort });
      setIssues(found);
      return found.length === 0;
    },
  };
}

export type SaleReviewFormState = ReturnType<typeof useSaleReviewForm>;
