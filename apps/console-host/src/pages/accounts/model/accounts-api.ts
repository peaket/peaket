// SCR-064 읽기 경로: 관리 계정 목록·상세·권한 이력·파트너사 목록을 계약 API로 읽는다.
// 정본: docs/api/openapi.yaml listOpsAdminAccounts(커서·group 필수)·getOpsAdminAccount(ETag)·listOpsAdminAccountPermissionChanges.
// 계약의 목록에는 검색(q)이 없어 group·status·cursor·limit만 보낸다. 화면은 받은 쪽 끝에 닿으면 커서로 더 부른다.
import { ensureConsoleApi } from '@/shared/api';
import {
  accountProblem,
  etagFrom,
  mapAccountDetail,
  mapAccountPage,
  mapPermissionPage,
  mapPromoterOptions,
  type AccountDetail,
  type AccountGroup,
  type AccountPage,
  type AccountStatus,
  type PermissionChangePage,
  type PromoterOption,
} from './accounts';

export type ApiResult<T> =
  | { kind: 'done'; value: T }
  | { kind: 'problem'; status: number; type?: string; message: string }
  | { kind: 'config' };

const problemOf = (e: unknown): { status: number; type?: string } => {
  const p = (typeof e === 'object' && e !== null ? e : {}) as { status?: unknown; type?: unknown };
  return {
    status: typeof p.status === 'number' ? p.status : 0,
    ...(typeof p.type === 'string' ? { type: p.type } : {}),
  };
};

const failure = <T,>(e: unknown): ApiResult<T> => {
  const p = problemOf(e);
  return { kind: 'problem', ...p, message: accountProblem(p) };
};

export interface AccountListInput {
  group: AccountGroup;
  status?: AccountStatus;
  cursor?: string;
  limit?: number;
}

export async function loadAccounts(input: AccountListInput): Promise<ApiResult<AccountPage>> {
  if (!ensureConsoleApi()) return { kind: 'config' };
  try {
    const { listOpsAdminAccounts } = await import('@peaket/api-client/endpoints/ops');
    const r = await listOpsAdminAccounts({
      group: input.group,
      ...(input.status ? { status: input.status } : {}),
      ...(input.cursor ? { cursor: input.cursor } : {}),
      limit: input.limit ?? 50,
    });
    return { kind: 'done', value: mapAccountPage(r.data) };
  } catch (e) {
    return failure(e);
  }
}

export interface DetailResult {
  detail: AccountDetail;
  /** 역할 변경의 If-Match. 응답 ETag가 계약의 판(version)과 같은 값이다 */
  etag: string | null;
}

export async function loadAccountDetail(adminAccountId: string): Promise<ApiResult<DetailResult>> {
  if (!ensureConsoleApi()) return { kind: 'config' };
  try {
    const { getOpsAdminAccount } = await import('@peaket/api-client/endpoints/ops');
    const r = await getOpsAdminAccount(adminAccountId);
    const detail = mapAccountDetail(r.data);
    if (!detail) return { kind: 'problem', status: 0, message: '서버 응답에서 계정을 읽지 못했습니다. 목록을 새로 고쳐 주세요' };
    return { kind: 'done', value: { detail, etag: etagFrom(r.headers, detail.version) } };
  } catch (e) {
    return failure(e);
  }
}

export async function loadPermissionChanges(adminAccountId: string, cursor?: string, limit = 20): Promise<ApiResult<PermissionChangePage>> {
  if (!ensureConsoleApi()) return { kind: 'config' };
  try {
    const { listOpsAdminAccountPermissionChanges } = await import('@peaket/api-client/endpoints/ops');
    const r = await listOpsAdminAccountPermissionChanges(adminAccountId, {
      ...(cursor ? { cursor } : {}),
      limit,
    });
    return { kind: 'done', value: mapPermissionPage(r.data) };
  } catch (e) {
    return failure(e);
  }
}

/** 초대할 때 고를 파트너사. 실패해도 초대 자체를 막지 않고 화면이 직접 입력을 안내한다 */
export async function loadPromoterOptions(): Promise<ApiResult<PromoterOption[]>> {
  if (!ensureConsoleApi()) return { kind: 'config' };
  try {
    const { listOpsPromoters } = await import('@peaket/api-client/endpoints/ops');
    const r = await listOpsPromoters({ limit: 100 });
    return { kind: 'done', value: mapPromoterOptions(r.data) };
  } catch (e) {
    return failure(e);
  }
}
