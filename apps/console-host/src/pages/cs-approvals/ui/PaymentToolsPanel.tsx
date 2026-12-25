// SCR-046 운영 콘솔 결제 도구 패널(FEAT-payment-ops-tools-2026-12-18, ADR-0477 결정 2·6, payment §4.1).
// 도구 1 결제사 단건 조회(가린 원문은 <pre> 글자 노드로만), 도구 2·3 환불 재전송·원장 정리 요청 양식.
// 생성 클라이언트 세 호출만 쓰고, 원문을 HTML로 주입하거나 브라우저 저장소·새 네트워크 호출을 만들지 않는다.
import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { approvalsChanged } from '@/shared/api/approvals-query';
import { paymentLookupOf, paymentToolDraftKey, paymentToolDraftOf, paymentToolProblemOf, type PaymentLookup } from '../model/payment-tools';
import { submissionKeyOf, type SubmissionKey } from '../model/settlement-adjustment';

const ops = () => import('@peaket/api-client/endpoints/ops');
const problemOf = (e: unknown): unknown => (typeof e === 'object' && e !== null && 'problem' in e ? (e as { problem?: unknown }).problem : e);
const statusOf = (e: unknown): number => (typeof e === 'object' && e !== null && 'status' in e && typeof (e as { status?: unknown }).status === 'number' ? (e as { status: number }).status : 0);
const won = (v: number): string => `${v.toLocaleString('ko-KR')}원`;
const LOWER_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UNCERTAIN_TEXT = '요청은 접수됐을 수 있습니다. 목록을 새로 고쳐 확인해 주세요.';

type Tool = 'refund' | 'correction';
type FieldError = { field: string; text: string } | null;

const acceptedOf = (raw: unknown, kind: string): { ok: true; approvalId: string } | { ok: false } => {
  if (typeof raw !== 'object' || raw === null) return { ok: false };
  const r = raw as Record<string, unknown>;
  if (typeof r.approvalId !== 'string' || !r.approvalId || r.kind !== kind || r.status !== 'PENDING_APPROVAL') return { ok: false };
  return { ok: true, approvalId: r.approvalId };
};

export function PaymentToolsPanel() {
  const navigate = useNavigate();
  const client = useQueryClient();
  const [lookupOrderId, setLookupOrderId] = useState('');
  const [lookupPaymentId, setLookupPaymentId] = useState('');
  const [lookup, setLookup] = useState<PaymentLookup | null>(null);
  const [lookupNotice, setLookupNotice] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
  const [lookupBusy, setLookupBusy] = useState(false);
  const lookupRequest = useRef(0);
  const submitGeneration = useRef(0);

  const [domain, setDomain] = useState('TICKET');
  const [targetId, setTargetId] = useState('');
  const [orderId, setOrderId] = useState('');
  const [cancellationId, setCancellationId] = useState('');
  const [attempt, setAttempt] = useState('0');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [fieldError, setFieldError] = useState<FieldError>(null);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [createdId, setCreatedId] = useState<string | null>(null);
  const [submission, setSubmission] = useState<SubmissionKey | null>(null);

  const clearLookupResult = (): void => {
    lookupRequest.current += 1;
    setLookupBusy(false);
    setLookup(null);
    setLookupNotice(null);
  };

  const lookupPayment = async (): Promise<void> => {
    if (lookupBusy) return;
    const order = lookupOrderId.trim();
    const payment = lookupPaymentId.trim();
    const hasOrder = order.length > 0;
    const hasPayment = payment.length > 0;
    if (hasOrder === hasPayment) {
      setLookupNotice({ tone: 'bad', text: '주문 ID 또는 결제 ID 가운데 하나만 넣어 주세요' });
      return;
    }
    if ((hasOrder && !LOWER_UUID.test(order)) || (hasPayment && !LOWER_UUID.test(payment))) {
      setLookupNotice({ tone: 'bad', text: 'ID는 소문자 UUID로 넣어 주세요' });
      return;
    }
    const request = ++lookupRequest.current;
    setLookupBusy(true);
    setLookup(null);
    setLookupNotice(null);
    try {
      const { getOpsPaymentToolPgLookup } = await ops();
      const out = await getOpsPaymentToolPgLookup(hasOrder ? { orderId: order } : { paymentId: payment });
      if (request !== lookupRequest.current) return;
      const parsed = paymentLookupOf(out.data);
      if (parsed === null) {
        setLookupNotice({ tone: 'bad', text: '조회 결과를 읽지 못했습니다. 다시 시도해 주세요' });
        return;
      }
      setLookup(parsed);
    } catch (e) {
      if (request !== lookupRequest.current) return;
      setLookupNotice({ tone: 'bad', text: paymentToolProblemOf(problemOf(e), statusOf(e)).text });
    } finally {
      if (request === lookupRequest.current) setLookupBusy(false);
    }
  };

  const changeDraft = (setter: (v: string) => void, value: string): void => {
    submitGeneration.current += 1;
    setter(value);
    setNotice(null);
    setFieldError(null);
    setUncertain(false);
    setCreatedId(null);
  };

  const submit = async (tool: Tool): Promise<void> => {
    if (busy || uncertain || createdId !== null) return;
    const parsed = paymentToolDraftOf({ domain, targetId, orderId, cancellationId, attempt, amount, reason });
    if (!parsed.ok) {
      setFieldError({ field: parsed.field, text: parsed.text });
      return;
    }
    const draftKey = paymentToolDraftKey(parsed);
    const key = submissionKeyOf(submission, draftKey, () => crypto.randomUUID());
    const generation = submitGeneration.current;
    setSubmission({ draftKey, key });
    setBusy(true);
    setFieldError(null);
    setNotice(null);
    try {
      const { createOpsPaymentRefundResend, createOpsPaymentLedgerCorrection } = await ops();
      const body = {
        domain: parsed.domain,
        targetId: parsed.targetId,
        orderId: parsed.orderId,
        cancellationId: parsed.cancellationId,
        attempt: parsed.attempt,
        amount: parsed.amount,
        reason: parsed.reason,
      };
      const options = { headers: { 'Idempotency-Key': key } };
      const out = tool === 'refund' ? await createOpsPaymentRefundResend(body, options) : await createOpsPaymentLedgerCorrection(body, options);
      // 보낸 초안의 세대가 지금 초안과 다르면 늦게 온 응답으로 새 초안 화면을 덮지 않는다
      if (generation !== submitGeneration.current) return;
      const kind = tool === 'refund' ? 'PAYMENT_REFUND_RESEND' : 'PAYMENT_LEDGER_CORRECTION';
      const accepted = acceptedOf(out.data, kind);
      if (!accepted.ok) {
        // 2xx인데 승인 업무 모양을 읽지 못했다. 다시 제출하지 말고 목록 새로 고침을 안내한다
        setUncertain(true);
        setNotice({ tone: 'bad', text: UNCERTAIN_TEXT });
        return;
      }
      setCreatedId(accepted.approvalId);
      // 같은 화면의 승인 목록과 셸의 승인 수에 새 업무가 보이게 한다
      void approvalsChanged(client);
      setNotice({ tone: 'ok', text: tool === 'refund' ? '환불 재전송 요청을 만들었습니다. commander가 승인하면 기존 재시도가 같은 취소 ID로 다시 보냅니다.' : '원장 정리 요청을 만들었습니다. commander가 승인하면 결제사 확인 뒤 원장을 한 번 보정합니다.' });
    } catch (e) {
      if (generation !== submitGeneration.current) return;
      const problem = paymentToolProblemOf(problemOf(e), statusOf(e));
      setNotice({ tone: 'bad', text: problem.text });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="cs-approvals-payment-tools" aria-labelledby="pt-h">
      <h2 id="pt-h">운영 결제 도구</h2>
      <div className="cs-payment-tool-lookup">
        <h3>결제사 원문 조회</h3>
        <label className="field">
          <span className="label">주문 ID</span>
          <input
            className="input"
            value={lookupOrderId}
            maxLength={64}
            onChange={(e) => {
              setLookupOrderId(e.target.value);
              clearLookupResult();
            }}
          />
        </label>
        <label className="field">
          <span className="label">결제 ID</span>
          <input
            className="input"
            value={lookupPaymentId}
            maxLength={64}
            onChange={(e) => {
              setLookupPaymentId(e.target.value);
              clearLookupResult();
            }}
          />
        </label>
        <button type="button" className="btn btn-outline" disabled={lookupBusy} onClick={() => void lookupPayment()}>
          결제사 원문 조회
        </button>
        {lookupNotice !== null ? <p role={lookupNotice.tone === 'ok' ? 'status' : 'alert'}>{lookupNotice.text}</p> : null}
        {lookup !== null ? (
          <div className="cs-payment-tool-result">
            <table className="table">
              <tbody>
                <tr>
                  <th scope="row">결제 ID</th>
                  <td>{lookup.payment.paymentId}</td>
                </tr>
                <tr>
                  <th scope="row">주문 ID</th>
                  <td>{lookup.payment.orderId}</td>
                </tr>
                <tr>
                  <th scope="row">결제사</th>
                  <td>{lookup.payment.pg}</td>
                </tr>
                <tr>
                  <th scope="row">결제 참조</th>
                  <td>{lookup.payment.paymentRef}</td>
                </tr>
                <tr>
                  <th scope="row">결제 금액</th>
                  <td>{won(lookup.payment.amount)}</td>
                </tr>
                <tr>
                  <th scope="row">취소 누적</th>
                  <td>{won(lookup.payment.cancelledAmount)}</td>
                </tr>
                <tr>
                  <th scope="row">결제 상태</th>
                  <td>{lookup.payment.status}</td>
                </tr>
              </tbody>
            </table>
            <p>
              결제사 조회 결과 <span className="badge">{lookup.lookup.outcome}</span>
            </p>
            <p>정규화 상태 {lookup.lookup.statusNormalized ?? '—'}</p>
            <p>
              결제사 총액 {lookup.lookup.totalAmount !== undefined ? won(lookup.lookup.totalAmount) : '—'} · 남은 금액{' '}
              {lookup.lookup.balanceAmount !== undefined ? won(lookup.lookup.balanceAmount) : '—'}
            </p>
            <p>
              취소 요약 성공 합 {won(lookup.lookup.cancelSummary.successfulAmounts.reduce((sum, v) => sum + v, 0))} · 모양 앎{' '}
              {lookup.lookup.cancelSummary.known ? '예' : '아니요'} · 대기 {lookup.lookup.cancelSummary.pending ? '있음' : '없음'}
            </p>
            {lookup.cancellations.length > 0 ? (
              <table className="table">
                <thead>
                  <tr>
                    <th scope="col">멱등 키</th>
                    <th scope="col">시도</th>
                    <th scope="col">금액</th>
                    <th scope="col">상태</th>
                    <th scope="col">기대 잔액</th>
                    <th scope="col">실패 까닭</th>
                  </tr>
                </thead>
                <tbody>
                  {lookup.cancellations.map((row) => (
                    <tr key={`${row.idemKey}-${row.attempt}`}>
                      <td>{row.idemKey}</td>
                      <td>{row.attempt}</td>
                      <td>{won(row.amount)}</td>
                      <td>{row.status}</td>
                      <td>{won(row.expectedBalance)}</td>
                      <td>{row.failReason ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : null}
            {lookup.lookup.rawTruncated ? <p role="status">원문이 커서 요약만 표시합니다</p> : null}
            {lookup.lookup.raw !== undefined ? (
              <div>
                <p>결제사 원문(가린 값)</p>
                <pre className="payment-tool-raw">{JSON.stringify(lookup.lookup.raw, null, 2)}</pre>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="cs-payment-tool-request">
        <h3>환불 재전송·원장 정리 요청</h3>
        <label className="field">
          <span className="label">대상 종류</span>
          <select className="input" value={domain} onChange={(e) => changeDraft(setDomain, e.target.value)}>
            <option value="TICKET">TICKET(티켓)</option>
            <option value="GOODS">GOODS(굿즈)</option>
          </select>
        </label>
        <label className="field">
          <span className="label">대상</span>
          <input className="input" value={targetId} maxLength={64} onChange={(e) => changeDraft(setTargetId, e.target.value)} />
        </label>
        <label className="field">
          <span className="label">주문 ID</span>
          <input className="input" value={orderId} maxLength={64} onChange={(e) => changeDraft(setOrderId, e.target.value)} />
        </label>
        <label className="field">
          <span className="label">취소 ID</span>
          <input className="input" value={cancellationId} maxLength={64} onChange={(e) => changeDraft(setCancellationId, e.target.value)} />
        </label>
        <label className="field">
          <span className="label">시도</span>
          <input className="input" inputMode="numeric" value={attempt} maxLength={2} onChange={(e) => changeDraft(setAttempt, e.target.value)} />
        </label>
        <label className="field">
          <span className="label">금액</span>
          <input className="input" inputMode="numeric" value={amount} onChange={(e) => changeDraft(setAmount, e.target.value)} />
        </label>
        <label className="field">
          <span className="label">사유</span>
          <textarea className="input" maxLength={2000} value={reason} onChange={(e) => changeDraft(setReason, e.target.value.slice(0, 2000))} />
        </label>
        <p className="t-xs muted">사유에는 결제사 원문·카드·계좌·연락처 같은 개인정보를 적지 않습니다</p>
        {fieldError !== null ? (
          <p role="alert" className="t-sm">
            {fieldError.text}
          </p>
        ) : null}
        <div className="row" style={{ gap: 8 }}>
          <button type="button" className="btn" disabled={busy || uncertain || createdId !== null} onClick={() => void submit('refund')}>
            환불 재전송 요청
          </button>
          <button type="button" className="btn btn-outline" disabled={busy || uncertain || createdId !== null} onClick={() => void submit('correction')}>
            원장 정리 요청
          </button>
        </div>
        {notice !== null ? <p role={notice.tone === 'ok' ? 'status' : 'alert'}>{notice.text}</p> : null}
        {createdId !== null ? (
          <button type="button" className="btn" onClick={() => navigate(`/cs/approvals/${createdId}`)}>
            상세 열기
          </button>
        ) : null}
      </div>
    </section>
  );
}
