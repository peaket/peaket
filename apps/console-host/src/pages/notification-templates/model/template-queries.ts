// SCR-073 알림 템플릿 목록·상세의 질의(docs/frontend.md §3.1.1).
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import type { ListOpsNotificationTemplatesParams } from '@peaket/api-client/model';
import { queryOptions, type QueryClient } from '@tanstack/react-query';
import { readOps } from '@/shared/api/ops-read';

const TEMPLATES = '/v1/ops/notification-templates';

export type TemplateFilter = Pick<ListOpsNotificationTemplatesParams, 'kind' | 'locale' | 'status'>;

export function templatesQuery(filter: TemplateFilter) {
  const query = { limit: 100, ...filter };
  return queryOptions({
    queryKey: apiKey(TEMPLATES, { query }),
    queryFn: ({ signal }) => readOps((ops) => ops.listOpsNotificationTemplates(query, { signal })),
    ...FRESHNESS.account,
  });
}

/** 검토·활성·폐기를 지금 상태로 정하므로 열 때마다 새로 묻는다 */
export const templateQuery = (templateId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/ops/notification-templates/{templateId}', { params: { templateId } }),
    queryFn: ({ signal }) => readOps((ops) => ops.getOpsNotificationTemplate(templateId, { signal })),
    ...FRESHNESS.decision,
  });

/** 템플릿 하나의 상태가 바뀌었다. 활성은 같은 종류의 앞 판까지 바꾸므로 목록도 함께 다시 읽는다 */
export async function templateChanged(client: QueryClient, templateId: string | null): Promise<void> {
  await Promise.all([
    client.invalidateQueries({ queryKey: apiKey(TEMPLATES) }),
    templateId ? client.invalidateQueries({ queryKey: templateQuery(templateId).queryKey }) : undefined,
  ]);
}
