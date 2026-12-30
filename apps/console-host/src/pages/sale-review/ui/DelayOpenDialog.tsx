// SCR-048 오픈 미루기(ADR-0706). 총괄 책임자가 새 시각·사유·파트너 확인을 적고 다시 인증한 뒤 보낸다.
import { useState, type FormEvent } from 'react';
import { ReauthDialog } from '@/features/admin-reauth/ReauthDialog';
import { kstDateTime } from '@/shared/lib/kst';
import { toKstInput } from '@/shared/lib/kst-input';
import { Overlay } from '@/shared/ui/Overlay';
import { openDelayBody, openDelayIssues, openDelayProblem, type OpenDelayDraft } from '../model/open-delay';
import type { SaleReviewEvent } from '../model/sale-review';
import { ops, type ReviewDesk } from '../model/use-review-desk';

export interface DelayOpenDialogProps {
  event: SaleReviewEvent;
  desk: ReviewDesk;
  onClose(): void;
}

export function DelayOpenDialog({ event, desk, onClose }: DelayOpenDialogProps) {
  const { setNotice, busy, setBusy, write, load, unheardTextOf } = desk;
  const [draft, setDraft] = useState<OpenDelayDraft>({ openAt: toKstInput(event.openAt), reason: '', partnerConfirmation: '' });
  const [problem, setProblem] = useState<string | null>(null);
  const [isReauthOpen, setReauthOpen] = useState(false);
  const issues = openDelayIssues(draft, event.openAt, Date.now());
  const setField = (name: keyof OpenDelayDraft, value: string) => {
    setDraft((d) => ({ ...d, [name]: value }));
    setProblem(null);
  };

  const send = async (reauthToken: string) => {
    setReauthOpen(false);
    if (busy || !write) return;
    setBusy(true);
    setNotice(null);
    setProblem(null);
    try {
      const { createOpsEventOpenDelay } = await ops();
      const { data } = await createOpsEventOpenDelay(event.eventId, openDelayBody(draft), { headers: { 'X-Reauth-Token': reauthToken } });
      onClose();
      setNotice({ tone: 'ok', text: `오픈을 ${kstDateTime(data.openAt)}로 미뤘습니다. 오픈 알림을 신청한 사람과 파트너에게 알립니다.` });
      await load();
    } catch (e) {
      const failure = openDelayProblem(e);
      setProblem((await unheardTextOf(e)) ?? failure.message);
      if (failure.reload) await load();
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Overlay onClose={busy ? () => undefined : onClose}>
        <form
          className="dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="sr-delay-t"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            if (issues.length === 0) setReauthOpen(true);
          }}
        >
          <h2 className="dialog-title" id="sr-delay-t">
            오픈 미루기
          </h2>
          <p className="t-sm">
            지금 오픈은 {kstDateTime(event.openAt)}입니다. 뒤로만 옮길 수 있고, 오픈 1분 전부터는 바꿀 수 없습니다. 대기실에 이미 들어온 사람의 추첨 자격은 그대로입니다.
          </p>
          <div className="field">
            <label className="label" htmlFor="sr-delay-at">
              새 오픈 시각 <span className="opt">(한국 시각)</span>
            </label>
            <input className="input" type="datetime-local" id="sr-delay-at" step={300} value={draft.openAt} disabled={busy} onChange={(e) => setField('openAt', e.target.value)} />
          </div>
          <div className="field">
            <label className="label" htmlFor="sr-delay-reason">
              사유 <span className="opt">(필수, 파트너에게도 보입니다)</span>
            </label>
            <textarea className="textarea" id="sr-delay-reason" maxLength={500} value={draft.reason} disabled={busy} onChange={(e) => setField('reason', e.target.value)} />
          </div>
          <div className="field">
            <label className="label" htmlFor="sr-delay-partner">
              파트너 확인 <span className="opt">(필수)</span>
            </label>
            <input
              className="input"
              id="sr-delay-partner"
              maxLength={200}
              placeholder="예: 19:40 담당자와 통화해 동의받음"
              value={draft.partnerConfirmation}
              disabled={busy}
              onChange={(e) => setField('partnerConfirmation', e.target.value)}
            />
          </div>
          {problem ? (
            <p className="error-msg" role="alert">
              {problem}
            </p>
          ) : null}
          {!problem && issues[0] ? <p className="hint">{issues[0]}</p> : null}
          <div className="dialog-actions">
            <button className="btn btn-ghost" type="button" onClick={onClose} disabled={busy}>
              닫기
            </button>
            <button className="btn btn-danger" type="submit" disabled={busy || issues.length > 0}>
              {busy ? '미루는 중…' : '다시 인증하고 미루기'}
            </button>
          </div>
        </form>
      </Overlay>
      <ReauthDialog
        open={isReauthOpen}
        act="OPS_COMMAND"
        title="오픈을 미루기 전에 다시 인증합니다"
        description="비밀번호와 인증 앱 코드로 다시 인증하고, 등록한 패스키로 한 번 더 확인합니다."
        onDone={(token) => void send(token)}
        onClose={() => setReauthOpen(false)}
      />
    </>
  );
}
