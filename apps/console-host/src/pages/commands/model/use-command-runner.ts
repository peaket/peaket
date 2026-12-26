// SCR-030 이 화면의 쓰기가 함께 쓰는 잠금(busy)과, 명령 요청 하나의 결과를 알리고 다시 읽는 흐름.
import { useState } from 'react';
import type { ActionResult, CommandDetail } from './command-actions';

function doneMessage(c: CommandDetail): string {
  switch (c.state) {
    case 'PENDING_APPROVAL':
      return '승인을 요청했습니다. 요청자가 아닌 운영자가 10분 안에 승인해야 실행됩니다.';
    case 'REVERT_PENDING':
      return '재개 승인을 요청했습니다. 요청자가 아닌 운영자가 승인하면 되돌립니다.';
    case 'REVERTED':
      return '되돌렸습니다.';
    case 'REJECTED':
      return '반려했습니다.';
    default:
      return '보냈습니다. 받는 서버들이 적용을 알릴 때까지 카드에서 확인해 주세요.';
  }
}

export interface CommandRunnerDeps {
  notify(text: string): void;
  /** 답에 실린 명령의 새 상태 */
  onAnswer(command: CommandDetail): void;
  /** 목록과 고른 상세를 다시 읽는다 */
  refresh(): void;
}

export function useCommandRunner({ notify, onAnswer, refresh }: CommandRunnerDeps) {
  const [busy, setBusy] = useState(false);

  /** 결과를 화면에 알리고 목록·상세를 다시 읽는다 */
  const settle = (r: ActionResult, ok?: (c: CommandDetail) => void): void => {
    switch (r.kind) {
      case 'done':
        notify(doneMessage(r.command));
        if (r.command?.commandId) onAnswer(r.command);
        ok?.(r.command);
        refresh();
        return;
      case 'problem':
        notify(r.message);
        return;
      case 'cancelled':
        notify('다시 인증하지 않아 보내지 않았습니다.');
        return;
      case 'blocked':
        notify(r.reason);
        return;
      case 'invalid':
        notify('사유와 칸을 모두 채워 주세요.');
        return;
      case 'busy':
        return;
    }
  };

  const run = async (fn: () => Promise<ActionResult>, ok?: (c: CommandDetail) => void): Promise<ActionResult | null> => {
    if (busy) return null;
    setBusy(true);
    try {
      const r = await fn();
      settle(r, ok);
      return r;
    } finally {
      setBusy(false);
    }
  };

  return { busy, setBusy, run };
}

export type CommandRunner = ReturnType<typeof useCommandRunner>;
