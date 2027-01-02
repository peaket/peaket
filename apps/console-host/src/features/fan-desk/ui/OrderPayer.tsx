// 주문의 결제자: 가린 이름·전화를 사유를 남기고 열고, 이 주문으로 승인 업무를 만든다(SCR-045 건 상세, d5 §7.6).
// 처음 누를 때 주문으로 계정을 찾는다. 찾기도 접속기록에 남으므로 건을 여는 것만으로는 찾지 않는다.
import { useState } from 'react';
import { requestKindsFor } from '../model/approval-request';
import { searchFan } from '../model/fans-api';
import { useFanReveal } from '../model/use-fan-reveal';
import { kstDateTime } from '../model/fans';
import { ApprovalRequestDialog } from './ApprovalRequestDialog';
import { RevealDialog } from './RevealDialog';

export function OrderPayer({ orderId, role }: { orderId: string; role: string }) {
  const [accountId, setAccountId] = useState<string | null>(null);
  const [isFinding, setFinding] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [isRequesting, setRequesting] = useState(false);
  const reveal = useFanReveal(accountId === null ? undefined : { accountId });
  const opened = reveal.orderRevealed[orderId];
  // 양도 회수는 표가 대상이라 팬 조회에서 만든다
  const canRequest = requestKindsFor(role).some((kind) => kind !== 'TRANSFER_RECLAIM');

  const withAccount = async (next: () => void) => {
    if (accountId !== null) return next();
    setFinding(true);
    setProblem(null);
    const found = await searchFan(orderId).finally(() => setFinding(false));
    if (found.kind === 'done') {
      setAccountId(found.accountId);
      next();
    } else if (found.kind === 'problem') setProblem(found.message);
    else if (found.kind !== 'config') setProblem('이 주문의 결제자를 찾지 못했습니다');
  };

  return (
    <section className="col" style={{ gap: 8 }} aria-labelledby="h-order-payer">
      <h3 className="t-sm fw-b" id="h-order-payer">
        결제자
      </h3>
      {opened ? (
        <p className="t-sm">
          {opened.name ?? '이름 없음'} · {opened.phone ?? '전화번호 없음'} <span className="muted">({kstDateTime(opened.unmaskedAt)}에 사유를 남기고 열었습니다)</span>
        </p>
      ) : (
        <p className="t-sm muted">이름과 전화번호는 가려져 있습니다. 열면 사유가 접속기록에 남습니다.</p>
      )}
      <div className="row wrap" style={{ gap: 8 }}>
        {opened ? null : (
          <button className="btn btn-outline btn-sm" type="button" disabled={isFinding} onClick={() => void withAccount(() => reveal.openOrderReveal(orderId))}>
            이름·전화 열람
          </button>
        )}
        {canRequest ? (
          <button className="btn btn-outline btn-sm" type="button" disabled={isFinding} onClick={() => void withAccount(() => setRequesting(true))}>
            승인 업무 만들기
          </button>
        ) : null}
      </div>
      {problem ? (
        <p className="error-msg" role="alert">
          {problem}
        </p>
      ) : null}
      {reveal.dialog ? <RevealDialog dialog={reveal.dialog} setDialog={reveal.setDialog} onSubmit={() => void reveal.submitReveal()} /> : null}
      {isRequesting && accountId !== null ? (
        <ApprovalRequestDialog accountId={accountId} role={role} target={{ type: 'order', id: orderId, label: `이 건의 주문 …${orderId.slice(-6)}` }} candidates={[]} isLoadingCandidates={false} onClose={() => setRequesting(false)} />
      ) : null}
    </section>
  );
}
