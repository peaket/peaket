// SCR-046 부정 예매 조치 하나의 판단(F-04-15, LCH-310, forensic-replay §6.7.5): 뺀 대상과 판단 이유, 승인·반려 보내기, 결과 알림, 재인증 창.
// 다른 승인 종류의 useApprovalDesk와 다른 점: 승인 본문에 뺀 대상이 있고, 요약을 열람한 뒤에만 승인하며, 이 승인 경로는 판을 읽지 않는다.
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { approvalsChanged } from '@/shared/api/approvals-query';
import { failureOf } from '@/shared/api/ops-read';
import { OUTCOME_UNKNOWN_TEXT } from '@/shared/api/write-outcome';
import {
  approvalReasonError,
  approvalStartIssue,
  approveBlockReason,
  EXCLUDED_ALL_REASON,
  exclusionIssues,
  fraudApprovalBody,
  fraudApprovalProblem,
  isFraudOpen,
  type FraudApprovalHeader,
  type FraudSummary,
} from './fraud-summary';

const ops = () => import('@peaket/api-client/endpoints/ops');
const SUMMARY_NOT_VIEWED = 'fraud-summary-not-viewed';
/** 공용 클라이언트가 모든 승인 변경에 If-Match를 요구한다. 부정 예매 승인 경로는 그 판을 읽지 않으므로 1차 요청의 기본 판을 싣는다 */
const FIRST_VERSION = '"1"';

export interface FraudApprover {
  accountId: string;
  role: string;
  designations: readonly string[];
}

export interface FraudDecisionTarget {
  approvalId: string;
  header: FraudApprovalHeader | null;
  summary: FraudSummary | null;
  /** 상세를 다시 읽지 못했다. 앞서 읽은 요약으로 승인하지 않는다 */
  isStale: boolean;
  me: FraudApprover | null;
}

export function useFraudDecision({ approvalId, header, summary, isStale, me }: FraudDecisionTarget) {
  const client = useQueryClient();
  const [message, setMessage] = useState('');
  /** 알림에 [요약 다시 불러오기]를 함께 보인다 */
  const [summaryReload, setSummaryReload] = useState(false);
  const [reason, setReason] = useState('');
  const [excluded, setExcluded] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [reauthOpen, setReauthOpen] = useState(false);

  // 요청자 본인은 서버 canApprove=false보다 먼저 '요청한 분은 승인할 수 없습니다'를 본다(d5 §7.7).
  // 범위를 모두 빼도 승인할 수 없으므로 같은 자리에 그 이유를 보이고 단추를 끈다(대상 칸은 다시 켤 수 있게 남긴다).
  const block =
    (isStale ? '지금 상태를 다시 읽지 못했습니다. 요약을 다시 불러온 뒤 판단해 주세요' : undefined) ??
    approveBlockReason({
      summary,
      status: header?.status ?? '',
      canApprove: header?.canApprove === true,
      requesterId: header?.requesterId ?? '',
      meId: me?.accountId ?? '',
      role: me?.role ?? '',
      designations: me?.designations ?? [],
      summaryViewedAt: header?.summaryViewedAt ?? null,
    }) ??
    (summary ? exclusionIssues(summary, excluded) : undefined);

  const isRequester = me !== null && me.accountId !== '' && header?.requesterId === me.accountId;

  /** 지금 상태를 다시 읽는다(목록과 상세) */
  const load = () => approvalsChanged(client);
  const notice = (text: string) => {
    setMessage(text);
    setSummaryReload(false);
  };
  /** 쓰기의 실패를 알린다. 답을 듣지 못했으면 처리됐는지 모른다고 적고 지금 상태를 다시 읽는다 */
  const tellWriteProblem = async (e: unknown, otherwise?: string) => {
    if (failureOf(e).status === 0) {
      setMessage(OUTCOME_UNKNOWN_TEXT);
      await load();
      return;
    }
    const problem = fraudApprovalProblem(e);
    setMessage(otherwise ?? problem.message);
    setSummaryReload(problem.code === SUMMARY_NOT_VIEWED);
    // 먼저 처리됐거나 실행에 실패했다. 옛 상태를 두고 다시 누르게 하지 않는다
    if (problem.isMoved) await load();
  };

  const tryApprove = () => {
    if (busy) return;
    const issue = approvalStartIssue({ block, reason, summary, excludedLabels: excluded });
    if (issue) {
      notice(issue);
      return;
    }
    if (!summary) return;
    notice('');
    setReauthOpen(true);
  };

  const approve = async (reauthToken: string) => {
    if (busy) return;
    // 대화상자는 요청을 보내는 순간 닫는다. 요청이 끝날 때까지 열어 두면 같은 승인을 또 누를 수 있다.
    setReauthOpen(false);
    if (!summary) {
      notice('사건 요약을 연 뒤에 승인할 수 있습니다');
      return;
    }
    // 재인증하는 동안 상태가 바뀌었을 수 있어 다시 본다
    const issue = approvalStartIssue({ block, reason, summary, excludedLabels: excluded });
    if (issue) {
      notice(issue);
      return;
    }
    setBusy(true);
    notice('');
    try {
      const { createOpsApprovalRequestApproval } = await ops();
      await createOpsApprovalRequestApproval(approvalId, fraudApprovalBody(summary, { reason, excludedLabels: excluded }) as never, {
        headers: { 'x-reauth-token': reauthToken, 'idempotency-key': crypto.randomUUID(), 'If-Match': FIRST_VERSION },
      } as never);
      await load();
    } catch (e) {
      await tellWriteProblem(e);
    } finally {
      setBusy(false);
    }
  };

  const reject = async () => {
    if (busy || isRequester) return;
    const issue = approvalReasonError(reason);
    if (issue) {
      notice(issue);
      return;
    }
    setBusy(true);
    notice('');
    try {
      const { createOpsApprovalRequestRejection } = await ops();
      await createOpsApprovalRequestRejection(approvalId, { reason: reason.trim() } as never, {
        headers: { 'idempotency-key': crypto.randomUUID(), 'If-Match': FIRST_VERSION },
      } as never);
      await load();
    } catch (e) {
      await tellWriteProblem(e);
    } finally {
      setBusy(false);
    }
  };

  /** 요청한 조사관이 승인 전에 거둔다(d5 §7.7 '요청자 본인') */
  const withdraw = async () => {
    if (busy || !isRequester || !isFraudOpen(header?.status ?? '')) return;
    if (reason.trim() === '' || reason.trim().length > 1_000) {
      notice('철회 사유를 1~1,000자로 적어 주세요');
      return;
    }
    setBusy(true);
    notice('');
    try {
      const { createOpsApprovalRequestWithdrawal } = await ops();
      await createOpsApprovalRequestWithdrawal(approvalId, { reason: reason.trim() }, { headers: { 'If-Match': FIRST_VERSION } });
      await load();
    } catch (e) {
      await tellWriteProblem(e, '철회하지 못했습니다. 지금 상태를 확인한 뒤 다시 시도해 주세요');
    } finally {
      setBusy(false);
    }
  };

  return {
    message,
    summaryReload,
    reason,
    setReason,
    excluded,
    toggleTarget: (label: string, included: boolean) => setExcluded((xs) => (included ? xs.filter((x) => x !== label) : [...xs, label])),
    busy,
    block,
    isRequester,
    /** '모두 뺌'만 대상 칸을 잠그지 않는다. 다른 막힘(요청자 본인·권한·열람 전)은 대상 칸도 글자로만 보인다 */
    targetsFixed: block !== undefined && block !== EXCLUDED_ALL_REASON,
    reauthOpen,
    closeReauth: () => setReauthOpen(false),
    tryApprove,
    approve,
    reject,
    withdraw,
    retrySummary: async () => {
      notice('');
      await load();
    },
  };
}

export type FraudDecision = ReturnType<typeof useFraudDecision>;
