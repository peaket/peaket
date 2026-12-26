// SCR-064 세션 강제 종료 확인. 끊는 쪽의 안전 조치라 재인증을 받지 않는다(authz-matrix §6.1).
import { Overlay } from '@/shared/ui/Overlay';
import { resultMessage } from '../model/account-actions';
import { accountChanged, accountListChanged } from '../model/accounts-api';
import { accountName, sessionLabel, type AccountDetail, type AccountSession } from '../model/accounts';
import type { AccountDesk } from '../model/use-account-desk';

export interface EndSessionsDialogProps {
  account: AccountDetail;
  /** 끊을 세션 하나. null이면 모두 끊는다 */
  session: AccountSession | null;
  desk: AccountDesk;
  onClose(): void;
}

export function EndSessionsDialog({ account, session, desk, onClose }: EndSessionsDialogProps) {
  const { client, notify, isBusy } = desk;
  const end = async () => {
    const out = await desk.run((actions) => (session === null ? actions.terminateAll(account) : actions.terminateSession(account, session.sessionId)));
    if (!out) return;
    onClose();
    if (out.kind === 'done') {
      notify(session === null ? '모든 세션을 강제 종료했습니다.' : '세션을 강제 종료했습니다.');
      void accountChanged(client, account.adminAccountId);
      void accountListChanged(client);
      return;
    }
    notify(resultMessage(out));
    if (out.kind === 'problem' && (out.status === 404 || out.status === 409)) void accountChanged(client, account.adminAccountId);
  };

  return (
    <Overlay onClose={() => (isBusy ? undefined : onClose())}>
      <section className="dialog" role="alertdialog" aria-modal="true" aria-labelledby="acc-end-h" style={{ maxWidth: 460 }}>
        <h2 className="dialog-title" id="acc-end-h">
          세션을 강제 종료할까요?
        </h2>
        <p className="t-sm">
          {session === null
            ? `${accountName(account)}의 모든 활성 세션(${account.sessions.length}개)을 끊습니다.`
            : `${accountName(account)}의 ${sessionLabel(session)} 세션을 끊습니다.`}
          {' '}계정 상태·비밀번호·인증 앱은 바뀌지 않아 다시 로그인할 수 있습니다. 재인증은 필요하지 않습니다.
        </p>
        <div className="dialog-actions">
          <button className="btn btn-outline" type="button" onClick={onClose} disabled={isBusy}>
            그대로 두기
          </button>
          <button className="btn btn-danger" type="button" onClick={() => void end()} disabled={isBusy}>
            {isBusy ? '끊는 중…' : '강제 종료'}
          </button>
        </div>
      </section>
    </Overlay>
  );
}
