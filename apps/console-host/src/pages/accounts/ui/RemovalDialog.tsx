// SCR-064 계정 삭제(d5 §7.12, docs/planning/03 §2.7 A9·A13~A16). 초대 중인 계정이면 초대를 거두는 일이다. 되돌릴 수 없다.
import { resultMessage } from '../model/account-actions';
import { accountName, type AccountRow } from '../model/accounts';
import type { AccountDesk } from '../model/use-account-desk';
import { useWriteError } from '../model/use-write-error';
import { AccountReasonDialog } from './AccountReasonDialog';

export interface RemovalDialogProps {
  account: AccountRow;
  desk: AccountDesk;
  onClose(): void;
}

export function RemovalDialog({ account, desk, onClose }: RemovalDialogProps) {
  const { error, clearError, showError } = useWriteError(desk.notify);
  const isInvited = account.status !== 'ACTIVE';

  const send = async (reason: string) => {
    clearError();
    const out = await desk.run((actions) => actions.remove(account, reason), { reauthTarget: `${accountName(account)}의 계정 삭제` });
    if (!out) return;
    if (out.kind === 'done') {
      desk.accountUpdated(account.adminAccountId, out.value);
      onClose();
      desk.notify(isInvited ? '초대를 거두고 계정을 지웠습니다.' : '계정을 지웠습니다. 그 계정의 모든 세션이 끝났습니다.');
      return;
    }
    showError(resultMessage(out));
    if (out.kind === 'problem') desk.accountStale(account.adminAccountId);
  };

  return (
    <AccountReasonDialog
      account={account}
      title="계정을 삭제할까요?"
      reasonLabel="삭제하는 사유"
      reasonHint="퇴직·업무 변경처럼 나중에 알아볼 수 있게 적습니다. 권한 말소 내역에 3년 남습니다."
      submitText="계정 삭제하기"
      closeText="삭제하지 않고 닫기"
      isDanger
      isBusy={desk.isBusy}
      error={error}
      onSubmit={(reason) => void send(reason)}
      onClose={onClose}
    >
      {isInvited
        ? '초대를 거둡니다. 링크가 바로 무효가 되고 이메일을 지웁니다. 되돌릴 수 없고, 다시 쓰려면 새로 초대해야 합니다.'
        : '업무 이메일, 표시 이름, 인증 수단을 지우고 로그인 세션을 모두 끝냅니다. 되돌릴 수 없고, 다시 쓰려면 새로 초대해야 합니다.'}
    </AccountReasonDialog>
  );
}
