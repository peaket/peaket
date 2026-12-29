// 걸린 자동 조치(GET /v1/ops/widgets/ops-auto-actions.list). 셸이 15초마다 읽어 호스트 저장소에 두고, 위 상태 바·대시보드·운영 명령이 나눠 본다.
import type { OpsWidgetOpsAutoActionsList, OpsWidgetUnavailable } from '@peaket/api-client/model';
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import { queryOptions } from '@tanstack/react-query';
import { readOps } from './ops-read';

const WIDGET_KEY = 'ops-auto-actions.list';

export const autoActionsQuery = (eventId: string | null) => {
  const query = eventId ? { eventId } : {};
  return queryOptions({
    queryKey: apiKey('/v1/ops/widgets/{widgetKey}', { params: { widgetKey: WIDGET_KEY }, query }),
    queryFn: async ({ signal }): Promise<OpsWidgetOpsAutoActionsList | null> => {
      const value = (await readOps((ops) => ops.getOpsWidget(WIDGET_KEY, query, { signal }))) as unknown as OpsWidgetOpsAutoActionsList | OpsWidgetUnavailable;
      return 'error' in value ? null : value;
    },
    ...FRESHNESS.account,
  });
};
