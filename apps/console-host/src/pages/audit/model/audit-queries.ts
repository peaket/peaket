// SCR-031 감사 화면이 읽는 명령 원장·지난 경보·내려받기 기록의 질의(docs/frontend.md §3.1.1). 방금 낸 명령이 빠져 보이지 않게 열 때마다 새로 묻는다. 체크포인트는 shared/api/audit-checkpoints-query.ts다.
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query';
import { cursorParam, nextCursorOf, readOps } from '@/shared/api/ops-read';
import { auditRowsOf, type AuditRow, type RawAuditCommand } from './audit';
import { periodSpanOf, type AuditFilterValue } from './audit-filter';
import { downloadRowsOf } from './download-records';
import { ledgerConditionsOf, ledgerRowsOf, type LedgerFilter } from './ledger';

/** 이어 받은 쪽들을 한 목록으로. 쪽 사이에 새 명령이 끼어 같은 줄이 두 번 와도 한 번만 보인다 */
function rowsOf(pages: readonly { items?: readonly unknown[] }[]): AuditRow[] {
  const byId = new Map<string, AuditRow>();
  for (const row of auditRowsOf(pages.flatMap((p) => p.items ?? []) as RawAuditCommand[])) if (!byId.has(row.commandId)) byId.set(row.commandId, row);
  return [...byId.values()];
}

export function auditCommandsQuery(eventId: string | null) {
  const query = { limit: 100, ...(eventId ? { eventId } : {}) };
  return infiniteQueryOptions({
    queryKey: [...apiKey('/v1/ops/commands', { query }), 'pages'],
    queryFn: ({ pageParam, signal }) => readOps((ops) => ops.listOpsCommands({ ...query, ...cursorParam(pageParam) }, { signal })),
    initialPageParam: null as string | null,
    getNextPageParam: nextCursorOf,
    select: ({ pages }) => rowsOf(pages),
    ...FRESHNESS.decision,
  });
}

export const auditCommandQuery = (commandId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/ops/commands/{commandId}', { params: { commandId } }),
    queryFn: ({ signal }) => readOps((ops) => ops.getOpsCommand(commandId, { signal })),
    ...FRESHNESS.decision,
  });

/** 서버가 한 번에 주는 지난 경보의 기간(openapi listOpsAlertRecords) */
export const ALERT_PERIOD_MAX_MS = 31 * 24 * 60 * 60_000;

/** 고른 기간에 걸려 있던 경보. 기간은 '최근 24시간'처럼 지금부터 거꾸로 세므로, 언제부터인지는 물을 때마다 정한다 */
export function alertHistoryQuery(eventId: string | null, period: AuditFilterValue['period']) {
  const scope = eventId ? { eventId } : {};
  return queryOptions({
    queryKey: [...apiKey('/v1/ops/alert-records', { query: scope }), period],
    queryFn: ({ signal }) => {
      const nowMs = Date.now();
      const from = new Date(nowMs - Math.min(periodSpanOf(period) ?? ALERT_PERIOD_MAX_MS, ALERT_PERIOD_MAX_MS)).toISOString();
      return readOps((ops) => ops.listOpsAlertRecords({ ...scope, from, to: new Date(nowMs).toISOString() }, { signal }));
    },
    ...FRESHNESS.decision,
  });
}

export function downloadRecordsQuery(eventId: string | null) {
  const query = { limit: 50, ...(eventId ? { eventId } : {}) };
  return infiniteQueryOptions({
    queryKey: [...apiKey('/v1/ops/download-records', { query }), 'pages'],
    queryFn: ({ pageParam, signal }) => readOps((ops) => ops.listOpsDownloadRecords({ ...query, ...cursorParam(pageParam) }, { signal })),
    initialPageParam: null as string | null,
    getNextPageParam: nextCursorOf,
    select: ({ pages }) => downloadRowsOf(pages.flatMap((p) => p.items)),
    ...FRESHNESS.decision,
  });
}

/** 감사 원장의 모든 기록. 한 번에 볼 수 있는 기간을 넘으면 묻지 않는다(부르는 쪽이 enabled로 막는다) */
export function auditLedgerQuery(filter: LedgerFilter) {
  const query = { limit: 50, ...ledgerConditionsOf(filter) };
  return infiniteQueryOptions({
    queryKey: [...apiKey('/v1/ops/audit-records', { query }), 'pages'],
    queryFn: ({ pageParam, signal }) => readOps((ops) => ops.listOpsAuditRecords({ ...query, ...cursorParam(pageParam) }, { signal })),
    initialPageParam: null as string | null,
    getNextPageParam: nextCursorOf,
    select: ({ pages }) => ledgerRowsOf(pages.flatMap((p) => p.items)),
    ...FRESHNESS.decision,
  });
}

/** 주문 하나가 겪은 일. 찾은 번호가 없으면 부르는 쪽이 enabled로 막는다 */
export const orderTrailQuery = (orderRef: string) =>
  queryOptions({
    queryKey: apiKey('/v1/ops/order-trails/{orderRef}', { params: { orderRef } }),
    queryFn: ({ signal }) => readOps((ops) => ops.getOpsOrderTrail(orderRef, { signal })),
    ...FRESHNESS.decision,
  });
