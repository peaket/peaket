// 보전 표시의 조회와 쓰기. 화면은 이 파일로만 부른다. 까닭과 문서 번호는 본문으로만 보낸다.
// 조회마다 접속기록이 남으므로 사람이 열거나 처리한 때에만 묻는다(docs/frontend.md §3.1.1 '열람 기록이 남는 조회').
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import { infiniteQueryOptions, type QueryClient } from '@tanstack/react-query';
import { cursorParam, nextCursorOf, readOps } from '@/shared/api/ops-read';
import { holdPageOf, type HoldDraft, type HoldTargetKind } from './model';

const HOLDS = '/v1/ops/retention-holds';

/** target을 주면 그 기록의 표시만, 없으면 끝나지 않은 표시 모두 */
export function holdsQuery(target?: { kind: HoldTargetKind; id: string }) {
  const query = { ...(target ? { targetKind: target.kind, targetId: target.id } : {}), limit: 50 };
  return infiniteQueryOptions({
    // 이어 받는 질의는 값의 꼴이 한 쪽짜리 질의와 달라 같은 키를 쓰면 안 된다
    queryKey: [...apiKey(HOLDS, { query }), 'pages'],
    queryFn: ({ pageParam, signal }) => readOps((ops) => ops.listOpsRetentionHolds({ ...query, ...cursorParam(pageParam) }, { signal })),
    initialPageParam: null as string | null,
    getNextPageParam: nextCursorOf,
    select: ({ pages }) =>
      pages.flatMap((raw) => {
        const page = holdPageOf(raw);
        if (!page) throw new Error('보전 표시 목록을 읽지 못했습니다');
        return page.items;
      }),
    ...FRESHNESS.decision,
  });
}

/** 표시를 걸거나 풀었다. 다른 화면에 열린 목록까지 다시 읽는다 */
export const holdsChanged = (client: QueryClient): Promise<void> => client.invalidateQueries({ queryKey: apiKey(HOLDS) });

/** 같은 내용을 다시 보낼 때는 같은 키를 쓴다. 답이 끊긴 요청이 두 번 걸리지 않게 한다 */
export async function setHold(d: HoldDraft, key: string): Promise<void> {
  await readOps((ops) =>
    ops.createOpsRetentionHold(
      { targetKind: d.targetKind, targetRef: d.targetRef.trim(), reason: d.reason as never, documentRef: d.documentRef.trim(), note: d.note.trim() },
      { headers: { 'Idempotency-Key': key } },
    ),
  );
}
export async function requestRelease(holdId: string, note: string): Promise<void> {
  await readOps((ops) => ops.createOpsRetentionHoldReleaseRequest(holdId, { note: note.trim() }));
}
/** 토큰은 이 요청 하나의 머리에만 쓰고 어디에도 두지 않는다 */
export async function confirmRelease(holdId: string, reauthToken: string): Promise<void> {
  await readOps((ops) => ops.createOpsRetentionHoldReleaseConfirmation(holdId, { headers: { 'X-Reauth-Token': reauthToken } }));
}
