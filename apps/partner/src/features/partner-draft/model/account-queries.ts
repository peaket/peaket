// 계정 임시저장의 읽기(docs/frontend.md §3.1.1). 다른 컴퓨터에서 바뀔 수 있어 열 때마다 다시 읽는다.
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import { queryOptions } from '@tanstack/react-query';
import { getAccountDraft, getAccountDraftImage, listAccountDrafts } from '../lib/account-api.ts';

export const accountDraftsQuery = queryOptions({
  queryKey: apiKey('/v1/partner/drafts'),
  queryFn: ({ signal }) => listAccountDrafts(signal),
  ...FRESHNESS.decision,
});

/** 초안 하나. 없으면 null이다. 좌석이 수만 개일 수 있어 앞 값과 견주지 않고, 다 쓰면 캐시에 남기지 않는다 */
export const accountDraftQuery = (draftId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/partner/drafts/{draftId}', { params: { draftId } }),
    queryFn: () => getAccountDraft(draftId),
    ...FRESHNESS.decision,
    structuralSharing: false,
    gcTime: 0,
  });

/** 초안에 담긴 이미지의 보기 */
export const accountDraftImageQuery = (draftId: string, imageKey: string) =>
  queryOptions({
    queryKey: apiKey('/v1/partner/drafts/{draftId}/images/{imageKey}', { params: { draftId, imageKey } }),
    queryFn: ({ signal }) => getAccountDraftImage(draftId, imageKey, signal),
    ...FRESHNESS.account,
    structuralSharing: false,
  });
