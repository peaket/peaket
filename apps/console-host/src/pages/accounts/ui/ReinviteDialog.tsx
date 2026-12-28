// SCR-064 재초대(d5 §7.12). 초대 다시 보내기·보호 잠금 풀기·인증 수단 분실은 같은 요청이고 까닭 코드만 다르다.
import { resultMessage } from '../model/account-actions';
import { accountName, type AccountRow, type ReinviteReason } from '../model/accounts';
import type { AccountDesk } from '../model/use-account-desk';
import { useWriteError } from '../model/use-write-error';
import { AccountReasonDialog } from './AccountReasonDialog';

const WIPES = '재초대하면 지금 비밀번호·인증 앱·패스키·복구 코드를 모두 지우고 로그인 세션을 끝냅니다. 새 링크는 등록된 업무 이메일로만 갑니다.';
const VERIFY = '업무 이메일이 아닌 길(전화·대면 등)로 본인인지 확인한 뒤 재초대하세요.';
const VERIFIED_HINT = '본인인지 어떻게 확인했는지 적습니다. 전화번호 같은 개인정보는 적지 않습니다. 권한 이력에 3년 남습니다.';

const TEXTS: Record<ReinviteReason, { title: string; body: string; label: string; hint: string; submit: string }> = {
  RESEND: {
    title: '초대 다시 보내기',
    body: '등록된 업무 이메일로 새 링크를 보냅니다. 새 링크는 24시간 동안 한 번 쓸 수 있고, 옛 링크는 쓸 수 없습니다.',
    label: '다시 보내는 사유',
    hint: '권한 이력에 3년 남습니다. 1~500자로 적어 주세요.',
    submit: '초대 다시 보내기',
  },
  PROTECT_LOCK: { title: '보호 잠금을 재초대로 풀기', body: `${VERIFY} ${WIPES}`, label: '확인한 방법과 사유', hint: VERIFIED_HINT, submit: '재초대합니다' },
  CREDENTIAL_LOST: { title: '비밀번호·인증 앱을 잃은 계정 재초대', body: `${VERIFY} ${WIPES}`, label: '확인한 방법과 사유', hint: VERIFIED_HINT, submit: '재초대합니다' },
};

export interface ReinviteDialogProps {
  account: AccountRow;
  reasonCode: ReinviteReason;
  desk: AccountDesk;
  onClose(): void;
}

export function ReinviteDialog({ account, reasonCode, desk, onClose }: ReinviteDialogProps) {
  const { error, clearError, showError } = useWriteError(desk.notify);
  const { title, body, label, hint, submit } = TEXTS[reasonCode];

  const send = async (reason: string) => {
    clearError();
    const out = await desk.run((actions) => actions.reinvite(account, reasonCode, reason), { reauthTarget: `${accountName(account)}의 재초대` });
    if (!out) return;
    if (out.kind === 'done') {
      desk.accountUpdated(account.adminAccountId, out.value);
      onClose();
      desk.notify('새 초대 링크를 보냈습니다. 받은 분이 등록을 마치면 활성이 됩니다.');
      return;
    }
    showError(resultMessage(out));
    if (out.kind === 'problem') desk.accountStale(account.adminAccountId);
  };

  return (
    <AccountReasonDialog account={account} title={title} reasonLabel={label} reasonHint={hint} submitText={submit} closeText="보내지 않고 닫기" isBusy={desk.isBusy} error={error} onSubmit={(reason) => void send(reason)} onClose={onClose}>
      {body}
    </AccountReasonDialog>
  );
}
