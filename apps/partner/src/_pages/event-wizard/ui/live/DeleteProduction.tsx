'use client';
// 승인된 적이 없는 공연 지우기(openapi DELETE /v1/partner/productions/{productionId}, docs/planning/03 §2.14 T13, ADR-0696). 파트너 관리자만 한다.
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { ADMIN_ONLY_REASON } from '@/entities/partner-user';
import { adminButtonProps, useAdminGate } from '@/features/admin-only';
import { deletePartnerProduction } from '@/shared/api/partner-live';
import { productionDeleted } from '@/shared/api/queries/productions';
import { routes } from '@/shared/config/routes';
import { useSending } from '@/shared/lib/use-sending';
import { ConfirmDialog } from '@/shared/ui/ConfirmDialog';
import { productionDeleteProblemOf } from '../../model/delete-production';

const REASON_ID = 'e-delete-role';

export function DeleteProduction({ productionId, title }: { productionId: string; title: string }) {
  const [isConfirming, setIsConfirming] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const { isMember, noteRefusal } = useAdminGate();
  const { isSending, send } = useSending();
  const queryClient = useQueryClient();
  const router = useRouter();

  async function remove() {
    setProblem(null);
    try {
      await deletePartnerProduction(productionId);
      productionDeleted(queryClient, productionId);
      router.replace(routes.events());
    } catch (e: unknown) {
      if (!noteRefusal(e)) setProblem(productionDeleteProblemOf(e));
      setIsConfirming(false);
    }
  }

  return (
    <section className="card pad-lg col" style={{ gap: 12, marginTop: 20 }} aria-labelledby="h-delete">
      <h2 id="h-delete" className="t-md fw-b">
        공연 지우기
      </h2>
      <p className="t-sm muted">판매 승인을 받은 적이 없는 공연만 지울 수 있습니다. 회차, 좌석맵, 이미지, 판매 정책이 함께 지워지고 되돌릴 수 없습니다.</p>
      {problem ? (
        <span className="error-msg" role="alert">
          <i className="ic ic-alert-circle" aria-hidden="true" />
          {problem}
        </span>
      ) : null}
      <div className="row wrap" style={{ gap: 8 }}>
        <button className="btn btn-outline btn-sm" type="button" {...adminButtonProps(isMember, REASON_ID, { onClick: () => setIsConfirming(true), disabled: isSending })}>
          공연 지우기
        </button>
        {isMember ? (
          <span className="t-xs tx-warning" id={REASON_ID}>
            {ADMIN_ONLY_REASON}
          </span>
        ) : null}
      </div>
      {isConfirming ? (
        <ConfirmDialog title={`'${title}' 공연을 지웁니다`} confirmLabel="공연 지우기" isBusy={isSending} onConfirm={() => void send(remove)} onCancel={() => setIsConfirming(false)}>
          <p>회차, 좌석맵, 이미지, 판매 정책이 함께 지워집니다. 되돌릴 수 없습니다.</p>
        </ConfirmDialog>
      ) : null}
    </section>
  );
}
