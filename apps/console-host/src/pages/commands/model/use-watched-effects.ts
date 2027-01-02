// 명령 4·5를 건 뒤 10분 동안의 효과(C-T33, ADR-0678 결정 2). 어느 명령을 열어 두었든 위 줄에 보이게 걸린 명령에서 찾아 읽는다.
import { FRESHNESS } from '@peaket/api-client/query';
import { useQueries } from '@tanstack/react-query';
import { commandParamsQuery } from './active-commands-query';
import type { CommandDetail } from './command-actions';
import { EFFECT_REFRESH_MS, isWatchingEffect, mayHaveEffect } from './command-effects';
import type { CommandRow } from './commands';
import { useNow } from './use-now';

/** rows는 적용 중이거나 진행 중인 명령이다. canRead가 거짓이면(열람자) 상세를 읽지 않는다 */
export function useWatchedEffects(rows: readonly CommandRow[], canRead: boolean): CommandDetail[] {
  const hasCandidate = canRead && rows.some((r) => mayHaveEffect(r, Date.now()));
  const nowMs = useNow(hasCandidate);
  const candidates = canRead ? rows.filter((r) => mayHaveEffect(r, nowMs)) : [];
  const reads = useQueries({
    queries: candidates.map((c) => ({ ...commandParamsQuery(c.commandId), ...FRESHNESS.decision, refetchInterval: EFFECT_REFRESH_MS })),
  });
  return reads.flatMap(({ data }) => (data && isWatchingEffect(data, nowMs) && data.effect !== undefined ? [data as CommandDetail] : []));
}
