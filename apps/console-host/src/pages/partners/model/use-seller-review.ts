// SCR-065 판매자 정보 변경 요청의 승인·반려(F-07-9). 탭을 오가도 쓰던 사유를 지키려고 탭이 아니라 파트너 작업대가 든다.
// 다른 파트너를 고르면 작업대가 새로 열려 앞 파트너의 초안과 요청 ID가 남지 않는다.
import { useEffect, useRef, useState } from 'react';
import type { SellerChangeDecisionResult } from '@peaket/api-client/model';
import { promotersChanged } from '@/shared/api/promoters-query';
import { promoterDetailQuery, sellerChangeDecided } from './promoter-queries';
import {
  EMPTY_SELLER_REVIEW,
  beginSellerReview,
  decisionLabel,
  editSellerReview,
  reviewTargets,
  sellerDecisionBody,
  sellerFieldErrorsOf,
  sellerReviewProblemMessage,
  storedDecisionNotice,
  storedDecisionOf,
  validateSellerDecision,
  type SellerDecisionErrors,
  type SellerReviewDecision,
  type SellerReviewDraft,
} from './seller-review';
import type { PromoterDesk, PromoterNotice } from './use-promoter-desk';

/** requestId: 지금 상세에 있는 검토 중 요청. 없으면 null */
export function useSellerReview({ promoterId, requestId, desk }: { promoterId: string; requestId: string | null; desk: PromoterDesk }) {
  const { client, setNotice, isSelected } = desk;
  const [draft, setDraft] = useState<SellerReviewDraft>(EMPTY_SELLER_REVIEW);
  const { decision, reason, category, fieldErrors } = draft;
  const categoryRef = useRef<HTMLSelectElement>(null);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  // 오류를 그린 뒤 첫 오류 칸으로 초점을 옮긴다(d2 §3.1). 칸을 고쳐 오류가 줄 때는 옮기지 않는다.
  const shouldFocusError = useRef(false);
  useEffect(() => {
    if (!shouldFocusError.current) return;
    shouldFocusError.current = false;
    if (fieldErrors.category) categoryRef.current?.focus();
    else if (fieldErrors.reason) reasonRef.current?.focus();
  }, [fieldErrors]);

  const showFieldErrors = (errors: SellerDecisionErrors) => {
    shouldFocusError.current = true;
    setDraft((prev) => ({ ...prev, error: null, fieldErrors: errors }));
  };

  /** 결정이 저장된 뒤: 먼저 알리고 검토 칸을 닫은 다음 상세를 다시 읽는다. */
  const finish = async (result: PromoterNotice, decidedId: string) => {
    setNotice(result);
    setDraft(EMPTY_SELLER_REVIEW);
    try {
      await client.fetchQuery(promoterDetailQuery(promoterId));
    } catch {
      // 결정은 이미 저장됐다. 그 요청만 비우고 다시 읽기 실패를 알림에 붙인다.
      sellerChangeDecided(client, promoterId, decidedId);
      if (!isSelected(promoterId)) return;
      setNotice({ tone: result.tone, text: `${result.text} 바뀐 정보를 다시 읽지 못했습니다. 목록을 새로 고쳐 확인해 주세요.` });
    }
  };

  const decide = async () => {
    if (!requestId || !decision) return;
    // 그 사이 상세가 새 요청으로 바뀌었으면 옛 요청 ID로 보내지 않는다(404가 난다).
    if (!reviewTargets(draft, promoterId, requestId)) {
      setDraft(EMPTY_SELLER_REVIEW);
      return;
    }
    const invalid = validateSellerDecision(decision, reason, category);
    if (Object.keys(invalid).length > 0) {
      showFieldErrors(invalid);
      return;
    }
    const sent = sellerDecisionBody(decision, reason, category);
    setDraft((prev) => ({ ...prev, busy: true, error: null, fieldErrors: {} }));
    try {
      const { createOpsPromoterSellerProfileChangeDecision } = await import('@peaket/api-client/endpoints/ops');
      const saved = (await createOpsPromoterSellerProfileChangeDecision(promoterId, requestId, sent)).data as SellerChangeDecisionResult;
      // 승인된 변경은 상호를 바꿀 수 있다
      void promotersChanged(client);
      // 응답을 기다리는 사이 다른 파트너를 골랐으면 그 화면에 알리지 않는다.
      if (!isSelected(promoterId)) return;
      // 다른 사람이 먼저 같은 상태로 결정했으면 서버는 200과 처음 저장한 값을 준다(J-T45 ③).
      const earlier = storedDecisionNotice(sent, { status: saved.status ?? sent.decision, reasonCategory: saved.reasonCategory, reason: saved.reason });
      await finish(earlier ? { tone: 'bad', text: earlier } : { tone: 'ok', text: `판매자 정보 변경 요청을 ${decisionLabel(decision)}했습니다.` }, requestId);
    } catch (e) {
      if (!isSelected(promoterId)) return;
      const stored = storedDecisionOf(e, sent);
      const earlier = stored ? storedDecisionNotice(sent, stored) : null;
      const serverErrors = sellerFieldErrorsOf(e);
      if (earlier) await finish({ tone: 'bad', text: earlier }, requestId);
      else if (Object.keys(serverErrors).length > 0) showFieldErrors(serverErrors);
      else setDraft((prev) => ({ ...prev, error: sellerReviewProblemMessage(e) }));
    } finally {
      setDraft((prev) => (prev.busy ? { ...prev, busy: false } : prev));
    }
  };

  return {
    draft,
    /** 사유를 적는 중인 결정. 초안이 지금 요청의 것이 아니면 null이다 */
    openDecision: reviewTargets(draft, promoterId, requestId) ? decision : null,
    categoryRef,
    reasonRef,
    /** 승인·반려를 누름: 지금 상세의 요청에 묶어 새로 적는다 */
    begin: (next: SellerReviewDecision) => {
      if (requestId) setDraft(beginSellerReview(promoterId, requestId, next));
    },
    edit: (change: Parameters<typeof editSellerReview>[1]) => setDraft((prev) => editSellerReview(prev, change)),
    cancel: () => setDraft(EMPTY_SELLER_REVIEW),
    decide,
  };
}

export type SellerReview = ReturnType<typeof useSellerReview>;
