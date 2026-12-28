// SCR-030 명령 접수. 작성 판과 휴대폰의 자동화 정지 시트가 제출 하나를 함께 쓴다.
import { useRef } from 'react';
import type { CommandActions } from './command-actions';
import { Submission, type CommandDraft } from './command-form';
import type { CommandRunner } from './use-command-runner';

export interface CommandSubmitDeps {
  /** 역할을 아직 모르면 null */
  actions: CommandActions | null;
  run: CommandRunner['run'];
  /** 접수한 명령을 고른다 */
  onSelect(commandId: string): void;
}

export function useCommandSubmit({ actions, run, onSelect }: CommandSubmitDeps) {
  /** 같은 작성 값이면 같은 제출(같은 멱등 키), 값이 바뀌면 새 제출 */
  const submission = useRef<{ key: string; sub: Submission } | null>(null);

  const submissionFor = (d: CommandDraft): Submission => {
    const key = JSON.stringify(d);
    if (submission.current?.key !== key) submission.current = { key, sub: new Submission() };
    return submission.current.sub;
  };

  /** 접수하고, 실패했으면 그 까닭을 준다. onSent는 접수됐을 때만 부른다 */
  return async (d: CommandDraft, { reauth }: { reauth: boolean }, onSent: () => void): Promise<string | null> => {
    if (!actions) return null;
    const r = await run(
      'submit',
      () => actions.submit(d, submissionFor(d), { reauth }),
      (c) => {
        submission.current = null;
        onSent();
        if (c.commandId) onSelect(c.commandId);
      },
    );
    return r?.kind === 'problem' ? r.message : null;
  };
}

export type SubmitCommand = ReturnType<typeof useCommandSubmit>;
