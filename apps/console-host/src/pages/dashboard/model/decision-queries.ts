// 결정 기록의 조회와 쓰기(/v1/ops/decisions). 읽기는 viewer 이상, 작성과 고치기는 commander만.
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import type { DecisionRecord, DecisionRecordInput, UpdateOpsDecisionBody } from '@peaket/api-client/model';
import { infiniteQueryOptions, type QueryClient } from '@tanstack/react-query';
import { cursorParam, nextCursorOf, readOps } from '@/shared/api/ops-read';
import type { CheckResult, DecisionStatus } from './decision-text';

const DECISIONS = '/v1/ops/decisions';

export interface DecisionFilter {
  eventId: string | null;
  status: DecisionStatus | null;
  checkResult: CheckResult | null;
}

export function decisionsQuery({ eventId, status, checkResult }: DecisionFilter) {
  const query = { ...(eventId ? { eventId } : {}), ...(status ? { status } : {}), ...(checkResult ? { checkResult } : {}) };
  return infiniteQueryOptions({
    // 이어 받는 질의는 값의 꼴이 한 쪽짜리 질의와 달라 같은 키를 쓰면 안 된다
    queryKey: [...apiKey(DECISIONS, { query }), 'pages'],
    queryFn: ({ pageParam, signal }) => readOps((ops) => ops.listOpsDecisions({ ...query, ...cursorParam(pageParam) }, { signal })),
    initialPageParam: null as string | null,
    getNextPageParam: nextCursorOf,
    select: ({ pages }) => pages.flatMap((page) => page.items ?? []),
    ...FRESHNESS.account,
  });
}

/** 결정을 남겼거나 고쳤다. 열린 목록을 모두 다시 읽는다 */
export const decisionsChanged = (client: QueryClient): Promise<void> => client.invalidateQueries({ queryKey: apiKey(DECISIONS) });

export const createDecision = (input: DecisionRecordInput, idempotencyKey: string): Promise<DecisionRecord> =>
  readOps((ops) => ops.createOpsDecision(input, { headers: { 'Idempotency-Key': idempotencyKey } }));

/** 고치기 전에 읽는 지금 내용과 판. 목록 응답에는 판이 없다 */
export interface DecisionVersion {
  decision: DecisionRecord;
  etag: string;
}

export async function readDecision(decisionId: string): Promise<DecisionVersion> {
  let etag: string | null = null;
  const decision = await readOps(async (ops) => {
    const answer = await ops.getOpsDecision(decisionId);
    etag = answer.headers.get('etag');
    return answer;
  });
  if (!etag) throw new Error('결정의 판(ETag)이 응답에 없다');
  return { decision, etag };
}

export const changeDecision = (decisionId: string, etag: string, change: UpdateOpsDecisionBody): Promise<DecisionRecord> =>
  readOps((ops) => ops.updateOpsDecision(decisionId, change, { headers: { 'If-Match': etag } }));
