// SCR-046 정산서 수기 조정 요청 양식(F-06-3 S3, settlement §4.3·§9, d5 §7.7).
// 이의 없는 조정 세 코드만 다루고, 정산서 ID로 브리프(상태·금액 항목)를 먼저 읽은 뒤 조정 요청을 만든다.
// 생성 클라이언트 두 호출만 쓰고, 같은 초안 재시도에는 같은 Idempotency-Key를 쓴다. 응답 글은 글자 노드로만 그린다.
import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { BigScreenNote } from '@/features/screen-access';
import { useLayout } from '@/shared/lib/layout';
import { approvalsChanged } from '@/shared/api/approvals-query';
import { settlementBriefOf, statementStatusLabel, type SettlementBrief } from '../model/live';
import {
  adjustmentDraftKey,
  adjustmentDraftOf,
  adjustmentOutcomeOf,
  adjustmentProblemOf,
  briefAllowsAdjustment,
  briefProblemOf,
  statementIdOf,
  submissionKeyOf,
  type AdjustmentDraft,
  type SubmissionKey,
} from '../model/settlement-adjustment';

const ops = () => import('@peaket/api-client/endpoints/ops');
const problemOf = (e: unknown): unknown => (typeof e === 'object' && e !== null && 'problem' in e ? (e as { problem?: unknown }).problem : e);
const statusOf = (e: unknown): number => (typeof e === 'object' && e !== null && 'status' in e && typeof (e as { status?: unknown }).status === 'number' ? (e as { status: number }).status : 0);
const won = (v: number): string => `${v.toLocaleString('ko-KR')}원`;

type BriefState = 'idle' | 'loading' | 'ready' | 'error';
type Field = 'statementId' | 'amount' | 'reasonCode' | 'evidenceNote';
type FieldError = { field: Field; text: string } | null;

/** 요청 만들기는 휴대폰 범위 밖이라 그 자리에 안내 카드를 둔다(d5 §3.9) */
export function SettlementAdjustmentForm() {
  return useLayout() === 'phone' ? <BigScreenNote what="정산서 수기 조정 요청은 태블릿이나 데스크톱에서 합니다" /> : <AdjustmentForm />;
}

function AdjustmentForm() {
  const navigate = useNavigate();
  const client = useQueryClient();
  const [statementId, setStatementId] = useState('');
  const [brief, setBrief] = useState<SettlementBrief | null>(null);
  const [briefState, setBriefState] = useState<BriefState>('idle');
  const [briefText, setBriefText] = useState<string | null>(null);
  const [reasonCode, setReasonCode] = useState('LEDGER_ERROR');
  const [amount, setAmount] = useState('');
  const [evidenceNote, setEvidenceNote] = useState('');
  const [fieldError, setFieldError] = useState<FieldError>(null);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [createdId, setCreatedId] = useState<string | null>(null);
  const [submission, setSubmission] = useState<SubmissionKey | null>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const evidenceRef = useRef<HTMLTextAreaElement>(null);
  const statementRef = useRef<HTMLInputElement>(null);
  /** 늦게 도착한 브리프 응답이 새 정산서 ID 화면을 덮지 않게 한다 */
  const briefRequest = useRef(0);

  const focusField = (field: Field): void => {
    if (field === 'amount') amountRef.current?.focus();
    else if (field === 'evidenceNote') evidenceRef.current?.focus();
    else if (field === 'statementId') statementRef.current?.focus();
  };

  /** 정산서 ID를 바꾸면 앞서 읽은 브리프·초안 키를 지운다(다른 정산서의 금액으로 요청하지 않게) */
  const changeStatementId = (value: string): void => {
    briefRequest.current += 1;
    setStatementId(value);
    setBrief(null);
    setBriefState('idle');
    setBriefText(null);
    setSubmission(null);
    setCreatedId(null);
    setUncertain(false);
    setNotice(null);
    setFieldError(null);
  };

  const loadBrief = async (bypassCache = false): Promise<void> => {
    const id = statementIdOf(statementId);
    if (!id.ok) {
      briefRequest.current += 1;
      setBrief(null);
      setBriefState('error');
      setBriefText(id.text);
      setFieldError({ field: 'statementId', text: id.text });
      focusField('statementId');
      return;
    }
    // 같은 정산서를 다시 누르면 앞서 읽은 값을 그대로 보여 준다(실패한 읽기는 다시 시도한다)
    if (!bypassCache && brief !== null && brief.statementId === id.value && briefState === 'ready') return;
    const request = ++briefRequest.current;
    // 읽는 동안에도 이전 브리프를 그리지 않는다(승인·요청 버튼도 잠근다)
    setBrief(null);
    setBriefState('loading');
    setBriefText(null);
    setFieldError(null);
    try {
      const { getOpsSettlementApprovalBrief } = await ops();
      const out = await getOpsSettlementApprovalBrief(id.value);
      if (request !== briefRequest.current) return;
      const parsed = settlementBriefOf(out.data);
      if (parsed === null || parsed.statementId !== id.value) {
        setBrief(null);
        setBriefState('error');
        setBriefText('정산서 금액 항목을 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요');
        return;
      }
      setBrief(parsed);
      setBriefState('ready');
      setBriefText(null);
      setNotice(null);
      setCreatedId(null);
    } catch (e) {
      if (request !== briefRequest.current) return;
      const problem = briefProblemOf(problemOf(e), statusOf(e));
      setBrief(null);
      setBriefState('error');
      setBriefText(problem.text);
    }
  };

  const submit = async (): Promise<void> => {
    if (busy || uncertain || createdId !== null) return;
    const parsed = adjustmentDraftOf({ statementId, amount, reasonCode, evidenceNote });
    if (!parsed.ok) {
      setFieldError({ field: parsed.field, text: parsed.text });
      focusField(parsed.field);
      return;
    }
    if (brief === null || briefState !== 'ready' || brief.statementId !== parsed.statementId) {
      setNotice({ tone: 'bad', text: '지금 입력한 정산서의 금액 항목을 불러오지 못해 조정 요청을 보낼 수 없습니다.' });
      return;
    }
    const gate = briefAllowsAdjustment(brief);
    if (!gate.allowed) {
      setNotice({ tone: 'bad', text: gate.text ?? '지금 상태에서는 조정할 수 없습니다' });
      return;
    }
    setBusy(true);
    setFieldError(null);
    setNotice(null);
    const draftKey = adjustmentDraftKey(parsed as AdjustmentDraft);
    const key = submissionKeyOf(submission, draftKey, () => crypto.randomUUID());
    setSubmission({ draftKey, key });
    try {
      const { createOpsSettlementAdjustment } = await ops();
      const out = await createOpsSettlementAdjustment(
        parsed.statementId,
        { amount: parsed.amount, reasonCode: parsed.reasonCode, evidenceNote: parsed.evidenceNote },
        { headers: { 'Idempotency-Key': key } },
      );
      const outcome = adjustmentOutcomeOf(out.data);
      if (!outcome.ok) {
        // 2xx인데 모양을 읽지 못했다. 다시 제출하지 말고 목록 새로 고침을 안내한다(같은 키를 다시 쓰지 않는다)
        setUncertain(true);
        setNotice({ tone: 'bad', text: '요청은 접수됐을 수 있습니다. 목록을 새로 고쳐 확인해 주세요.' });
        return;
      }
      // 안내를 바로 unmount시키지 않는다. 확인한 뒤 [상세 열기]로 이동한다(IR-05)
      setCreatedId(outcome.approvalId);
      // 같은 화면의 승인 목록과 셸의 승인 수에 새 업무가 보이게 한다
      void approvalsChanged(client);
      setNotice({ tone: 'ok', text: '조정 요청을 만들었습니다. commander가 승인하면 적용됩니다.' });
    } catch (e) {
      const problem = adjustmentProblemOf(problemOf(e), statusOf(e));
      setNotice({ tone: 'bad', text: problem.text });
      if (problem.reloadBrief) await loadBrief(true);
    } finally {
      setBusy(false);
    }
  };

  const inputId = statementIdOf(statementId);
  const briefMatchesInput = briefState === 'ready' && brief !== null && inputId.ok && brief.statementId === inputId.value;
  const gate = briefMatchesInput && brief !== null ? briefAllowsAdjustment(brief) : null;
  const submitDisabled = busy || uncertain || createdId !== null || !briefMatchesInput || gate === null || !gate.allowed;

  return (
    <section className="cs-approvals-adjustment" aria-labelledby="sa-h">
      <h2 id="sa-h">정산서 수기 조정 (이의 없음)</h2>
      <p className="t-sm muted">파트너 이의가 없는 정산서를 고칠 때 씁니다. 이의를 받아들인 조정은 CS 처리함의 &apos;정산 이의&apos; 건 상세에서 요청합니다.</p>
      <label className="field">
        <span className="label">정산서 ID</span>
        <input ref={statementRef} className="input" value={statementId} maxLength={64} onChange={(e) => changeStatementId(e.target.value)} />
      </label>
      <p className="t-xs muted">정산서 ID는 조정을 맡긴 operator·commander에게서 받습니다</p>
      <button type="button" className="btn btn-outline" disabled={briefState === 'loading'} onClick={() => void loadBrief()}>
        불러오기
      </button>
      {briefState === 'loading' ? <p role="status">정산서를 불러오는 중…</p> : null}
      {briefState === 'error' && briefText !== null ? (
        <p role="alert">
          {briefText}{' '}
          <button type="button" className="btn btn-outline" onClick={() => void loadBrief(true)}>
            [다시 불러오기]
          </button>
        </p>
      ) : null}
      {fieldError?.field === 'statementId' ? (
        <p role="alert" className="t-sm">
          {fieldError.text}
        </p>
      ) : null}
      {brief === null && briefState === 'idle' ? <p className="t-sm muted">정산서 ID를 넣고 [불러오기]를 누르면 그 정산서의 금액 항목과 상태를 봅니다.</p> : null}
      {briefMatchesInput && brief !== null ? (
        <>
          <p>
            정산서 상태 <span className="badge">{statementStatusLabel(brief.status)}</span>
          </p>
          <table className="table">
            <tbody>
              <tr>
                <th scope="row">판매 대금</th>
                <td>{won(brief.grossAmount)}</td>
              </tr>
              <tr>
                <th scope="row">환급</th>
                <td>{won(brief.refundAmount)}</td>
              </tr>
              <tr>
                <th scope="row">중개수수료</th>
                <td>{won(brief.commissionAmount)}</td>
              </tr>
              <tr>
                <th scope="row">수수료 부가세</th>
                <td>{won(brief.commissionVat)}</td>
              </tr>
              <tr>
                <th scope="row">상계</th>
                <td>{won(brief.offsetAmount)}</td>
              </tr>
              <tr>
                <th scope="row">지급액</th>
                <td>{won(brief.payoutAmount)}</td>
              </tr>
            </tbody>
          </table>
          {gate !== null && !gate.allowed ? (
            <p id="sa-why" className="t-sm">
              {gate.text}
            </p>
          ) : null}
        </>
      ) : null}
      <label className="field">
        <span className="label">사유</span>
        <select className="input" value={reasonCode} onChange={(e) => setReasonCode(e.target.value)}>
          <option value="LEDGER_ERROR">원장 오류 정정</option>
          <option value="CONTRACT_CORRECTION">계약 수수료율 정정</option>
          <option value="AGREED_DEDUCTION">합의한 차감</option>
        </select>
      </label>
      {fieldError?.field === 'reasonCode' ? (
        <p role="alert" className="t-sm">
          {fieldError.text}
        </p>
      ) : null}
      <label className="field">
        <span className="label">금액(±)</span>
        <input ref={amountRef} className="input" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} />
      </label>
      <p className="t-xs muted">+는 지급 늘림, −는 줄임</p>
      {fieldError?.field === 'amount' ? (
        <p role="alert" className="t-sm">
          {fieldError.text}
        </p>
      ) : null}
      <label className="field">
        <span className="label">근거 메모</span>
        <textarea ref={evidenceRef} className="input" maxLength={2_000} value={evidenceNote} onChange={(e) => setEvidenceNote(e.target.value.slice(0, 2_000))} />
      </label>
      <p className="t-xs muted">확인한 증빙과 근거를 적어 주세요. 팬 개인정보는 적지 않습니다</p>
      {fieldError?.field === 'evidenceNote' ? (
        <p role="alert" className="t-sm">
          {fieldError.text}
        </p>
      ) : null}
      <button type="button" className="btn" disabled={submitDisabled} aria-describedby={gate !== null && !gate.allowed ? 'sa-why' : undefined} onClick={() => void submit()}>
        조정 요청
      </button>
      {notice !== null ? <p role={notice.tone === 'ok' ? 'status' : 'alert'}>{notice.text}</p> : null}
      {createdId !== null ? (
        <button type="button" className="btn" onClick={() => navigate(`/cs/approvals/${createdId}`)}>
          상세 열기
        </button>
      ) : null}
    </section>
  );
}
