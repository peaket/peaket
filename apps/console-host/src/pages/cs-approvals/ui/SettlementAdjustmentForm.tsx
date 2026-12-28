// SCR-046 정산서 수기 조정 요청 양식(F-06-3 S3, settlement §4.3·§9, d5 §7.7).
// 이의 없는 조정 세 코드만 다룬다. 정산서를 읽고 보내는 일은 useAdjustmentRequest가 하고 여기는 그리기만 한다. 응답 글은 글자 노드로만 그린다.
import type { FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { BigScreenNote } from '@/features/screen-access';
import { useLayout } from '@/shared/lib/layout';
import { useAdjustmentRequest } from '../model/use-adjustment-request';
import { AdjustmentBrief } from './AdjustmentBrief';
import { DeskNoticeBanner } from './DeskNoticeBanner';

const STATEMENT_ID_MAX = 64;
const EVIDENCE_NOTE_MAX = 2_000;
const BLOCKED_WHY_ID = 'sa-why';

/** 요청 만들기는 휴대폰 범위 밖이라 그 자리에 안내 카드를 둔다(d5 §3.9) */
export function SettlementAdjustmentForm() {
  return useLayout() === 'phone' ? <BigScreenNote what="정산서 수기 조정 요청은 태블릿이나 데스크톱에서 합니다" /> : <AdjustmentForm />;
}

function AdjustmentForm() {
  const navigate = useNavigate();
  const { input, changeStatementId, changeDraft, statementRef, amountRef, evidenceRef, fieldError, read, brief, blockedWhy, canSubmit, loadBrief, submit, notice, createdId } = useAdjustmentRequest();
  const errorTextOf = (field: keyof typeof input): string | null => (fieldError?.field === field ? fieldError.text : null);
  const search = (e: FormEvent) => {
    e.preventDefault();
    void loadBrief();
  };

  return (
    <section className="widget cs-approvals-form" aria-labelledby="sa-h">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="sa-h">
          정산서 수기 조정 (이의 없음)
        </h2>
      </div>
      <div className="widget-body" style={{ gap: 16 }}>
        <p className="t-sm muted">파트너 이의가 없는 정산서를 고칠 때 씁니다. 이의를 받아들인 조정은 CS 처리함의 &apos;정산 이의&apos; 건 상세에서 요청합니다.</p>
        <form className="col" style={{ gap: 10 }} onSubmit={search}>
          <label className="field">
            <span className="label">정산서 ID</span>
            <input ref={statementRef} className="input" value={input.statementId} maxLength={STATEMENT_ID_MAX} autoComplete="off" onChange={(e) => changeStatementId(e.target.value)} />
            <span className="hint">정산서 ID는 조정을 맡긴 operator·commander에게서 받습니다</span>
          </label>
          <FieldError text={errorTextOf('statementId')} />
          <button type="submit" className="btn btn-outline" disabled={read.state === 'loading'} style={{ alignSelf: 'flex-start' }}>
            불러오기
          </button>
        </form>
        {read.state === 'loading' ? (
          <p className="t-sm muted" role="status">
            정산서를 불러오는 중…
          </p>
        ) : null}
        {read.state === 'error' ? (
          <div className="banner banner-danger" role="alert">
            <span className="banner-body">{read.text}</span>
            <button type="button" className="btn btn-outline btn-sm" onClick={() => void loadBrief(true)}>
              정산서 다시 불러오기
            </button>
          </div>
        ) : null}
        {read.state === 'idle' ? <p className="t-sm muted">정산서 ID를 넣고 [불러오기]를 누르면 그 정산서의 금액 항목과 상태를 봅니다.</p> : null}
        {brief !== null ? <AdjustmentBrief brief={brief} blockedWhy={blockedWhy} whyId={BLOCKED_WHY_ID} /> : null}
        <label className="field">
          <span className="label">사유</span>
          <select className="input" value={input.reasonCode} onChange={(e) => changeDraft('reasonCode', e.target.value)}>
            <option value="LEDGER_ERROR">원장 오류 정정</option>
            <option value="CONTRACT_CORRECTION">계약 수수료율 정정</option>
            <option value="AGREED_DEDUCTION">합의한 차감</option>
          </select>
        </label>
        <FieldError text={errorTextOf('reasonCode')} />
        <label className="field">
          <span className="label">금액(±)</span>
          <input ref={amountRef} className="input" inputMode="numeric" value={input.amount} onChange={(e) => changeDraft('amount', e.target.value)} />
          <span className="hint">+는 지급 늘림, −는 줄임</span>
        </label>
        <FieldError text={errorTextOf('amount')} />
        <label className="field">
          <span className="label">근거 메모</span>
          <textarea ref={evidenceRef} className="textarea" maxLength={EVIDENCE_NOTE_MAX} value={input.evidenceNote} onChange={(e) => changeDraft('evidenceNote', e.target.value.slice(0, EVIDENCE_NOTE_MAX))} />
          <span className="hint">확인한 증빙과 근거를 적어 주세요. 팬 개인정보는 적지 않습니다</span>
        </label>
        <FieldError text={errorTextOf('evidenceNote')} />
        <button type="button" className="btn btn-primary" disabled={!canSubmit} aria-describedby={blockedWhy !== null ? BLOCKED_WHY_ID : 'sa-submit-hint'} style={{ alignSelf: 'flex-start' }} onClick={() => void submit()}>
          조정 요청
        </button>
        {brief === null && createdId === null ? (
          <p className="t-xs muted" id="sa-submit-hint">
            정산서를 불러온 뒤에 요청할 수 있습니다.
          </p>
        ) : null}
        <DeskNoticeBanner notice={notice} />
        {createdId !== null ? (
          <button type="button" className="btn btn-outline" style={{ alignSelf: 'flex-start' }} onClick={() => navigate(`/cs/approvals/${createdId}`)}>
            상세 열기
          </button>
        ) : null}
      </div>
    </section>
  );
}

function FieldError({ text }: { text: string | null }) {
  if (text === null) return null;
  return (
    <p role="alert" className="t-sm tx-danger">
      {text}
    </p>
  );
}
