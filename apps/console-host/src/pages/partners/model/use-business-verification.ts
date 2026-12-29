// SCR-065 사업자 확인(ADR-0665). 화면에서 본 세 값을 보내고, 그 사이 바뀌었으면 새로 읽어 다시 보게 한다.
import { useState } from 'react';
import type { OpsBusinessVerificationCreate } from '@peaket/api-client/model';
import { promoterChanged, type PromoterDetail } from './promoter-queries';
import { hasBusinessIdentity } from './business-info';
import type { PromoterDesk } from './use-promoter-desk';

/** 대조한 세 값. 하나라도 비어 있으면 확인할 수 없어 null이다 */
export function seenBusinessOf({ seller, legalName }: Pick<PromoterDetail, 'seller' | 'legalName'>): OpsBusinessVerificationCreate | null {
  if (!seller || !hasBusinessIdentity(seller)) return null;
  return { businessRegNo: seller.businessRegNo!, legalName: seller.legalName ?? legalName, representative: seller.representative! };
}

/** 서버 Problem → 화면 글. 서버 원문은 보이지 않는다 */
export function verificationProblemMessage(err: unknown): string {
  const { status, type } = (err ?? {}) as { status?: number; type?: string };
  if (status === 403) return '사업자 확인은 운영자·총괄 책임자만 할 수 있습니다.';
  if (type === 'business-info-changed') return '그 사이 사업자 정보가 바뀌었습니다. 새로 읽은 정보를 다시 대조해 주세요.';
  if (type === 'business-info-incomplete') return '사업자등록번호·상호·대표자가 모두 있어야 확인할 수 있습니다.';
  return '사업자 확인을 남기지 못했습니다. 잠시 뒤 다시 시도해 주세요.';
}

export function useBusinessVerification(detail: PromoterDetail | undefined, { client, setNotice, isSelected }: PromoterDesk) {
  const [isSending, setSending] = useState(false);
  const seen = detail ? seenBusinessOf(detail) : null;

  const verify = async () => {
    if (!detail || !seen || isSending) return;
    const { promoterId } = detail;
    const notify = (tone: 'ok' | 'bad', text: string) => {
      if (isSelected(promoterId)) setNotice({ tone, text });
    };
    setSending(true);
    try {
      const { createOpsPromoterBusinessVerification } = await import('@peaket/api-client/endpoints/ops');
      await createOpsPromoterBusinessVerification(promoterId, seen);
      notify('ok', '사업자 확인을 남겼습니다.');
    } catch (e) {
      notify('bad', verificationProblemMessage(e));
    } finally {
      setSending(false);
    }
    // 성공이든 거절이든 서버의 지금 상태를 다시 읽어 보인다
    await promoterChanged(client, promoterId);
  };

  return { canVerify: seen !== null, isSending, verify };
}

export type BusinessVerification = ReturnType<typeof useBusinessVerification>;
