// SCR-046 운영 결제 도구 승인 카드(FEAT-payment-ops-tools-2026-12-18, ADR-0477 결정 6, payment §4.1).
// 종류·상태·대상·금액·사유·사전 확인 요약·결과·결과 코드·실행 시각만 글자 노드로 그린다.
// 결제사 원문·카드·계좌·연락처 칸은 읽지 않고 그리지 않으며, 철회 안내를 두지 않는다(vector withdraw 없음).
import { kindLabel, statusOf, type ApprovalView } from '../model/live';

export function PaymentOpsCard({ view }: { view: ApprovalView }) {
  const p = view.paymentOps;
  return (
    <section data-kind={view.kind} className="cs-approval-payment-ops">
      <h3>{kindLabel(view.kind)}</h3>
      <p>상태 {statusOf(view.status)}</p>
      <p>요청자 {view.requestedBy.displayName ?? view.requestedBy.adminAccountId}</p>
      {p ? (
        <>
          <p>동작 {p.action}</p>
          <p>대상 {p.targetId}</p>
          <p>주문 {p.orderId}</p>
          <p>취소 ID {p.cancellationId}</p>
          <p>시도 {p.attempt}</p>
          <p>금액 {p.amount.toLocaleString('ko-KR')}원</p>
          <p>결제사 {p.pg}</p>
          <p>사유 {view.reasonText}</p>
          <p>사전 확인 요약</p>
          <p>
            결제 사전 확인 {p.precheck.payment.eligible === true ? '통과' : '미통과'} · 도메인 사전 확인 {p.precheck.domain.eligible === true ? '통과' : '미통과'}
          </p>
          {p.result !== null ? (
            <p>
              결과 {String(p.result.outcome ?? '—')}
              {typeof p.result.kind === 'string' ? ` (${p.result.kind})` : ''}
            </p>
          ) : (
            <p>결과 없음</p>
          )}
          {p.resultCode !== null ? <p>결과 코드 {p.resultCode}</p> : null}
          {view.closeReason ? <p>닫힘 사유 {view.closeReason}</p> : null}
          <p>실행 시각 {p.executedAt ?? '—'}</p>
        </>
      ) : (
        <p role="status">결제 도구 정보를 읽지 못했습니다.</p>
      )}
    </section>
  );
}
