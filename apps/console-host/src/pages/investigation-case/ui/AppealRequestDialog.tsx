// SCR-071 소명 요청 확인 대화상자(d5 §7.19). 보내면 표 양도가 바로 잠기고 팬에게 알린다.
import { Overlay } from '@/shared/ui/Overlay';
import { appealConfirmText, fromLocalInput, REASON_OPTIONS, toLocalInput, type CaseDetail } from '../model/investigation-case';
import type { AppealDraft } from '../model/use-appeal-request';

export interface AppealRequestDialogProps {
  detail: CaseDetail;
  draft: AppealDraft;
  error: string | null;
  busy: boolean;
  onDraft: (draft: AppealDraft) => void;
  onClose: () => void;
  onSend: () => void;
}

const toggled = (xs: readonly string[], x: string, isOn: boolean) => (isOn ? [...xs, x] : xs.filter((v) => v !== x));

export function AppealRequestDialog({ detail, draft, error, busy, onDraft, onClose, onSend }: AppealRequestDialogProps) {
  return (
    <Overlay onClose={() => (busy ? undefined : onClose())}>
      <section className="dialog col" role="dialog" aria-modal="true" aria-labelledby="ap-h" aria-describedby="ap-d" style={{ gap: 12, maxWidth: 520 }}>
        <h2 className="dialog-title" id="ap-h">소명 요청 보내기</h2>
        <p className="t-sm" id="ap-d">{appealConfirmText(detail, draft)}</p>
        <fieldset className="col" style={{ gap: 4, border: 0, padding: 0, margin: 0 }}>
          <legend className="label">보낼 계정</legend>
          {detail.members.filter((m) => !m.removed).map((m) => (
            <label key={m.accountId} className="check-row t-sm">
              <input className="cb" type="checkbox" checked={draft.accountIds.includes(m.accountId)} onChange={(e) => onDraft({ ...draft, accountIds: toggled(draft.accountIds, m.accountId, e.target.checked) })} />
              {m.label} · 표 {m.ticketCount}장
            </label>
          ))}
        </fieldset>
        <fieldset className="col" style={{ gap: 4, border: 0, padding: 0, margin: 0 }}>
          <legend className="label">팬에게 알릴 사유 범주</legend>
          {REASON_OPTIONS.map((o) => (
            <label key={o.value} className="check-row t-sm">
              <input className="cb" type="checkbox" checked={draft.reasonCategories.includes(o.value)} onChange={(e) => onDraft({ ...draft, reasonCategories: toggled(draft.reasonCategories, o.value, e.target.checked) })} />
              {o.label}
            </label>
          ))}
        </fieldset>
        <label className="field">
          <span className="label">소명 기한(지금부터 24시간 이상)</span>
          <input className="input" type="datetime-local" value={toLocalInput(draft.dueAt)} onChange={(e) => onDraft({ ...draft, dueAt: fromLocalInput(e.target.value) })} />
        </label>
        {draft.cancelUnavailable ? <p className="banner banner-warning" role="note">기한이 취소 마감 6시간 전보다 늦어, 이 사건은 표 취소를 고를 수 없고 이용 제한만 남을 수 있습니다.</p> : null}
        {error ? <p className="error-msg" role="alert">{error}</p> : null}
        <div className="dialog-actions">
          <button className="btn btn-outline" type="button" disabled={busy} onClick={onClose}>보내지 않고 닫기</button>
          <button className="btn btn-primary" type="button" disabled={busy} onClick={onSend}>{busy ? '보내는 중…' : '소명을 요청하고 양도를 잠급니다'}</button>
        </div>
      </section>
    </Overlay>
  );
}
