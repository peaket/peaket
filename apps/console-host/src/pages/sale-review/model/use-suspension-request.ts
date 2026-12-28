// SCR-048 판매 중지·재개 요청의 전송(ADR-0123, d5 §7.9 ④). 회차마다 운영 명령을 내고, 재인증이 취소·실패해도 같은 참조·멱등 키로 이어 보낸다.
import { useState } from 'react';
import { saleSuspensionCommand, saleSuspensionProblem, type SaleReviewDetail, type SuspensionReasonCode } from './sale-review';
import { ops, type ReviewDesk } from './use-review-desk';

export type SuspensionKind = 'SALE_STOP' | 'SALE_RESUME';
type SuspensionCommand = ReturnType<typeof saleSuspensionCommand>['commands'][number];

/** 재인증이 취소·실패해도 같은 멱등 키·같은 참조로 이어 보내기 위한 요청 묶음 */
interface SuspensionPlan {
  kind: SuspensionKind;
  suspensionRef: string;
  commands: SuspensionCommand[];
  keys: string[];
  /** 이미 보낸 명령 수. 재인증을 다시 받으면 여기서부터 보낸다 */
  next: number;
}

/** 한 공연에 모두 보낸 요청. 다른 공연에 다녀와도 기억하므로 화면이 공연마다 들고 있다 */
export interface SentSuspension {
  productionId: string;
  kind: SuspensionKind;
  sent: number;
  total: number;
  suspensionRef: string;
  at: number;
}

/** 운영 명령의 승인 기한. 그동안은 방금 보낸 요청이 승인을 기다린다고 본다 */
const COMMAND_APPROVAL_WINDOW_MS = 10 * 60_000;

/** 승인을 기다리는 요청이 있는가. 서버 값은 중지인지 재개인지 가르지 않으므로 공연 상태로 가르고, 다시 읽기 전의 방금 보낸 요청도 센다 */
export function suspensionPendingOf(detail: SaleReviewDetail | null, suspendResult: SentSuspension | null, nowMs: number): { stop: boolean; resume: boolean } {
  const isRecent = suspendResult !== null && suspendResult.sent > 0 && nowMs - suspendResult.at < COMMAND_APPROVAL_WINDOW_MS;
  const recentKind = isRecent ? suspendResult.kind : null;
  const isWaiting = detail?.suspensionApprovalPending === true;
  return {
    stop: detail?.status === 'APPROVED' && (isWaiting || recentKind === 'SALE_STOP'),
    resume: detail?.status === 'SUSPENDED' && (isWaiting || recentKind === 'SALE_RESUME'),
  };
}

const SENT_TEXT: Record<SuspensionKind, string> = {
  SALE_STOP: '판매 중지 요청을 보냈습니다. 요청자가 아닌 commander가 승인하기 전까지 공개와 판매는 계속됩니다.',
  SALE_RESUME: '판매 재개 요청을 보냈습니다. 요청자가 아닌 commander가 승인하면 다시 열립니다.',
};

export interface SuspensionRequestInput {
  detail: SaleReviewDetail;
  kind: SuspensionKind;
  desk: ReviewDesk;
  onSent: (sent: SentSuspension) => void;
  onClose: () => void;
}

export function useSuspensionRequest({ detail, kind, desk, onSent, onClose }: SuspensionRequestInput) {
  const { setNotice, busy, setBusy, write, load } = desk;
  const [plan, setPlan] = useState<SuspensionPlan | null>(null);
  const [isReauthOpen, setReauthOpen] = useState(false);
  /** 창 안에 보일 까닭 */
  const [problem, setProblem] = useState<string | null>(null);

  /** 대화상자의 요청 단추. 요청 묶음은 한 번만 만든다 */
  const request = (reasonCode: SuspensionReasonCode, reason: string) => {
    if (busy || !write) return;
    setProblem(null);
    if (plan) {
      setReauthOpen(true);
      return;
    }
    const { commands, issues } = saleSuspensionCommand(detail, kind, reasonCode, reason);
    if (issues.length > 0) {
      setProblem(issues[0]!);
      return;
    }
    const first = commands[0];
    if (!first) return;
    setPlan({ kind, suspensionRef: first.params.suspensionRef, commands, keys: commands.map(() => crypto.randomUUID()), next: 0 });
    setReauthOpen(true);
  };

  /** 재인증 토큰을 받은 뒤 회차마다 운영 명령을 낸다. 서버가 2인 승인(PENDING_APPROVAL)으로 받고 commander가 운영 명령 화면에서 승인한다 */
  const send = async (token: string) => {
    if (!plan || busy) return;
    setBusy(true);
    setNotice(null);
    let sent = plan.next;
    try {
      const { createOpsCommand } = await ops();
      while (sent < plan.commands.length) {
        const command = plan.commands[sent]!;
        await createOpsCommand(command as never, { headers: { 'Idempotency-Key': plan.keys[sent]!, 'X-Reauth-Token': token } });
        sent += 1;
        setPlan({ ...plan, next: sent });
      }
      onClose();
      onSent({ productionId: detail.productionId, kind: plan.kind, sent, total: plan.commands.length, suspensionRef: plan.suspensionRef, at: Date.now() });
      setNotice({ tone: 'ok', text: SENT_TEXT[plan.kind] });
      await load();
    } catch (e) {
      setReauthOpen(false);
      const failure = saleSuspensionProblem(e);
      if (!failure.reload) {
        setProblem(failure.message);
        return;
      }
      onClose();
      setNotice({ tone: 'bad', text: failure.message });
      await load();
    } finally {
      setBusy(false);
    }
  };

  return {
    /** 보낼 것을 정한 뒤에는 사유를 고치지 못한다 */
    isPlanned: plan !== null,
    /** 도중에 멈춘 요청에서 이미 보낸 몫. 하나도 보내지 않았으면 null */
    partlySent: plan && plan.next > 0 ? { sent: plan.next, total: plan.commands.length } : null,
    request,
    problem,
    isReauthOpen,
    closeReauth: () => setReauthOpen(false),
    send,
  };
}
