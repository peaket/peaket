// SCR-071 소명·조치: 사유, 소명 요청 단추, 정상 종료, 조치 요청(표 취소·이용 제한).
import { actionTargets, appealResultText, type CaseDetail } from '../model/investigation-case';
import type { CaseAction, FraudAction } from '../model/use-case-action';

export interface CaseActionSectionProps {
  detail: CaseDetail;
  busy: boolean;
  action: CaseAction;
  /** 확인 대화상자를 연다. 보내기는 대화상자의 단추만 한다(d5 §7.19) */
  onAskAppeal: () => void;
}

export function CaseActionSection({ detail, busy, action, onAskAppeal }: CaseActionSectionProps) {
  const canAskAppeal = detail.status === 'INVESTIGATING' || detail.status === 'APPEAL_PENDING';
  const allowed = actionTargets(detail, action.fraudAction);
  const chosen = action.picked ?? allowed;
  return (
    <section className="widget">
      <h2 className="t-sm fw-b">소명·조치</h2>
      <div className="col" style={{ gap: 8 }}>
        <textarea className="textarea" value={action.reason} onChange={(e) => action.setReason(e.target.value)} aria-label="메모·사유" />
        <div className="row wrap" style={{ gap: 8 }}>
          <button className="btn btn-secondary" type="button" disabled={busy || !canAskAppeal} onClick={onAskAppeal}>소명 요청</button>
          <button className="btn btn-outline" type="button" disabled={busy} onClick={() => void action.closeCase()}>정상 종료</button>
        </div>
        <div className="card-flat pad col" style={{ gap: 8 }}>
          <label className="field">
            <span className="label">조치 종류</span>
            <select className="input" value={action.fraudAction} onChange={(e) => action.chooseAction(e.target.value as FraudAction)}>
              <option value="CANCEL_TICKETS">표 취소와 환급</option>
              <option value="RESTRICT">이용 제한 걸기</option>
              <option value="LIFT_RESTRICTION">이용 제한 풀기</option>
            </select>
          </label>
          {action.fraudAction === 'RESTRICT' ? (
            <label className="field">
              <span className="label">이용 제한 끝(비우면 1년 뒤)</span>
              <input className="input" type="datetime-local" value={action.restrictionEnd} onChange={(e) => action.setRestrictionEnd(e.target.value)} />
            </label>
          ) : null}
          <fieldset className="col" style={{ gap: 4, border: 0, padding: 0, margin: 0 }}>
            <legend className="label">대상 계정</legend>
            {detail.members.filter((m) => !m.removed).map((m) => {
              const isAllowed = allowed.includes(m.accountId);
              return (
                <label key={m.accountId} className="check-row t-sm">
                  <input className="cb" type="checkbox" disabled={!isAllowed || busy} checked={isAllowed && chosen.includes(m.accountId)} onChange={(e) => action.setPicked(e.target.checked ? [...chosen, m.accountId] : chosen.filter((x) => x !== m.accountId))} />
                  {m.label} · 표 {m.ticketCount}장 · 소명 {appealResultText(m.appealResult)}
                </label>
              );
            })}
          </fieldset>
          <button className="btn btn-primary" type="button" disabled={busy} onClick={() => void action.request()}>조치 요청</button>
          <p className="t-xs muted">조치는 다른 승인자가 확인해야 실행됩니다. 표 취소와 이용 제한은 소명이 불인정됐거나, 소명 요청이 전달되고 기한이 지난 계정만 고를 수 있습니다.</p>
        </div>
        <p className="t-xs muted">사유 {action.reason.length}자</p>
      </div>
    </section>
  );
}
