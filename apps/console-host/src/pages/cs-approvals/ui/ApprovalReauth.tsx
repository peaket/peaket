// SCR-046 승인 직전 재인증(d5 §7.7 ④, act APPROVAL). 모든 종류의 판단 판이 함께 쓴다. 토큰은 보내는 순간에만 넘긴다.
import { ReauthDialog } from '@/features/admin-reauth/ReauthDialog';
import { approvalReauthText } from '../model/live';
import type { ApprovalDesk } from '../model/use-approval-desk';

export interface ApprovalReauthProps {
  desk: ApprovalDesk;
  kind: string;
  onDone: (token: string) => void;
}

export function ApprovalReauth({ desk, kind, onDone }: ApprovalReauthProps) {
  return <ReauthDialog open={desk.reauthOpen} act="APPROVAL" description={approvalReauthText(kind)} onClose={desk.closeReauth} onDone={onDone} />;
}
