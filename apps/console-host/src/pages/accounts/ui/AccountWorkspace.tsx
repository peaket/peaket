// SCR-064 고른 계정 하나의 작업대: 상세·세션·권한 이력과 재초대·역할·지정·삭제·세션 끊기.
// 연 대화상자가 모두 이 계정의 것이라, 부르는 쪽이 key={계정 ID}로 계정마다 새로 연다.
import { useState } from 'react';
import { BigScreenNote } from '@/features/screen-access';
import { accountProblemText } from '../model/accounts-api';
import { isPartnerRole, reinviteReasonOf, sessionEndIssue, type AccountRow, type AccountSession } from '../model/accounts';
import type { AccountDesk } from '../model/use-account-desk';
import { useAccountRead } from '../model/use-account-read';
import type { AccountsActor } from '../model/use-accounts-access';
import { usePendingRoleChange } from '../model/use-pending-approval';
import { AccountCommands, type AccountCommand } from './AccountCommands';
import { AccountHead, AccountSummary } from './AccountSummary';
import { DesignationDialog } from './DesignationDialog';
import { EndSessionsDialog } from './EndSessionsDialog';
import { PermissionHistory } from './PermissionHistory';
import { ReinviteDialog } from './ReinviteDialog';
import { RemovalDialog } from './RemovalDialog';
import { RoleDialog } from './RoleDialog';
import { SessionList } from './SessionList';

/** 지금 연 대화상자. 세션 끊기의 session이 null이면 모두 끊는다 */
type OpenDialog = { kind: AccountCommand } | { kind: 'end-sessions'; session: AccountSession | null };

export interface AccountWorkspaceProps {
  accountId: string;
  /** 목록에서 이미 받은 줄. 상세를 읽는 동안 누구인지 먼저 보인다 */
  row: AccountRow | undefined;
  actor: AccountsActor | null;
  isPhone: boolean;
  promoterName(id: string | undefined): string;
  desk: AccountDesk;
}

export function AccountWorkspace({ accountId, row, actor, isPhone, promoterName, desk }: AccountWorkspaceProps) {
  const read = useAccountRead(accountId);
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const detail = read.detail.data?.detail;
  const pending = usePendingRoleChange(accountId, actor?.role === 'commander' && detail !== undefined && !isPartnerRole(detail.role));

  if (read.detail.isPending) {
    return (
      <div className="col" style={{ gap: 12, padding: 16 }}>
        {row ? <AccountHead account={row} isSelf={row.adminAccountId === actor?.accountId} /> : null}
        <p className="t-sm muted" role="status" aria-busy="true">
          계정 상세를 불러오는 중입니다…
        </p>
      </div>
    );
  }
  if (!read.detail.data || !detail) {
    return (
      <div className="state" style={{ padding: 16 }} role="alert">
        <p className="t-sm">{accountProblemText(read.detail.error)}</p>
        <button className="btn btn-secondary btn-sm" type="button" onClick={() => desk.accountStale(accountId)}>
          다시 불러오기
        </button>
      </div>
    );
  }

  const { etag } = read.detail.data;
  const actorRole = actor?.role ?? '';
  const actorId = actor?.accountId ?? '';
  const isRemoved = detail.status === 'REMOVED';
  const reinviteReason = reinviteReasonOf(detail);
  const closeDialog = () => setDialog(null);
  return (
    <>
      <div className="col" style={{ gap: 20, padding: 16 }}>
        <AccountHead account={detail} isSelf={detail.adminAccountId === actorId} />
        <AccountSummary detail={detail} pending={pending} promoterName={promoterName} />
        {isRemoved ? null : (
          <>
            {isPhone ? <BigScreenNote what="재초대·역할·지정·삭제" /> : <AccountCommands detail={detail} actorRole={actorRole} actorId={actorId} isRoleChangePending={pending !== null} onOpen={(kind) => setDialog({ kind })} />}
            <SessionList detail={detail} canEnd={!desk.isBusy && sessionEndIssue(actorRole, detail) === null} onEnd={(session) => setDialog({ kind: 'end-sessions', session })} />
          </>
        )}
        <PermissionHistory read={read.history} notify={desk.notify} />
      </div>
      {dialog?.kind === 'reinvite' && reinviteReason ? <ReinviteDialog account={detail} reasonCode={reinviteReason} desk={desk} onClose={closeDialog} /> : null}
      {dialog?.kind === 'removal' ? <RemovalDialog account={detail} desk={desk} onClose={closeDialog} /> : null}
      {dialog?.kind === 'role' ? <RoleDialog account={detail} etag={etag} actorRole={actorRole} desk={desk} onClose={closeDialog} /> : null}
      {dialog?.kind === 'designation' ? <DesignationDialog account={detail} actorAccountId={actorId} desk={desk} onClose={closeDialog} /> : null}
      {dialog?.kind === 'end-sessions' ? <EndSessionsDialog account={detail} session={dialog.session} desk={desk} onClose={closeDialog} /> : null}
    </>
  );
}
