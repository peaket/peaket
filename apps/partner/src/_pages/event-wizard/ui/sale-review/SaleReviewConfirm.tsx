'use client';
// SCR-021 5단계의 확인 창 둘: 판매 승인 요청, 변경 취소.
import { Modal } from '@/shared/ui/Modal';
import type { SaleReviewRequest } from '../../model/use-sale-review-request';

/** 보내는 동안에는 닫히지 않는다. 이미 나간 요청이라 닫아도 물릴 수 없다 */
export function SaleReviewConfirm({ request }: { request: SaleReviewRequest }) {
  const { confirm, busy, closeConfirm } = request;
  if (confirm === null) return null;
  if (confirm === 'request') {
    return (
      <Modal key="request" id="sr-request" defaultOpen role="alertdialog" labelledBy="sr-request-t" describedBy="sr-request-d" persistent={busy} onClose={closeConfirm}>
        <h2 className="dialog-title" id="sr-request-t">
          판매 승인을 요청합니다
        </h2>
        <p className="t-sm" id="sr-request-d">
          판매자 정보·정산 계좌 모양·휠체어석 확인을 보냅니다. 운영자가 확인하면 공개와 판매가 열립니다.
        </p>
        <p className="t-xs muted">계좌번호는 저장하지 않고 응답에도 남지 않습니다. 예금주 확인과 KYC는 지급대행 연동(LCH-110) 뒤에 합니다.</p>
        <div className="dialog-actions">
          <button className="btn btn-ghost" type="button" data-modal-close disabled={busy}>
            돌아가서 고치기
          </button>
          <button className="btn btn-primary" type="button" disabled={busy} onClick={() => void request.sendRequest()}>
            {busy ? '보내는 중…' : '판매 승인 요청 보내기'}
          </button>
        </div>
      </Modal>
    );
  }
  return (
    <Modal key="cancel" id="sr-cancel" defaultOpen role="alertdialog" labelledBy="sr-cancel-t" describedBy="sr-cancel-d" persistent={busy} onClose={closeConfirm}>
      <h2 className="dialog-title" id="sr-cancel-t">
        변경 요청을 취소합니다
      </h2>
      <p className="t-sm" id="sr-cancel-d">
        마지막 승인 내용으로 돌아갑니다. 공개 중인 내용과 판매는 그대로입니다.
      </p>
      <div className="dialog-actions">
        <button className="btn btn-ghost" type="button" data-modal-close disabled={busy}>
          닫기
        </button>
        <button className="btn btn-danger" type="button" disabled={busy} onClick={() => void request.cancelChange()}>
          {busy ? '취소하는 중…' : '변경 취소'}
        </button>
      </div>
    </Modal>
  );
}
