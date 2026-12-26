// 배상금 계좌 화면의 읽기: 배상 건(openapi getCompensation). 돈이 걸려 있어 화면을 열 때마다 새로 묻는다.
import { apiKey } from '@peaket/api-client/query/key';
import { FRESHNESS } from '@peaket/api-client/query';
import { getCompensation } from '@peaket/api-client/endpoints/tickets';
import { queryOptions, type QueryClient } from '@tanstack/react-query';
import { readFan } from '@/shared/api';
import { compensationViewOf, type CompensationView } from '../model/live';

/** 답이 화면이 아는 모양이 아니다 */
export class UnreadableCompensation extends Error {}

export const compensationQuery = (compensationId: string) =>
  queryOptions({
    queryKey: [...apiKey('/v1/compensations/{compensationId}', { params: { compensationId } }), 'account'],
    queryFn: async ({ signal }): Promise<CompensationView> => {
      const view = compensationViewOf(await readFan(() => getCompensation(compensationId, { signal })));
      if (!view) throw new UnreadableCompensation();
      return view;
    },
    ...FRESHNESS.decision,
  });

/** 계좌를 보냈다. view는 서버의 답이다 */
export const compensationAnswered = (client: QueryClient, compensationId: string, view: CompensationView): void => void client.setQueryData(compensationQuery(compensationId).queryKey, view);
