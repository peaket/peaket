// 인시던트의 조회·선언·초안 내려받기(/v1/ops/incidents*, POL-022, ADR-0704). 읽기는 viewer 이상, 선언은 commander만.
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import type { OpsIncident, OpsIncidentCreate } from '@peaket/api-client/model';
import { queryOptions, type QueryClient } from '@tanstack/react-query';
import { readOps } from '@/shared/api/ops-read';

const INCIDENTS = '/v1/ops/incidents';
/** 다른 사람이 명령을 내면 할 일이 새로 생긴다 [가정] */
const REFRESH_MS = 30_000;

export const canReadIncidents = (role: string): boolean => role === 'viewer' || role === 'operator' || role === 'commander';

export const incidentsQuery = (eventId: string) =>
  queryOptions({
    queryKey: apiKey(INCIDENTS, { query: { eventId } }),
    queryFn: async ({ signal }) => (await readOps((ops) => ops.listOpsIncidents({ eventId }, { signal }))).items,
    ...FRESHNESS.account,
    refetchInterval: REFRESH_MS,
  });

export const incidentsChanged = (client: QueryClient): Promise<void> => client.invalidateQueries({ queryKey: apiKey(INCIDENTS) });

export const declareIncident = (input: OpsIncidentCreate, idempotencyKey: string): Promise<OpsIncident> => readOps((ops) => ops.createOpsIncident(input, { headers: { 'Idempotency-Key': idempotencyKey } }));

export const readPostmortem = (incidentId: string): Promise<string> => readOps<unknown>((ops) => ops.getOpsIncidentPostmortem(incidentId)).then((text) => {
  if (typeof text !== 'string') throw new Error('초안의 모양이 다르다');
  return text;
});

export function incidentProblemText({ type }: { type?: string }): string {
  if (type === 'incident-already-declared') return '다른 사람이 먼저 선언했습니다. 목록을 다시 읽었습니다';
  if (type === 'invalid-body') return '적은 내용이나 시각을 확인해 주세요';
  return '선언하지 못했습니다. 잠시 뒤 다시 시도해 주세요';
}
