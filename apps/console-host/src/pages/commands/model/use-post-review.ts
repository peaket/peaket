// SCR-030 고른 명령의 사후 검토 보고서: 열기, 읽기, 제출, 검토(F-03-7).
import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ConsoleLayoutKind, ConsoleRole } from './command-form';
import type { PostReviewConfirmationBody, PostReviewSubmitBody } from './post-review';
import { createPostReviewActions, postReviewProblemOf, type PostReviewActionResult } from './post-review-actions';
import { postReviewQuery } from './post-review-query';
import type { CommandRunner } from './use-command-runner';

export interface PostReviewDeps {
  commandId: string | undefined;
  role: ConsoleRole;
  layout: ConsoleLayoutKind;
  runner: CommandRunner;
  notify(text: string): void;
  refresh(): void;
}

function failureTextOf(r: Exclude<PostReviewActionResult, { kind: 'ok' | 'done' }>): string {
  if (r.kind === 'problem') return r.message;
  if (r.kind === 'blocked') return r.reason;
  return '사후 검토 보고서 값을 확인해 주세요.';
}

export function usePostReview({ commandId, role, layout, runner, notify, refresh }: PostReviewDeps) {
  const { busy, setBusy } = runner;
  const client = useQueryClient();
  /** 보고서를 연 명령. 다른 명령의 상세에서는 닫힌 것으로 본다 */
  const [openFor, setOpenFor] = useState<string | null>(null);
  const isOpen = openFor !== null && openFor === commandId;
  /** 제출·검토가 실패한 까닭. 읽기의 실패는 질의가 갖는다 */
  const [writeError, setWriteError] = useState<string | null>(null);
  const actions = useMemo(() => createPostReviewActions({ role, layout }), [role, layout]);
  const query = postReviewQuery(commandId ?? '');
  const read = useQuery({ ...query, enabled: isOpen });

  /** 쓰기 하나를 보내고 결과를 알린다 */
  const send = async (write: (commandId: string) => Promise<PostReviewActionResult>, okText: string) => {
    if (!commandId || busy) return;
    setBusy(true);
    try {
      const r = await write(commandId);
      if (r.kind === 'ok' || r.kind === 'done') {
        // 제출·검토의 답이 새 보고서를 준다
        client.setQueryData(query.queryKey, r.view);
        setWriteError(null);
        notify(okText);
        refresh();
        return;
      }
      const message = failureTextOf(r);
      setWriteError(message);
      notify(message);
    } finally {
      setBusy(false);
    }
  };

  return {
    isOpen,
    raw: read.data ?? null,
    error: writeError ?? (read.isLoadingError ? postReviewProblemOf(read.error).message : null),
    open: () => {
      setWriteError(null);
      setOpenFor(commandId ?? null);
    },
    close: () => setOpenFor(null),
    reload: () => {
      setWriteError(null);
      void read.refetch();
    },
    submit: (body: PostReviewSubmitBody) => send((id) => actions.submit(id, body), '사후 검토 보고서를 제출하고 검토를 요청했습니다.'),
    confirm: (body: PostReviewConfirmationBody) => send((id) => actions.confirm(id, body), '사후 검토 보고서 검토를 마쳤습니다.'),
  };
}

export type PostReview = ReturnType<typeof usePostReview>;
