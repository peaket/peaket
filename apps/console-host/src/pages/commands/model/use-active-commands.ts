// SCR-030 지금 적용 중인 명령과 진행 중인 명령(d5 §7.3 위 줄). 늘 여는 흐름의 command 사건이 다시 읽기 방아쇠다(ADR-0100).
import { useEffect } from 'react';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { commandTitleOf, paramRowsOf } from '@/entities/command';
import { opsApiAvailable } from '@/shared/api';
import { onLive } from '@/shared/api/live';
import { activeCommandsChanged, activeCommandsQuery, commandParamsQuery } from './active-commands-query';
import { appliedCommandsOf, type AppliedCommand } from './applied-commands';
import { mapCommandList, type CommandRow } from './commands';
import { useNow } from './use-now';

const NO_ROWS: readonly CommandRow[] = [];
const rowsOf = (page: Parameters<typeof mapCommandList>[0]): CommandRow[] => mapCommandList(page).items;
/** 이름과 값까지 적는 줄 수. 넘는 줄은 유형 이름만 적는다 */
const DETAILED_ROWS = 10;

export interface AppliedLine extends AppliedCommand {
  title: string;
  /** '새 목표 1,000명'처럼 무엇을 걸었는지. 상세를 읽지 못하는 역할이거나 아직 받지 못했으면 빈 글 */
  summary: string;
}

/** 줄의 다른 자리(대상, 남은 시간)가 이미 알리는 값 */
const REPEATED_LABELS = new Set(['대상', '만료']);

const isEntryRelease = (params: unknown): boolean => (params as { mode?: unknown } | undefined)?.mode === 'PAYMENT_ENTRY_RELEASE';

export function useActiveCommands({ canReadDetail }: { canReadDetail: boolean }) {
  const client = useQueryClient();
  const read = useQuery({ ...activeCommandsQuery, enabled: opsApiAvailable(), select: rowsOf });
  const rows = read.data ?? NO_ROWS;
  const nowMs = useNow(rows.length > 0);
  const applied = appliedCommandsOf(rows, nowMs);

  useEffect(() => {
    if (!opsApiAvailable()) return undefined;
    const reread = () => void activeCommandsChanged(client);
    const offCommand = onLive('command', reread);
    const offReset = onLive('reset', reread);
    return () => {
      offCommand();
      offReset();
    };
  }, [client]);

  const details = useQueries({ queries: applied.slice(0, DETAILED_ROWS).map((c) => ({ ...commandParamsQuery(c.commandId), enabled: canReadDetail })) });
  const lines = applied.flatMap((c, i): AppliedLine[] => {
    const params = details[i]?.data?.params;
    // 새 결제 진입 정지를 연 명령은 한 번 열고 끝난 일이라 걸려 있지 않다
    if (isEntryRelease(params)) return [];
    const values = paramRowsOf({ type: c.type, params }).filter((r) => r.value !== undefined && !REPEATED_LABELS.has(r.label));
    return [{ ...c, title: commandTitleOf({ type: c.type, params }), summary: params ? values.map((r) => `${r.label} ${r.value}`).join(' · ') : '' }];
  });

  return { rows, lines, nowMs, isKnown: read.data !== undefined, isError: read.isLoadingError, reload: () => void read.refetch() };
}

export type ActiveCommands = ReturnType<typeof useActiveCommands>;
