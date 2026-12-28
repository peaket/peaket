// SCR-064 고른 계정에 할 수 있는 일. 할 수 없는 일은 숨기지 않고 끈 뒤 까닭을 늘 보이는 글로 적는다(d5 §7.12 '권한 밖').
import {
  designationOpenIssue,
  isPartnerRole,
  reinviteOpenIssue,
  reinviteReasonOf,
  removalOpenIssue,
  roleOpenIssue,
  type AccountDetail,
  type ReinviteReason,
} from '../model/accounts';

export type AccountCommand = 'reinvite' | 'role' | 'designation' | 'removal';

const REINVITE: Record<ReinviteReason, { label: string; note: string }> = {
  RESEND: { label: '초대 다시 보내기', note: '다시 보내면 새 링크가 가고 옛 링크는 쓸 수 없습니다.' },
  PROTECT_LOCK: { label: '잠금 해제 = 재초대', note: '본인인지 확인한 뒤 재초대하면 잠금이 풀리고 인증 수단을 새로 등록합니다.' },
  CREDENTIAL_LOST: { label: '재초대(분실)', note: '비밀번호나 인증 앱을 잃었다고 요청한 분에게만 씁니다.' },
};

export interface AccountCommandsProps {
  detail: AccountDetail;
  actorRole: string;
  actorId: string;
  /** commander 역할 변경이 승인을 기다린다. 그동안 또 바꾸지 않는다 */
  isRoleChangePending: boolean;
  onOpen(command: AccountCommand): void;
}

export function AccountCommands({ detail, actorRole, actorId, isRoleChangePending, onOpen }: AccountCommandsProps) {
  const reinviteReason = reinviteReasonOf(detail);
  const isInvited = detail.status !== 'ACTIVE';
  return (
    <section className="col" style={{ gap: 10 }} aria-labelledby="acc-cmd-h">
      <h3 className="t-sm fw-b" id="acc-cmd-h">
        계정 관리
      </h3>
      <ul className="accounts-commands">
        {reinviteReason ? <Command {...REINVITE[reinviteReason]} issue={reinviteOpenIssue(actorRole, actorId, detail)} onClick={() => onOpen('reinvite')} /> : null}
        <Command
          label="역할 바꾸기"
          note="바뀌면 그 계정의 모든 세션이 끝납니다."
          issue={roleOpenIssue(actorRole, actorId, detail) ?? (isRoleChangePending ? '앞서 요청한 역할 변경이 승인을 기다리고 있습니다' : null)}
          onClick={() => onOpen('role')}
        />
        {isPartnerRole(detail.role) ? null : <Command label="지정 관리" note="부정 거래 조사관·접속기록 점검자·가명정보 취급자를 기록하거나 거둡니다." issue={designationOpenIssue(actorRole, detail)} onClick={() => onOpen('designation')} />}
        <Command
          label="계정 삭제"
          note={isInvited ? '삭제하면 초대를 거둡니다. 링크가 바로 무효가 되고 이메일을 지웁니다.' : '되돌릴 수 없습니다. 권한 말소 내역은 3년 보관합니다.'}
          issue={removalOpenIssue(actorRole, actorId, detail)}
          isDanger
          onClick={() => onOpen('removal')}
        />
      </ul>
      <p className="t-xs muted">모두 직전에 비밀번호·인증 앱 코드로 다시 인증하고 패스키로 한 번 더 확인합니다.</p>
    </section>
  );
}

interface CommandProps {
  label: string;
  note: string;
  /** 할 수 없는 까닭. 있으면 단추를 끈다 */
  issue: string | null;
  isDanger?: boolean;
  onClick(): void;
}

function Command({ label, note, issue, isDanger = false, onClick }: CommandProps) {
  return (
    <li>
      <button className={`btn ${isDanger ? 'btn-danger-outline' : 'btn-outline'} btn-sm`} type="button" onClick={onClick} disabled={issue !== null}>
        {label}
      </button>
      <span className="t-xs muted">{issue ?? note}</span>
    </li>
  );
}
