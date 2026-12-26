// SCR-030 명령 1·3·6(결제 갈래·해제) 작성: 작성 값, 실행 전 모의(dry-run), 접수(F-03-4).
import { useEffect, useState } from 'react';
import type { CommandActions } from './command-actions';
import { commandBodyOf, type CommandKind, type SimpleCommandDraft } from './command-form';
import type { DryRunView } from './dry-run';
import type { SubmitCommand } from './use-command-submit';

/** 작성 칸이 차고 이만큼 멈추면 dry-run을 부른다 [가정](계획 6-7) */
const DRY_RUN_DEBOUNCE_MS = 500;

const isSimpleKind = (kind: CommandKind): kind is SimpleCommandDraft['kind'] => kind === 'ADMISSION_TARGET' || kind === 'KILL_SWITCH' || kind === 'PG_FALLBACK' || kind === 'PG_ENTRY_RELEASE';

function draftOf(kind: SimpleCommandDraft['kind'], eventId: string | null): SimpleCommandDraft {
  const ev = eventId ?? '';
  if (kind === 'ADMISSION_TARGET') return { kind, eventId: ev, target: Number.NaN, reason: '' };
  if (kind === 'KILL_SWITCH') return { kind, scope: 'EVENT', ...(eventId ? { eventId } : {}), reason: '' };
  if (kind === 'PG_ENTRY_RELEASE') return { kind, reason: '' };
  return { kind: 'PG_FALLBACK', scope: 'EVENT', ...(eventId ? { eventId } : {}), reason: '' };
}

function withEvent(d: SimpleCommandDraft, eventId: string | null): SimpleCommandDraft {
  if (d.kind === 'ADMISSION_TARGET') return { ...d, eventId: eventId ?? '' };
  // 해제 갈래는 회차 범위가 없다(결제사 하나)
  if (d.kind === 'PG_ENTRY_RELEASE') return d;
  const ev = eventId ? { eventId } : {};
  if (d.kind === 'KILL_SWITCH') return { kind: 'KILL_SWITCH', scope: d.scope, reason: d.reason, ...ev };
  return { kind: 'PG_FALLBACK', scope: d.scope, reason: d.reason, ...ev, ...(d.toPg ? { toPg: d.toPg } : {}) };
}

export interface SimpleCommandDeps {
  eventId: string | null;
  /** 역할을 아직 모르면 null */
  actions: CommandActions | null;
  submit: SubmitCommand;
}

export function useSimpleCommand({ eventId, actions, submit }: SimpleCommandDeps) {
  const [draft, setDraft] = useState<SimpleCommandDraft | null>(null);
  const [dryRun, setDryRun] = useState<{ view: DryRunView | null; error?: string }>({ view: null });
  const [formError, setFormError] = useState<string | null>(null);
  /** 판매 일시정지의 위험 확인 대화상자 */
  const [killOpen, setKillOpen] = useState(false);

  // 회차를 바꾸면 쓰던 사유는 두고 범위만 옮긴다
  useEffect(() => {
    setDraft((d) => (d ? withEvent(d, eventId) : d));
  }, [eventId]);

  // dry-run: 작성 칸이 모두 차고 0.5초 멈추면 한 번, 그 뒤 값이 바뀔 때마다(계획 6-7)
  const draftKey = draft ? JSON.stringify(draft) : '';
  useEffect(() => {
    setFormError(null);
    if (!draft || !actions || !commandBodyOf(draft)) {
      setDryRun({ view: null });
      return;
    }
    let alive = true;
    const t = setTimeout(() => {
      void actions.dryRun(draft).then((r) => {
        if (!alive) return;
        if (r.kind === 'ok') setDryRun({ view: r.view });
        else if (r.kind === 'problem') setDryRun({ view: null, error: r.message });
        else if (r.kind === 'blocked') setDryRun({ view: null, error: r.reason });
        else setDryRun({ view: null });
      });
    }, DRY_RUN_DEBOUNCE_MS);
    return () => {
      alive = false;
      clearTimeout(t);
    };
    // draftKey가 draft의 값을 대신한다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey, actions]);

  const send = async (d: SimpleCommandDraft) => {
    // 실행 전 모의를 아직 못 봤으면 재인증이 드는 쪽으로 본다(명령 1만 들지 않는다)
    const reauth = dryRun.view ? dryRun.view.reauth : d.kind !== 'ADMISSION_TARGET';
    const problem = await submit(d, { reauth }, () => {
      setDraft(null);
      setKillOpen(false);
    });
    if (problem !== null) setFormError(problem);
  };

  return {
    draft,
    setDraft,
    /** 카탈로그에서 고른 명령의 빈 작성 카드를 연다 */
    pick: (kind: CommandKind) => {
      if (isSimpleKind(kind)) setDraft(draftOf(kind, eventId));
    },
    dryRun,
    formError,
    killOpen,
    setKillOpen,
    send,
  };
}

export type SimpleCommand = ReturnType<typeof useSimpleCommand>;
