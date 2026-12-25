// 대기실 공지 템플릿(GET /v1/ops/notice-templates). 공지 관리와 운영 명령 7의 문구 고르기가 같은 자료를 본다(docs/frontend.md §3.1.1).
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import type { ListOpsNoticeTemplatesParams } from '@peaket/api-client/model';
import { queryOptions, type QueryClient } from '@tanstack/react-query';
import { readOps } from './ops-read';

const TEMPLATES = '/v1/ops/notice-templates';

export function noticeTemplatesQuery(filter: Pick<ListOpsNoticeTemplatesParams, 'status'> = {}) {
  const query = { ...filter, limit: 100 };
  return queryOptions({
    queryKey: apiKey(TEMPLATES, { query }),
    queryFn: ({ signal }) => readOps((ops) => ops.listOpsNoticeTemplates(query, { signal })),
    ...FRESHNESS.account,
  });
}

/** 템플릿을 고치거나 승인했거나, 다른 사람이 먼저 고친 것을 알았다(412) */
export const noticeTemplatesChanged = (client: QueryClient): Promise<void> => client.invalidateQueries({ queryKey: apiKey(TEMPLATES) });
