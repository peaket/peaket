// SCR-066 팬 조회의 읽기·열람 호출(F-06-5). 화면은 이 파일로만 관제 API를 부른다.
// 정본: docs/api/openapi.yaml /v1/ops/fan-lookups, /v1/ops/fans/{accountId}(단건·unmaskings·orders·tickets·transfers·queue-entries·cases).
// 찾는 값은 본문으로만 보내고 주소·로그에 남기지 않는다(POST …-lookups, guidelines §9). 원문은 메모리에만 둔다.
import { ensureConsoleApi } from '@/shared/api';
import {
  caseOf,
  detailOf,
  lookupPlan,
  orderOf,
  pageOf,
  problemOf,
  problemText,
  queueEntryOf,
  summaryOf,
  ticketOf,
  transferOf,
  unmaskingOf,
  type FanCase,
  type FanDetail,
  type FanOrder,
  type FanQueueEntry,
  type FanSummary,
  type FanTicket,
  type FanTransfer,
  type FanUnmasking,
  type Page,
  type UnmaskField,
} from './fans';

export type ApiResult<T> =
  | { kind: 'done'; value: T }
  | { kind: 'problem'; status: number; type: string; message: string }
  | { kind: 'config' };

const failure = <T,>(e: unknown): ApiResult<T> => {
  const p = problemOf(e);
  return { kind: 'problem', status: p.status, type: p.type, message: problemText(p.status, p.type) };
};

export type SearchResult =
  | { kind: 'done'; value: FanSummary; via: string }
  | { kind: 'not-found'; via: string }
  | { kind: 'problem'; status: number; type: string; message: string }
  | { kind: 'config' };

/** 주문번호·예매번호·회원 코드 하나로 찾는다. 앞의 모양이 틀리면 다음 모양으로 한 번 더 시도한다 */
export async function searchFan(input: string): Promise<SearchResult> {
  const plan = lookupPlan(input);
  if (plan.length === 0) return { kind: 'not-found', via: '' };
  if (!ensureConsoleApi()) return { kind: 'config' };
  for (const step of plan) {
    try {
      const { createOpsFanLookup } = await import('@peaket/api-client/endpoints/ops');
      const r = await createOpsFanLookup(step.body);
      const found = summaryOf(r.data);
      if (!found) return { kind: 'problem', status: 0, type: '', message: '서버 응답에서 계정을 읽지 못했습니다. 다시 시도해 주세요' };
      return { kind: 'done', value: found, via: step.label };
    } catch (e) {
      const p = problemOf(e as never);
      // 404일 때만 다음 모양(예매번호)을 시도한다. 권한·한도·장애는 그대로 알린다
      if (p.status !== 404) return { kind: 'problem', status: p.status, type: p.type, message: problemText(p.status, p.type) };
    }
  }
  return { kind: 'not-found', via: plan[0]!.label };
}

export async function loadFan(accountId: string): Promise<ApiResult<FanDetail>> {
  if (!ensureConsoleApi()) return { kind: 'config' };
  try {
    const { getOpsFan } = await import('@peaket/api-client/endpoints/ops');
    const r = await getOpsFan(accountId);
    const detail = detailOf(r.data);
    if (!detail) return { kind: 'problem', status: 0, type: '', message: '서버 응답에서 계정을 읽지 못했습니다. 다시 시도해 주세요' };
    return { kind: 'done', value: detail };
  } catch (e) {
    return failure(e);
  }
}

/** 가린 값 열기. 성공 값은 화면 메모리에만 두고 브라우저 저장소에 쓰지 않는다 */
export async function revealFan(accountId: string, body: { fields: UnmaskField[]; reason: string; orderId?: string }): Promise<ApiResult<FanUnmasking>> {
  if (!ensureConsoleApi()) return { kind: 'config' };
  try {
    const { createOpsFanUnmasking } = await import('@peaket/api-client/endpoints/ops');
    const r = await createOpsFanUnmasking(accountId, body);
    const out = unmaskingOf(r.data);
    if (!out) return { kind: 'problem', status: 0, type: '', message: '서버 응답에서 열람 값을 읽지 못했습니다. 다시 시도해 주세요' };
    return { kind: 'done', value: out };
  } catch (e) {
    return failure(e);
  }
}

const pageQuery = (cursor?: string, limit = 50) => ({ ...(cursor ? { cursor } : {}), limit });

export async function loadOrders(accountId: string, cursor?: string, limit?: number): Promise<ApiResult<Page<FanOrder>>> {
  if (!ensureConsoleApi()) return { kind: 'config' };
  try {
    const { listOpsFanOrders } = await import('@peaket/api-client/endpoints/ops');
    const r = await listOpsFanOrders(accountId, pageQuery(cursor, limit));
    return { kind: 'done', value: pageOf(r.data, orderOf) };
  } catch (e) {
    return failure(e);
  }
}

export async function loadTickets(accountId: string, cursor?: string, limit?: number): Promise<ApiResult<Page<FanTicket>>> {
  if (!ensureConsoleApi()) return { kind: 'config' };
  try {
    const { listOpsFanTickets } = await import('@peaket/api-client/endpoints/ops');
    const r = await listOpsFanTickets(accountId, pageQuery(cursor, limit));
    return { kind: 'done', value: pageOf(r.data, ticketOf) };
  } catch (e) {
    return failure(e);
  }
}

export async function loadTransfers(accountId: string, cursor?: string, limit?: number): Promise<ApiResult<Page<FanTransfer>>> {
  if (!ensureConsoleApi()) return { kind: 'config' };
  try {
    const { listOpsFanTransfers } = await import('@peaket/api-client/endpoints/ops');
    const r = await listOpsFanTransfers(accountId, pageQuery(cursor, limit));
    return { kind: 'done', value: pageOf(r.data, transferOf) };
  } catch (e) {
    return failure(e);
  }
}

export async function loadQueueEntries(accountId: string, caseId: string, cursor?: string, limit?: number): Promise<ApiResult<Page<FanQueueEntry>>> {
  if (!ensureConsoleApi()) return { kind: 'config' };
  try {
    const { listOpsFanQueueEntries } = await import('@peaket/api-client/endpoints/ops');
    const r = await listOpsFanQueueEntries(accountId, { caseId, ...pageQuery(cursor, limit) });
    return { kind: 'done', value: pageOf(r.data, queueEntryOf) };
  } catch (e) {
    return failure(e);
  }
}

export async function loadCases(accountId: string, cursor?: string, limit?: number): Promise<ApiResult<Page<FanCase>>> {
  if (!ensureConsoleApi()) return { kind: 'config' };
  try {
    const { listOpsFanCases } = await import('@peaket/api-client/endpoints/ops');
    const r = await listOpsFanCases(accountId, pageQuery(cursor, limit));
    return { kind: 'done', value: pageOf(r.data, caseOf) };
  } catch (e) {
    return failure(e);
  }
}
