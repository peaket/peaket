// SCR-046 운영 결제 도구 승인 카드(FEAT-payment-ops-tools-2026-12-18, ADR-0477 결정 6, payment §4.1).
// 종류·상태·대상·금액·사유·사전 확인 요약·결과·결과 코드·실행 시각만 글자 노드로 그린다.
// 결제사 원문·카드·계좌·연락처 칸은 읽지 않고 그리지 않으며, 철회 안내를 두지 않는다(vector withdraw 없음).
import { kstDateTime } from '@/shared/lib/kst';
import { shortRef, statusOf, type ApprovalView } from '../model/live';
import { domainLabel, pgLabel } from '../model/payment-labels';
import { ApprovalFacts } from './ApprovalFacts';

const NOTES: Record<string, string> = {
  PAYMENT_REFUND_RESEND: '승인하면 멈춘 환불을 같은 취소 건으로 결제사에 다시 보냅니다.',
  PAYMENT_LEDGER_CORRECTION: '승인하면 결제사에서 끝난 환불을 다시 확인한 뒤 우리 원장에 한 번 적습니다.',
};
const passed = (check: Record<string, unknown>): string => (check.eligible === true ? '통과' : '미통과');

export function PaymentOpsCard({ view }: { view: ApprovalView }) {
  const p = view.paymentOps;
  if (!p) {
    return (
      <>
        <ApprovalFacts view={view} />
        <p className="t-sm" role="status">
          결제 도구 정보를 읽지 못했습니다.
        </p>
      </>
    );
  }
  return (
    <ApprovalFacts view={view} note={NOTES[view.kind] ?? ''} target={`${domainLabel(p.domain)} 환불 ${shortRef(p.targetId)}`} amountLabel="환불 금액">
      <dt>주문</dt>
      <dd>{shortRef(p.orderId)}</dd>
      <dt>취소 건</dt>
      <dd>
        {shortRef(p.cancellationId)} · 시도 {p.attempt}번째
      </dd>
      <dt>결제사</dt>
      <dd>{pgLabel(p.pg)}</dd>
      <dt>사전 확인</dt>
      <dd>
        결제 {passed(p.precheck.payment)} · 주문 {passed(p.precheck.domain)}
      </dd>
      {p.result !== null ? (
        <>
          <dt>실행 결과</dt>
          <dd>{statusOf(String(p.result.outcome ?? ''))}</dd>
        </>
      ) : null}
      {p.resultCode !== null ? (
        <>
          <dt>결과 코드</dt>
          <dd className="mono t-xs">{p.resultCode}</dd>
        </>
      ) : null}
      {p.executedAt !== null ? (
        <>
          <dt>실행 시각</dt>
          <dd>{kstDateTime(p.executedAt)}</dd>
        </>
      ) : null}
    </ApprovalFacts>
  );
}
