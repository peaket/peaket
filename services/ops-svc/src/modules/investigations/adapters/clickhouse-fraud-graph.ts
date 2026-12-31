// F-04-15-graph-source ClickHouse `inv` 어댑터(SCR-071, LCH-310).
// 정본: docs/features/forensic-replay.md §6.7.1·§6.7.8·§7.2, docs/api/openapi.yaml FraudCaseGraph,
// data/clickhouse/inv/0001_inv_tables.sql, docs/data.md fraud_graph_node, ADR-0171.
// - A(inv_request)에서 계정·IP·ASN 점과 계정→IP·계정→ASN 선을, B(inv_link)에서 기기·연락처·결제 수단 점과
//   IDENTITY_CONFLICT 선을 읽는다. PID·ACCOUNT·ja4·pid·journey_id는 점·선으로 내지 않는다.
// - 기존 IP 점의 원문 IP는 source_request_id로 inv_request에서만 확인해 같은 IP면 그 ID를 재사용한다.
// - IP 원문 열기는 표의 source_request_id → inv_request → (필요하면) 같은 IP의 활성 계정 요청 순서다.
//   요청 행·대체 행을 찾지 못하면 부분 응답 없이 FraudGraphExpiredError(410)다.
import { randomUUID } from 'node:crypto';
import {
  FraudGraphExpiredError,
  FraudGraphUnavailableError,
  graphViewOf,
  planFraudGraph,
  type FraudGraphPlan,
  type FraudGraphScope,
  type GraphLinkRow,
  type GraphRequestRow,
  type GraphNodeRecord,
} from '../domain/fraud-graph.js';
import type { FraudGraphNodeStore, FraudGraphSource, FraudGraphView } from '../domain/ports.js';

/** `inv-forensics` ClickHouseReader와 같은 고정 문장 읽기 포트. 시험은 가짜를 넣는다 */
export interface ClickHouseGraphRows {
  rows<T = Record<string, unknown>>(sql: string, params?: Readonly<Record<string, string>>): Promise<T[]>;
}

export interface ClickHouseFraudGraphDeps {
  readonly reader: ClickHouseGraphRows;
  readonly nodeStore: FraudGraphNodeStore;
  /** 무작위 UUIDv4. 시험이 고정값을 넣는다 */
  readonly newId?: () => string;
}

const placeholders = (prefix: string, count: number): string => Array.from({ length: count }, (_, n) => `{${prefix}${n}:String}`).join(', ');

const paramsOf = (eventId: string, accounts: readonly string[]): Record<string, string> => {
  const params: Record<string, string> = { eventId };
  accounts.forEach((account, n) => {
    params[`a${n}`] = account;
  });
  return params;
};

/** 원래 IP를 없앤 회차는 줄인 표에서 바꾼 값을 읽는다 */
interface RequestSource {
  readonly table: string;
  readonly ip: string;
}
const sourceOf = (scope: FraudGraphScope): RequestSource =>
  scope.ipRemoved ? { table: 'inv.inv_request_reduced', ip: 'ip_ref' } : { table: 'inv.inv_request', ip: 'IPv6NumToString(ip)' };

const requestSql = (source: RequestSource, accounts: readonly string[]): string =>
  `SELECT account_id,
          ${source.ip} AS ip,
          asn,
          min(request_id) AS source_request_id,
          toUnixTimestamp64Milli(min(ts)) AS first_seen_at_ms,
          toUnixTimestamp64Milli(max(ts)) AS last_seen_at_ms,
          count() AS n
     FROM ${source.table} FINAL
    WHERE event_id = {eventId:String}
      AND account_id IN (${placeholders('a', accounts.length)})
    GROUP BY account_id, ip, asn
    ORDER BY account_id, ip, asn`;

const linkSql = (accounts: readonly string[]): string =>
  `SELECT kind, value, account_id,
          toUnixTimestamp64Milli(min(first_seen_at)) AS first_seen_at_ms,
          toUnixTimestamp64Milli(max(last_seen_at)) AS last_seen_at_ms,
          count() AS n
     FROM inv.inv_link FINAL
    WHERE event_id = {eventId:String}
      AND account_id IN (${placeholders('a', accounts.length)})
      AND kind IN ('PID', 'ACCOUNT', 'DEVICE', 'CONTACT', 'PAYMENT_METHOD', 'IDENTITY_CONFLICT')
    GROUP BY kind, value, account_id
    ORDER BY kind, value, account_id`;

const existingIpSql = (source: RequestSource, count: number): string =>
  `SELECT request_id, ${source.ip} AS ip
     FROM ${source.table} FINAL
    WHERE event_id = {eventId:String}
      AND request_id IN (${placeholders('r', count)})`;

const revealSql = (count: number): string =>
  `SELECT request_id, account_id, IPv6NumToString(ip) AS ip
     FROM inv.inv_request FINAL
    WHERE event_id = {eventId:String}
      AND request_id IN (${placeholders('r', count)})`;

const replacementSql = (accounts: readonly string[]): string =>
  `SELECT IPv6NumToString(r.ip) AS ip
     FROM inv.inv_request AS r FINAL
    WHERE r.event_id = {eventId:String}
      AND r.account_id IN (${placeholders('a', accounts.length)})
      AND IPv6NumToString(r.ip) = {ip:String}
    LIMIT 1`;

/** ClickHouse IPv6 칸은 IPv4-mapped를 `::ffff:a.b.c.d`로 읊는다. 응답은 IPv4를 풀어서 낸다 */
const unmapIp = (ip: string): string => {
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(ip);
  return mapped ? mapped[1]! : ip;
};

const number = (value: unknown): number => Number(value);
const text = (value: unknown): string => (typeof value === 'string' ? value : '');

const requestRowOf = (r: Record<string, unknown>): GraphRequestRow => ({
  account_id: text(r.account_id),
  ip: text(r.ip),
  asn: number(r.asn),
  source_request_id: text(r.source_request_id),
  first_seen_at_ms: number(r.first_seen_at_ms),
  last_seen_at_ms: number(r.last_seen_at_ms),
  n: number(r.n),
});

const linkRowOf = (r: Record<string, unknown>): GraphLinkRow => ({
  kind: text(r.kind),
  value: text(r.value),
  account_id: text(r.account_id),
  first_seen_at_ms: number(r.first_seen_at_ms),
  last_seen_at_ms: number(r.last_seen_at_ms),
  n: number(r.n),
});

export class ClickHouseFraudGraph implements FraudGraphSource {
  readonly #reader: ClickHouseGraphRows;
  readonly #nodeStore: FraudGraphNodeStore;
  readonly #newId: () => string;

  constructor(deps: ClickHouseFraudGraphDeps) {
    this.#reader = deps.reader;
    this.#nodeStore = deps.nodeStore;
    this.#newId = deps.newId ?? randomUUID;
  }

  async graph(scope: FraudGraphScope): Promise<FraudGraphView> {
    const accounts = [...new Set(scope.accountIds.filter((a) => a !== ''))];
    // 빼지 않은 계정이 없으면 원천을 읽지 않고 빈 그래프다(계획 §3.1)
    if (accounts.length === 0) return { nodes: [], edges: [], truncated: false };
    const params = paramsOf(scope.eventId, accounts);
    const requests = (await this.#reader.rows<Record<string, unknown>>(requestSql(sourceOf(scope), accounts), params)).map(requestRowOf);
    const links = (await this.#reader.rows<Record<string, unknown>>(linkSql(accounts), params)).map(linkRowOf);
    const existing = await this.#nodeStore.list(scope.caseId);
    const existingIpByNode = await this.#existingIps(scope, existing);
    let plan: FraudGraphPlan;
    try {
      plan = planFraudGraph({ scope, requests, links, existing, existingIpByNode, newId: this.#newId });
    } catch {
      throw new FraudGraphUnavailableError();
    }
    if (plan.nodes.length > 0) await this.#nodeStore.sync(scope.caseId, plan.nodes);
    // 경쟁한 다른 호출이 먼저 넣은 행이 있으면 저장된 ID를 다시 읽어 그쪽 ID를 쓴다(§3.4)
    const stored = await this.#nodeStore.list(scope.caseId);
    const nodes = this.#canonicalNodes(plan.nodes, stored);
    return graphViewOf({ nodes, edges: plan.edges, truncated: plan.truncated, scope });
  }

  async revealIps(scope: FraudGraphScope, nodeIds: readonly string[]): Promise<readonly { nodeId: string; ip: string }[]> {
    if (scope.ipRemoved) throw new FraudGraphExpiredError();
    const wanted = [...new Set(nodeIds)];
    const records = await this.#nodeStore.listIps(scope.caseId, wanted);
    if (records.length !== wanted.length) throw new FraudGraphExpiredError();
    const requestIds = [...new Set(records.map((r) => r.sourceRequestId).filter((id): id is string => typeof id === 'string' && id !== ''))];
    if (requestIds.length === 0) throw new FraudGraphExpiredError();
    const params: Record<string, string> = { eventId: scope.eventId };
    requestIds.forEach((id, n) => {
      params[`r${n}`] = id;
    });
    const rows = (await this.#reader.rows<Record<string, unknown>>(revealSql(requestIds.length), params)).map((r) => ({
      requestId: text(r.request_id),
      accountId: text(r.account_id),
      ip: text(r.ip),
    }));
    const byRequest = new Map(rows.map((r) => [r.requestId, r]));
    const accounts = scope.accountIds.filter((a) => a !== '');
    if (accounts.length === 0) throw new FraudGraphExpiredError();
    const active = new Set(accounts);
    const byNode = new Map<string, (typeof records)[number]>(records.map((r) => [r.nodeId, r]));
    const items: { nodeId: string; ip: string }[] = [];
    for (const nodeId of wanted) {
      const record = byNode.get(nodeId);
      if (!record) throw new FraudGraphExpiredError();
      const source = record.sourceRequestId === null ? undefined : byRequest.get(record.sourceRequestId);
      if (!source) throw new FraudGraphExpiredError();
      if (source.accountId !== '' && active.has(source.accountId)) {
        items.push({ nodeId, ip: unmapIp(source.ip) });
        continue;
      }
      // 대표 요청의 계정이 지금 사건 계정이 아니면 같은 IP를 쓴 활성 계정 요청으로 다시 찾는다(§3.6)
      const fallback = await this.#reader.rows<Record<string, unknown>>(replacementSql(accounts), { ...paramsOf(scope.eventId, accounts), ip: source.ip });
      const found = fallback[0];
      if (!found) throw new FraudGraphExpiredError();
      items.push({ nodeId, ip: unmapIp(text(found.ip)) });
    }
    return items;
  }

  async #existingIps(scope: FraudGraphScope, existing: readonly GraphNodeRecord[]): Promise<ReadonlyMap<string, string>> {
    const records = existing.filter((r) => r.kind === 'IP' && typeof r.sourceRequestId === 'string' && r.sourceRequestId !== '');
    const out = new Map<string, string>();
    if (records.length === 0) return out;
    const params: Record<string, string> = { eventId: scope.eventId };
    records.forEach((r, n) => {
      params[`r${n}`] = r.sourceRequestId!;
    });
    const rows = await this.#reader.rows<Record<string, unknown>>(existingIpSql(sourceOf(scope), records.length), params);
    const ipByRequest = new Map(rows.map((r) => [text(r.request_id), text(r.ip)]));
    for (const record of records) {
      const ip = ipByRequest.get(record.sourceRequestId!);
      // 요청 행이 파기된 옛 IP 점은 다시 실리지 않는다(현재 원문 IP를 모르므로 새 점으로 만든다)
      if (ip !== undefined && ip !== '') out.set(record.nodeId, ip);
    }
    return out;
  }

  #canonicalNodes(nodes: FraudGraphPlan['nodes'], stored: readonly GraphNodeRecord[]): FraudGraphPlan['nodes'] {
    const byKindValue = new Map<string, string>();
    const ipByRequest = new Map<string, string>();
    for (const record of stored) {
      if (record.kind === 'IP') {
        if (record.sourceRequestId !== null) ipByRequest.set(record.sourceRequestId, record.nodeId);
      } else {
        byKindValue.set(`${record.kind}:${record.refValue}`, record.nodeId);
      }
    }
    return nodes.map((node) => {
      const canonical = node.kind === 'IP' ? ipByRequest.get(node.sourceRequestId ?? '') : byKindValue.get(`${node.kind}:${node.refValue}`);
      return canonical === undefined ? node : { ...node, nodeId: canonical };
    });
  }
}
