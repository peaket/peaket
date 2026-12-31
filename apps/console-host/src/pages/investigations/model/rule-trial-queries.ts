// SCR-070 ⑥ 규칙 돌려 보기의 질의(docs/frontend.md §3.1.1). 걸린 목록은 볼 때마다 접속기록이 남아 고른 시험만 읽는다.
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import type { FraudRuleTrialPage } from '@peaket/api-client/model';
import { infiniteQueryOptions, queryOptions, type InfiniteData, type QueryClient } from '@tanstack/react-query';
import { cursorParam, nextCursorOf, readInvestigations } from '@/shared/api/ops-read';
import { isRunning, type Trial, type TrialCluster, type TrialRules } from './rule-trials';

const TRIALS = '/v1/ops/events/{eventId}/fraud-rule-trials';
const TRIAL_CLUSTERS = '/v1/ops/fraud-rule-trials/{trialId}/clusters';
const PAGE = 20;
/** 도는 시험이 있을 때 다시 묻는 간격 [가정] */
const RUNNING_REFETCH_MS = 10_000;

export interface TrialList {
  trials: readonly Trial[];
  rules: TrialRules;
}
const trialList = ({ pages }: InfiniteData<FraudRuleTrialPage>): TrialList => ({ trials: pages.flatMap((p) => p.items), rules: pages[0]!.rules });

export const ruleTrialsQuery = (eventId: string) =>
  infiniteQueryOptions({
    queryKey: [...apiKey(TRIALS, { params: { eventId }, query: { limit: PAGE } }), 'pages'],
    queryFn: ({ pageParam, signal }) => readInvestigations((api) => api.listOpsEventFraudRuleTrials(eventId, { limit: PAGE, ...cursorParam(pageParam) }, { signal })),
    initialPageParam: null as string | null,
    getNextPageParam: nextCursorOf,
    select: trialList,
    refetchInterval: ({ state }) => (state.data?.pages.some((p) => p.items.some(isRunning)) ? RUNNING_REFETCH_MS : false),
    ...FRESHNESS.decision,
  });

export const trialClustersQuery = (trialId: string) =>
  queryOptions({
    queryKey: apiKey(TRIAL_CLUSTERS, { params: { trialId } }),
    queryFn: ({ signal }) => readInvestigations((api) => api.listOpsFraudRuleTrialClusters(trialId, { signal })),
    select: (list): readonly TrialCluster[] => list.items,
    ...FRESHNESS.decision,
  });

/** 시험 목록과 걸린 목록을 다시 읽는다. 회차와 시험 번호가 경로에 들어 있어 가운데 글자로 찾는다 */
export const ruleTrialsChanged = (client: QueryClient): Promise<void> =>
  client.invalidateQueries({ predicate: ({ queryKey: [path] }) => typeof path === 'string' && path.includes('/fraud-rule-trials') });
