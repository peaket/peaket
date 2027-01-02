// SCR-030 고른 명령의 승인·반려·다시 시도·되돌리기. 감사 탭에 다녀와도 쓰던 반려 사유가 남게 연결 화면이 부른다.
import { useState } from 'react';
import type { CommandActions, CommandDetail } from './command-actions';
import type { CommandRunner } from './use-command-runner';

/** 쓰던 것과 그 명령. 명령 ID가 지금 고른 것과 다르면 빈 값으로 본다 */
interface DecisionDraft {
  commandId: string | null;
  isRejectOpen: boolean;
  rejectReason: string;
  isRevertOpen: boolean;
}
const EMPTY: DecisionDraft = { commandId: null, isRejectOpen: false, rejectReason: '', isRevertOpen: false };

export interface CommandDecisionsDeps {
  selectedId: string | null;
  detail: CommandDetail | null;
  /** 역할을 아직 모르면 null */
  actions: CommandActions | null;
  run: CommandRunner['run'];
}

export function useCommandDecisions({ selectedId, detail, actions, run }: CommandDecisionsDeps) {
  const [draft, setDraft] = useState(EMPTY);
  const { isRejectOpen, rejectReason, isRevertOpen } = draft.commandId === selectedId ? draft : EMPTY;

  const edit = (patch: Partial<DecisionDraft>) => setDraft((prev) => ({ ...(prev.commandId === selectedId ? prev : EMPTY), ...patch, commandId: selectedId }));
  /** 보낸 뒤 거둔다. 그 사이 다른 명령에 쓰기 시작했으면 건드리지 않는다 */
  const settle = (patch: Partial<DecisionDraft>) => setDraft((prev) => (prev.commandId === selectedId ? { ...prev, ...patch } : prev));

  return {
    isRejectOpen,
    rejectReason,
    isRevertOpen,
    openReject: () => edit({ isRejectOpen: true }),
    closeReject: () => edit({ isRejectOpen: false }),
    setRejectReason: (reason: string) => edit({ rejectReason: reason }),
    openRevert: () => edit({ isRevertOpen: true }),
    closeRevert: () => edit({ isRevertOpen: false }),
    /** 다른 명령을 고를 때 부른다. 앞 명령으로 돌아와도 쓰던 것이 되살아나지 않는다 */
    discard: () => setDraft(EMPTY),
    approve: () => {
      if (detail && actions) void run('approve', () => actions.approve(detail));
    },
    /** 화면이 막는 승인도 보내 서버의 답을 본다(데모 막대 전용. 승인할 수 있는지는 서버가 정한다) */
    approveAnyway: () => {
      if (detail && actions) void run('approve', () => actions.approve({ ...detail, canApprove: true }));
    },
    retry: () => {
      if (detail && actions) void run('retry', () => actions.retry(detail));
    },
    reject: () => {
      if (detail && actions) void run('reject', () => actions.reject(detail, rejectReason), () => settle({ isRejectOpen: false, rejectReason: '' }));
    },
    revert: (reason: string) => {
      if (detail && actions) void run('revert', () => actions.revert(detail, reason), () => settle({ isRevertOpen: false }));
    },
  };
}

export type CommandDecisions = ReturnType<typeof useCommandDecisions>;
