// SCR-064 고른 계정 하나의 작업대: 상세·세션·권한 이력과 역할·지정·세션 끊기.
// 연 대화상자와 승인 대기 안내가 모두 이 계정의 것이라, 부르는 쪽이 key={계정 ID}로 계정마다 새로 연다.
import { useState } from 'react';
import { accountChanged, accountProblemText } from '../model/accounts-api';
import { designationOpenIssue, isPartnerRole, roleOpenIssue, sessionEndIssue, type AccountDetail, type AccountSession } from '../model/accounts';
import type { AccountDesk } from '../model/use-account-desk';
import { useAccountRead } from '../model/use-account-read';
import type { AccountsActor } from '../model/use-accounts-access';
import { AccountSummary } from './AccountSummary';
import { DesignationDialog } from './DesignationDialog';
import { EndSessionsDialog } from './EndSessionsDialog';
import { PermissionHistory } from './PermissionHistory';
import { RoleDialog } from './RoleDialog';
import { SessionList } from './SessionList';

/** 지금 연 대화상자. 세션 끊기의 session이 null이면 모두 끊는다 */
type OpenDialog = { kind: 'role' } | { kind: 'designation' } | { kind: 'end-sessions'; session: AccountSession | null };

export interface AccountWorkspaceProps {
  accountId: string;
  actor: AccountsActor | null;
  promoterName(id: string | undefined): string;
  desk: AccountDesk;
}

export function AccountWorkspace({ accountId, actor, promoterName, desk }: AccountWorkspaceProps) {
  const read = useAccountRead(accountId);
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  // 상세를 다시 읽어도 남긴다. 다른 계정을 고르면 사라진다
  const [approvalNotice, setApprovalNotice] = useState<string | null>(null);

  if (read.detail.isPending) {
    return (
      <p className="t-sm muted" role="status" aria-busy="true" style={{ padding: 16 }}>
        계정 상세를 불러오는 중입니다…
      </p>
    );
  }
  if (!read.detail.data) {
    return (
      <div className="state" style={{ padding: 16 }} role="alert">
        <p className="t-sm">{accountProblemText(read.detail.error)}</p>
        <button className="btn btn-secondary btn-sm" type="button" onClick={() => void accountChanged(desk.client, accountId)}>
          다시 불러오기
        </button>
      </div>
    );
  }

  const { detail, etag } = read.detail.data;
  const actorRole = actor?.role ?? '';
  const actorId = actor?.accountId ?? '';
  const closeDialog = () => setDialog(null);
  return (
    <>
      <div className="col" style={{ gap: 16, padding: 16 }}>
        <AccountSummary detail={detail} isSelf={detail.adminAccountId === actorId} promoterName={promoterName}>
          {approvalNotice ? (
            <div className="banner banner-info" role="status">
              <i className="ic ic-clock" aria-hidden="true" />
              <div className="banner-body">{approvalNotice}</div>
            </div>
          ) : null}
        </AccountSummary>
        <AccountCommands detail={detail} actorRole={actorRole} actorId={actorId} onOpen={setDialog} />
        <SessionList detail={detail} isBusy={desk.isBusy} onEnd={(session) => setDialog({ kind: 'end-sessions', session })} />
        <PermissionHistory read={read.history} notify={desk.notify} />
      </div>
      {dialog?.kind === 'role' ? (
        <RoleDialog
          account={detail}
          etag={etag}
          actorRole={actorRole}
          desk={desk}
          onClose={closeDialog}
          onApprovalRequested={() => setApprovalNotice('commander 역할 변경은 다른 commander의 승인을 기다립니다.')}
        />
      ) : null}
      {dialog?.kind === 'designation' ? <DesignationDialog account={detail} actorAccountId={actorId} desk={desk} onClose={closeDialog} /> : null}
      {dialog?.kind === 'end-sessions' ? <EndSessionsDialog account={detail} session={dialog.session} desk={desk} onClose={closeDialog} /> : null}
    </>
  );
}

interface AccountCommandsProps {
  detail: AccountDetail;
  actorRole: string;
  actorId: string;
  onOpen(dialog: OpenDialog): void;
}

/** 역할·지정·세션 단추. 누를 수 없으면 숨기지 않고 까닭을 보인다 */
function AccountCommands({ detail, actorRole, actorId, onOpen }: AccountCommandsProps) {
  const roleIssue = roleOpenIssue(actorRole, actorId, detail);
  const designationIssue = designationOpenIssue(actorRole, detail);
  const endIssue = sessionEndIssue(actorRole, detail);
  const hasDesignations = !isPartnerRole(detail.role);
  return (
    <>
      <div className="row wrap" style={{ gap: 8 }}>
        <button className="btn btn-secondary btn-sm" type="button" onClick={() => onOpen({ kind: 'role' })} disabled={roleIssue !== null || detail.status === 'REMOVED'} title={roleIssue ?? undefined}>
          역할 바꾸기
        </button>
        {hasDesignations ? (
          <button className="btn btn-secondary btn-sm" type="button" onClick={() => onOpen({ kind: 'designation' })} disabled={designationIssue !== null} title={designationIssue ?? undefined}>
            지정 관리
          </button>
        ) : null}
        <button
          className={`btn ${endIssue ? 'btn-outline' : 'btn-danger-outline'} btn-sm`}
          type="button"
          onClick={() => onOpen({ kind: 'end-sessions', session: null })}
          disabled={endIssue !== null || detail.sessions.length === 0}
          title={endIssue ?? (detail.sessions.length === 0 ? '활성 세션이 없습니다' : undefined)}
        >
          모든 세션 강제 종료
        </button>
      </div>
      {roleIssue ? <p className="t-xs muted">{roleIssue}</p> : null}
      {designationIssue && hasDesignations ? <p className="t-xs muted">{designationIssue}</p> : null}
    </>
  );
}
