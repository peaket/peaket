// SCR-030 이 화면의 쓰기가 함께 쓰는 잠금(busy)과, 명령 요청 하나의 결과를 알리고 다시 읽는 흐름.
import { useState } from 'react';
import type { ActionResult, CommandDetail } from './command-actions';
import { resultMessage, type CommandAct } from './result-message';

export interface CommandRunnerDeps {
  notify(text: string): void;
  /** 답에 실린 명령의 새 상태 */
  onAnswer(command: CommandDetail): void;
  /** 목록과 고른 상세, 적용 중 명령을 다시 읽는다 */
  refresh(): void;
}

/** 화면이 보던 상태가 낡았거나 처리 여부를 모르는 실패. 지금 상태를 다시 읽는다 */
const isOutdated = (status: number): boolean => status === 0 || status === 404 || status === 409;

export function useCommandRunner({ notify, onAnswer, refresh }: CommandRunnerDeps) {
  const [busy, setBusy] = useState(false);

  /** 결과를 화면에 알리고 목록·상세를 다시 읽는다 */
  const settle = (act: CommandAct, r: ActionResult, ok?: (c: CommandDetail) => void): void => {
    switch (r.kind) {
      case 'done':
        notify(resultMessage(act, r.command));
        if (r.command.commandId) onAnswer(r.command);
        ok?.(r.command);
        refresh();
        return;
      case 'problem':
        notify(r.message);
        if (isOutdated(r.status)) refresh();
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

  const run = async (act: CommandAct, fn: () => Promise<ActionResult>, ok?: (c: CommandDetail) => void): Promise<ActionResult | null> => {
    if (busy) return null;
    setBusy(true);
    try {
      const r = await fn();
      settle(act, r, ok);
      return r;
    } finally {
      setBusy(false);
    }
  };

  return { busy, setBusy, run };
}

export type CommandRunner = ReturnType<typeof useCommandRunner>;
