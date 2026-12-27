'use client';
// SCR-021 5단계의 전송: 확인 창을 거쳐 판매 승인을 요청하거나(POST) 변경을 취소하고(DELETE), 결과를 알린 뒤 현황을 다시 읽는다.
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { productionChanged } from '@/shared/api/queries/productions';
import { problemOf, toSaleReviewBody } from './sale-review-live';
import type { SaleReviewFormState } from './use-sale-review-form';

/** 요청·변경 취소의 결과 */
export interface SaleReviewNotice {
  tone: 'ok' | 'bad';
  text: string;
  /** 등록 정보 고치기로 가는 링크를 단다 */
  fixInEdit?: true | undefined;
}

export interface SaleReviewRequestOptions {
  productionId: string;
  editor: SaleReviewFormState;
  /** 거절의 까닭이 역할이면 버튼을 끈다(ADR-0508) */
  onRefused: (error: unknown) => void;
}

const api = () => import('@/shared/api');

export function useSaleReviewRequest({ productionId, editor, onRefused }: SaleReviewRequestOptions) {
  const queryClient = useQueryClient();
  const [confirm, setConfirm] = useState<'request' | 'cancel' | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<SaleReviewNotice | null>(null);

  /** 요청이나 취소로 공연이 바뀌었다. 이 현황과 함께 다른 화면의 공연도 다시 받는다 */
  const rereadChanged = async () => {
    await productionChanged(queryClient, productionId);
    editor.discard();
  };

  const send = async (request: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setNotice(null);
    try {
      await request();
      setConfirm(null);
      setNotice({ tone: 'ok', text: done });
      await rereadChanged();
    } catch (e) {
      const p = problemOf(e);
      onRefused(e);
      setConfirm(null);
      setNotice({ tone: 'bad', text: p.message, fixInEdit: p.fixInEdit });
      if (p.reload) await rereadChanged();
    } finally {
      setBusy(false);
    }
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
    sendRequest: async () => {
      if (busy) return;
      if (!editor.check()) {
        setConfirm(null);
        return;
      }
      await send(async () => {
        const { partnerApi, OPERATIONS } = await api();
        await partnerApi().request(OPERATIONS.createPartnerProductionSaleReview, { params: { productionId }, body: toSaleReviewBody(editor.form) });
      }, '판매 승인을 요청했습니다. 운영자가 확인하면 상태가 바뀝니다.');
    },
    cancelChange: async () => {
      if (busy) return;
      await send(async () => {
        const { partnerApi, OPERATIONS } = await api();
        await partnerApi().request(OPERATIONS.deletePartnerProductionSaleReview, { params: { productionId } });
      }, '변경 요청을 취소했습니다. 마지막 승인 내용으로 돌아갔습니다.');
    },
  };
}

export type SaleReviewRequest = ReturnType<typeof useSaleReviewRequest>;
