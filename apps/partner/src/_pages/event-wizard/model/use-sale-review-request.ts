'use client';
// SCR-021 5단계의 전송: 확인 창을 거쳐 판매 승인을 요청하거나(POST) 변경을 취소하고(DELETE), 결과를 알린 뒤 현황을 다시 읽는다.
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { productionChanged } from '@/shared/api/queries/productions';
import { payoutAccountQuery } from '@/shared/api/queries/account';
import { useAttemptKeys } from '@/shared/lib/use-attempt-keys';
import { useSending } from '@/shared/lib/use-sending';
import { isReviewOutcomeUnknown, problemOf, type SaleReviewProblem, saleReviewView, toSaleReviewBody } from './sale-review-live';
import { saleReviewQuery } from './sale-review-query';
import type { SaleReviewFormState } from './use-sale-review-form';

/** 요청·변경 취소의 결과 */
export interface SaleReviewNotice {
  tone: 'ok' | 'bad';
  text: string;
  /** 까닭을 풀 화면으로 가는 링크를 단다 */
  fixIn?: SaleReviewProblem['fixIn'];
}

export interface SaleReviewRequestOptions {
  productionId: string;
  editor: SaleReviewFormState;
  /** 거절의 까닭이 역할이면 버튼을 끈다(ADR-0508) */
  onRefused: (error: unknown) => void;
}

/** 한 일의 결과 글. lost는 답을 받지 못해 됐는지 모를 때다 */
const REQUEST_TEXT = {
  done: '판매 승인을 요청했습니다. 운영자가 확인하면 상태가 바뀝니다.',
  lost: '답을 받지 못했습니다. 판매 승인 요청이 이미 접수됐을 수 있습니다. 지금 상태를 확인하고, 아직 요청할 수 있으면 적은 값 그대로 다시 보내 주세요.',
};
const CANCEL_TEXT = {
  done: '변경 요청을 취소했습니다. 마지막 승인 내용으로 돌아갔습니다.',
  lost: '답을 받지 못했습니다. 변경이 이미 취소됐을 수 있습니다. 지금 상태를 확인하고, 그대로면 다시 취소해 주세요.',
};

/** 멱등 키를 기억하는 이름 */
const REQUEST = 'request';

const api = () => import('@/shared/api');

export function useSaleReviewRequest({ productionId, editor, onRefused }: SaleReviewRequestOptions) {
  const queryClient = useQueryClient();
  const [confirm, setConfirm] = useState<'request' | 'cancel' | null>(null);
  const { isSending: busy, send: exclusively } = useSending();
  const attempts = useAttemptKeys();
  const [notice, setNotice] = useState<SaleReviewNotice | null>(null);

  /** 공연이 바뀌었거나 바뀌었을 수 있다. 이 현황과 함께 다른 화면의 공연도 다시 받는다 */
  const rereadChanged = async (o: { keepsTyped: boolean }) => {
    await productionChanged(queryClient, productionId);
    const reread = queryClient.getQueryState(saleReviewQuery(productionId).queryKey);
    // 이미 접수돼 다시 보낼 수 없으면, 다시 보내려고 기억한 계좌번호도 치운다
    if (reread?.status === 'success' && !(reread.data && saleReviewView(reread.data).canRequest)) attempts.forget(REQUEST);
    editor.settle(reread?.status === 'success' ? reread.data : undefined, o);
  };

  const send = async (request: () => Promise<unknown>, text: { done: string; lost: string }) => {
    setNotice(null);
    try {
      await request();
    } catch (e) {
      setConfirm(null);
      if (isReviewOutcomeUnknown(e)) {
        setNotice({ tone: 'bad', text: text.lost });
        await rereadChanged({ keepsTyped: true });
        return;
      }
      const p = problemOf(e);
      onRefused(e);
      if (p.needsPayout) editor.askPayout();
      setNotice({ tone: 'bad', text: p.message, fixIn: p.fixIn });
      if (p.reload) await rereadChanged({ keepsTyped: false });
      return;
    }
    setConfirm(null);
    setNotice({ tone: 'ok', text: text.done });
    // 처음 낸 계좌는 이제 등록한 계좌다
    await Promise.all([productionChanged(queryClient, productionId), queryClient.invalidateQueries({ queryKey: payoutAccountQuery.queryKey })]);
    // 받아들인 값이다. 현황을 다시 읽지 못했어도 계좌번호를 남기지 않는다
    editor.discard();
  };

  return {
    confirm,
    busy,
    notice,
    closeConfirm: () => setConfirm(null),
    /** 칸을 보고, 맞으면 요청할지 묻는다 */
    askRequest: () => {
      setNotice(null);
      if (editor.check()) setConfirm('request');
    },
    askCancel: () => setConfirm('cancel'),
    sendRequest: () =>
      exclusively(async () => {
        if (!editor.check()) {
          setConfirm(null);
          return;
        }
        await send(async () => {
          const { partnerApi, OPERATIONS } = await api();
          const body = toSaleReviewBody(editor.form, editor);
          await attempts.send(REQUEST, JSON.stringify(body), (idempotencyKey) =>
            partnerApi().request(OPERATIONS.createPartnerProductionSaleReview, { params: { productionId }, body, idempotencyKey }),
          );
        }, REQUEST_TEXT);
      }),
    cancelChange: () =>
      exclusively(() =>
        send(async () => {
          const { partnerApi, OPERATIONS } = await api();
          await partnerApi().request(OPERATIONS.deletePartnerProductionSaleReview, { params: { productionId } });
        }, CANCEL_TEXT),
      ),
  };
}

export type SaleReviewRequest = ReturnType<typeof useSaleReviewRequest>;
