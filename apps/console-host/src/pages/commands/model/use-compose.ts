// SCR-030 명령 작성: 작성 값, 미리보기(dry-run), 접수. 열두 명령이 같은 흐름을 쓴다(F-03-4, F-03-7).
import { useEffect, useState } from 'react';
import type { DryRunView } from '@/entities/command';
import type { CommandActions, DryRunResult } from './command-actions';
import { commandAvailability, commandBodyOf, emptyDraftOf, withDraftEvent, type CommandDraft, type CommandKind, type ConsoleLayoutKind, type ConsoleRole } from './command-form';
import type { SubmitCommand } from './use-command-submit';

/** 작성 칸이 차고 이만큼 멈추면 미리보기를 부른다 [가정](계획 6-7) */
const DRY_RUN_DEBOUNCE_MS = 500;

export type Preview = { kind: 'none' } | { kind: 'loading' } | { kind: 'ready'; view: DryRunView } | { kind: 'failed'; message: string };

function previewOf(r: DryRunResult): Preview {
  if (r.kind === 'ok') return { kind: 'ready', view: r.view };
  if (r.kind === 'problem') return { kind: 'failed', message: r.status === 0 ? '연결이 끊겨 미리보기를 받지 못했습니다' : r.message };
  return r.kind === 'blocked' ? { kind: 'failed', message: r.reason } : { kind: 'none' };
}

/** 미리보기를 아직 못 봤으면 재인증이 드는 쪽으로 본다. 1인 명령 가운데 재인증이 들지 않는 것만 뺀다(서버가 요구하면 그때 다시 묻는다) */
const WITHOUT_REAUTH = new Set<CommandKind>(['ADMISSION_TARGET', 'ADMISSION_PAUSE', 'LOBBY_BANNER', 'LOG_LEVEL', 'FEATURE_OFF', 'PG_ASSIGN']);

export interface ComposeDeps {
  /** 지켜보는 회차 */
  eventId: string | null;
  role: ConsoleRole;
  layout: ConsoleLayoutKind;
  /** 역할을 아직 모르면 null */
  actions: CommandActions | null;
  submit: SubmitCommand;
}

export function useCompose({ eventId, role, layout, actions, submit }: ComposeDeps) {
  const [draft, setDraft] = useState<CommandDraft | null>(null);
  const [preview, setPreview] = useState<Preview>({ kind: 'none' });
  /** 접수하지 못한 까닭 */
  const [error, setError] = useState<string | null>(null);
  /** 멈추는 명령(3·11)을 보내기 전 확인 창 */
  const [isConfirming, setConfirming] = useState(false);

  useEffect(() => {
    if (eventId) setDraft((d) => (d ? withDraftEvent(d, eventId) : d));
  }, [eventId]);

  const draftKey = draft ? JSON.stringify(draft) : '';
  const [previewSeq, setPreviewSeq] = useState(0);
  useEffect(() => {
    setError(null);
    const isReady = draft !== null && actions !== null && commandBodyOf(draft) !== null && commandAvailability({ role, layout, kind: draft.kind }).canRequest;
    setPreview({ kind: isReady ? 'loading' : 'none' });
    if (!isReady) return undefined;
    let isCurrent = true;
    const timer = setTimeout(() => {
      void actions.dryRun(draft).then((r) => {
        if (isCurrent) setPreview(previewOf(r));
      });
    }, DRY_RUN_DEBOUNCE_MS);
    return () => {
      isCurrent = false;
      clearTimeout(timer);
    };
    // draftKey가 draft의 값을 대신한다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey, previewSeq, actions, role, layout]);

  const close = () => {
    setDraft(null);
    setConfirming(false);
  };

  return {
    draft,
    change: setDraft,
    /** 빈 작성 판을 연다. 같은 명령을 다시 고르면 쓰던 것을 둔다 */
    pick: (kind: CommandKind) => setDraft((d) => (d?.kind === kind ? d : emptyDraftOf(kind, eventId))),
    close,
    preview,
    retryPreview: () => setPreviewSeq((n) => n + 1),
    error,
    isConfirming,
    confirm: () => setConfirming(true),
    cancelConfirm: () => setConfirming(false),
    send: async (d: CommandDraft) => {
      const reauth = preview.kind === 'ready' ? preview.view.reauth : !WITHOUT_REAUTH.has(d.kind);
      setError(await submit(d, { reauth }, close));
    },
  };
}

export type Compose = ReturnType<typeof useCompose>;
