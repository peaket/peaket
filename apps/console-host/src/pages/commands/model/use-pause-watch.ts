// SCR-030 입장 일시정지(명령 2) 지켜보기: 끝나기 1분 전과 끝날 시각에 풀리지 않았을 때 어떻게 할지 묻고, 풀리면 알린다(d5 §7.3, ADR-0062·0721).
import { useEffect, useState } from 'react';
import type { CommandReleaseHold } from '@peaket/api-client/model';
import { onLive } from '@/shared/api/live';
import { kstDateTime } from '@/shared/lib/kst';
import { expiringPauseOf } from './applied-commands';
import type { CommandActions } from './command-actions';
import type { ActiveCommands } from './use-active-commands';
import type { CommandRunner } from './use-command-runner';

export interface PauseWatchDeps {
  active: Pick<ActiveCommands, 'lines' | 'nowMs'>;
  eventId: string | null;
  myAccountId: string | null;
  /** 역할을 아직 모르거나 viewer면 null(묻지 않는다) */
  actions: CommandActions | null;
  run: CommandRunner['run'];
  notify(text: string): void;
}

export interface OpenPause {
  commandId: string;
  eventId: string | null;
  endsAtMs: number;
  isExpiring: boolean;
  /** 끝날 시각이 지났는데 풀리지 않은 까닭 */
  hold?: CommandReleaseHold | undefined;
}

/** 연장하면 만료 시각이 바뀌므로 다음 만료 때 다시 묻는다. 만료 전에 창을 닫았어도 풀리지 않으면 한 번 더 묻는다 */
const keyOf = (p: { commandId: string; endsAtMs: number | null; hold?: unknown }): string => `${p.commandId}:${p.endsAtMs}:${p.hold ? 'held' : ''}`;

export function usePauseWatch({ active, eventId, myAccountId, actions, run, notify }: PauseWatchDeps) {
  const [dismissed, setDismissed] = useState<string | null>(null);
  /** 상세에서 연 연장 창 */
  const [manual, setManual] = useState<OpenPause | null>(null);
  const expiring = actions ? expiringPauseOf(active.lines, { nowMs: active.nowMs, eventId, myAccountId }) : null;
  const candidate: OpenPause | null = expiring?.endsAtMs ? { commandId: expiring.commandId, eventId: expiring.eventId ?? null, endsAtMs: expiring.endsAtMs, isExpiring: true, hold: expiring.releaseHold } : null;
  const prompt = candidate && keyOf(candidate) !== dismissed ? candidate : null;
  const open = manual ?? prompt;

  useEffect(
    () =>
      onLive('command', (data) => {
        const { type, state, eventId: at } = (data ?? {}) as { type?: unknown; state?: unknown; eventId?: unknown };
        if (type !== 'ADMISSION_PAUSE' || state !== 'AUTO_EXPIRED' || (eventId !== null && at !== eventId)) return;
        notify(`대기열 들여보내기 멈춤이 끝나 다시 들여보내기 시작했습니다(${kstDateTime(new Date().toISOString())})`);
      }),
    [eventId, notify],
  );

  const close = () => {
    if (open) setDismissed(keyOf(open));
    setManual(null);
  };

  return {
    open,
    ask: ({ commandId, eventId: at, expiresAt, hold }: { commandId: string; eventId: string | null; expiresAt: string; hold?: CommandReleaseHold | undefined }) => setManual({ commandId, eventId: at, endsAtMs: Date.parse(expiresAt), isExpiring: false, hold }),
    close,
    extend: (reason: string) => {
      if (open && actions) void run('extend', () => actions.extend(open.commandId, reason), close);
    },
    resume: (reason: string) => {
      if (open && actions) void run('revert', () => actions.revert({ commandId: open.commandId, type: 'ADMISSION_PAUSE' }, reason), close);
    },
  };
}

export type PauseWatch = ReturnType<typeof usePauseWatch>;
