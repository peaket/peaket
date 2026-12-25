// SCR-064 읽기 경로: 관리 계정 목록·상세·권한 이력의 질의(docs/frontend.md §3.1.1).
// 정본: docs/api/openapi.yaml listOpsAdminAccounts(커서·group 필수)·getOpsAdminAccount(ETag)·listOpsAdminAccountPermissionChanges.
// 계약의 목록에는 검색(q)이 없어 group·status·cursor·limit만 보낸다. 화면은 받은 쪽 끝에 닿으면 커서로 더 부른다.
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import type { AdminAccountPage, AdminPermissionChangePage } from '@peaket/api-client/model';
import { infiniteQueryOptions, queryOptions, type InfiniteData, type QueryClient } from '@tanstack/react-query';
import { cursorParam, failureOf, nextCursorOf, readOps } from '@/shared/api/ops-read';
import { accountProblem, etagFrom, mapAccountDetail, mapAccountPage, mapPermissionPage, type AccountDetail, type AccountGroup, type AccountRow, type AccountStatus, type PermissionChange } from './accounts';

const ACCOUNTS = '/v1/ops/admin-accounts';

/** 이어 받은 쪽들을 한 목록으로. 쪽 사이에 줄이 밀려 같은 계정이 두 번 와도 한 번만 보인다 */
function rowsOf({ pages }: InfiniteData<AdminAccountPage>): AccountRow[] {
  const byId = new Map<string, AccountRow>();
  for (const row of pages.flatMap((page) => mapAccountPage(page).items)) if (!byId.has(row.adminAccountId)) byId.set(row.adminAccountId, row);
  return [...byId.values()];
}

export function accountListQuery({ group, status }: { group: AccountGroup; status?: AccountStatus }) {
  const query = { group, ...(status ? { status } : {}), limit: 50 };
  return infiniteQueryOptions({
    queryKey: [...apiKey(ACCOUNTS, { query }), 'pages'],
    queryFn: ({ pageParam, signal }) => readOps((ops) => ops.listOpsAdminAccounts({ ...query, ...cursorParam(pageParam) }, { signal })),
    initialPageParam: null as string | null,
    getNextPageParam: nextCursorOf,
    select: rowsOf,
    ...FRESHNESS.account,
  });
}

export interface DetailResult {
  detail: AccountDetail;
  /** 역할 변경의 If-Match. 응답 ETag가 계약의 판(version)과 같은 값이다 */
  etag: string | null;
}

/** 역할 변경의 If-Match 판을 여기서 읽으므로 계정을 고를 때마다 새로 묻는다 */
export const accountDetailQuery = (adminAccountId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/ops/admin-accounts/{adminAccountId}', { params: { adminAccountId } }),
    queryFn: ({ signal }) =>
      readOps(async (ops): Promise<{ data: DetailResult }> => {
        const r = await ops.getOpsAdminAccount(adminAccountId, { signal });
        const detail = mapAccountDetail(r.data);
        if (!detail) throw Object.assign(new Error('계정 상세 답의 모양이 다르다'), { status: 0, type: 'invalid-account' });
        return { data: { detail, etag: etagFrom(r.headers, detail.version) } };
      }),
    ...FRESHNESS.decision,
  });

const changesOf = ({ pages }: InfiniteData<AdminPermissionChangePage>): PermissionChange[] => pages.flatMap((page) => mapPermissionPage(page).items);

export const permissionChangesQuery = (adminAccountId: string) =>
  infiniteQueryOptions({
    queryKey: [...apiKey('/v1/ops/admin-accounts/{adminAccountId}/permission-changes', { params: { adminAccountId }, query: { limit: 20 } }), 'pages'],
    queryFn: ({ pageParam, signal }) => readOps((ops) => ops.listOpsAdminAccountPermissionChanges(adminAccountId, { ...cursorParam(pageParam), limit: 20 }, { signal })),
    initialPageParam: null as string | null,
    getNextPageParam: nextCursorOf,
    select: changesOf,
    ...FRESHNESS.account,
  });

/** 계정 하나의 상세와 권한 이력이 바뀌었거나, 다른 사람이 먼저 바꾼 것을 알았다(409·412) */
export async function accountChanged(client: QueryClient, adminAccountId: string): Promise<void> {
  const params = { adminAccountId };
  await Promise.all([
    client.invalidateQueries({ queryKey: apiKey('/v1/ops/admin-accounts/{adminAccountId}', { params }) }),
    client.invalidateQueries({ queryKey: apiKey('/v1/ops/admin-accounts/{adminAccountId}/permission-changes', { params }) }),
  ]);
}

/** 목록에 보이는 칸(역할·상태·지정)이 바뀌었거나 계정이 늘었다 */
export const accountListChanged = (client: QueryClient): Promise<void> => client.invalidateQueries({ queryKey: apiKey(ACCOUNTS) });

export const accountProblemText = (e: unknown): string => accountProblem(failureOf(e));
