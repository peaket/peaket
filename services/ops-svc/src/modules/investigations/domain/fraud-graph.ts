// F-04-15-graph-source 연결 그래프의 순수 계산(LCH-310, SCR-071).
// 정본: docs/features/forensic-replay.md §6.7.1·§6.7.8·§7.2, docs/api/openapi.yaml FraudCaseGraph·FraudLinkKind,
// docs/data.md fraud_graph_node, ADR-0171. 시계·난수를 직접 쓰지 않고 newId는 부른 쪽이 준다.
// - 점은 계정 ID·가명 8글자·가린 IP·ASN 숫자만 싣고 원문 IP·JA4·PID·여정 ID는 싣지 않는다.
// - 노드 ID는 값에서 계산하지 않는다. 같은 사건·같은 값은 저장된 ID를 재사용하고 새 점만 newId를 부른다.
// - 정렬은 무작위 nodeId가 아니라 종류·라벨·내부 값 순이라 같은 원천이면 응답 순서가 같다.
import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import type { FraudGraphEdge, FraudGraphNode, FraudGraphView } from './ports.js';

/** 한 응답의 점 상한(forensic-replay.md §7.2 [가정]) */
export const GRAPH_NODE_LIMIT = 2_000;
/** 한 응답의 선 상한(forensic-replay.md §7.2 [가정]) */
export const GRAPH_EDGE_LIMIT = 10_000;
/** IP 원문 열람의 계정·UTC 하루 상한(authz-matrix.md §4.3 5 [가정]) */
export const GRAPH_IP_REVEAL_DAILY_LIMIT = 200;
/** ASN은 ClickHouse UInt32다 */
const ASN_MAX = 4_294_967_295;

/** 사건 범위. accountIds는 빼지 않은 계정만이며 중복이 없다 */
export interface FraudGraphScope {
  readonly caseId: string;
  readonly eventId: string;
  readonly accountIds: readonly string[];
  /** 원래 IP를 없앤 회차인가. 그러면 IP 점은 같은 IP인지만 가르고 원래 값은 열 수 없다(ADR-0700) */
  readonly ipRemoved?: boolean;
}

/** fraud_graph_node 한 행. IP는 refValue가 비고 대표 요청 ID가 있으며 그 밖은 그 반대다 */
export interface GraphNodeRecord {
  readonly caseId: string;
  readonly nodeId: string;
  readonly kind: FraudGraphNode['kind'];
  readonly refValue: string;
  readonly sourceRequestId: string | null;
}

/** §3.2 A 조회 행. source_request_id는 그 묶음의 min(request_id)다 */
export interface GraphRequestRow {
  readonly account_id: string;
  readonly ip: string;
  readonly asn: number;
  readonly source_request_id: string;
  readonly first_seen_at_ms: number;
  readonly last_seen_at_ms: number;
  readonly n: number;
}

/** §3.2 B 조회 행. first/last는 그 묶음의 min(first_seen_at)·max(last_seen_at)다 */
export interface GraphLinkRow {
  readonly kind: string;
  readonly value: string;
  readonly account_id: string;
  readonly first_seen_at_ms: number;
  readonly last_seen_at_ms: number;
  readonly n: number;
}

/** 응답에 실릴 점. 저장소에는 GraphNodeRecord 부분만 쓰고 internalKey·label·inCluster는 화면용이다 */
export interface PlannedGraphNode extends GraphNodeRecord {
  readonly internalKey: string;
  readonly label: string;
  readonly inCluster: boolean;
}

/** 자르기 전 후보를 정렬해 둔 선. from/to는 저장된 nodeId가 아니라 내부 키다. IDENTITY_CONFLICT는 계정 사이 선이다 */
export type FraudGraphEdgeKind = FraudGraphNode['kind'] | 'IDENTITY_CONFLICT';
export interface PlannedGraphEdge {
  readonly kind: FraudGraphEdgeKind;
  readonly fromKey: string;
  readonly toKey: string;
  readonly firstSeenAtMs: number;
  readonly lastSeenAtMs: number;
  readonly count: number;
}

export interface FraudGraphPlan {
  /** 응답에 실릴 점만(2,000 상한). 잘린 점은 다음 호출에서 다시 계산한다 */
  readonly nodes: readonly PlannedGraphNode[];
  readonly edges: readonly PlannedGraphEdge[];
  readonly truncated: boolean;
}

/** 원천을 읽지 못했다. 응답·로그·감사에 원문 오류·URL·비밀번호를 싣지 않는다(503 dependency-unavailable) */
export class FraudGraphUnavailableError extends Error {
  constructor(_detail?: unknown) {
    super('연결 그래프 원천을 읽지 못했습니다');
    this.name = 'FraudGraphUnavailableError';
  }
}

/** IP 원문을 열 수 없다(보존 지남·대표 요청 파기·그 사건 IP 점 아님). 부분 응답을 내지 않는다(410) */
export class FraudGraphExpiredError extends Error {
  constructor(_detail?: unknown) {
    super('연결 그래프 원천 보존 기간이 끝났습니다');
    this.name = 'FraudGraphExpiredError';
  }
}

const octetsOf = (value: string): string[] | null => {
  const parts = value.split('.');
  if (parts.length !== 4) return null;
  const out: string[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n > 255) return null;
    out.push(String(n));
  }
  return out;
};

const groupsOf = (ip: string): string[] | null => {
  if (isIP(ip) !== 6) return null;
  const zone = ip.split('%')[0] ?? ip;
  const halves = zone.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - left.length - right.length;
  if (missing < 0) return null;
  const all = [...left, ...Array.from({ length: missing }, () => '0'), ...right];
  if (all.length !== 8) return null;
  if (all.some((g) => !/^[0-9a-f]{1,4}$/i.test(g))) return null;
  return all.map((g) => g.toLowerCase().replace(/^0+(?=.)/, ''));
};

/**
 * IP 표시를 가린다: IPv4는 /24, IPv6는 /48이고 IPv4-mapped(`::ffff:a.b.c.d`)는 먼저 IPv4로 푼다.
 * 읽을 수 없는 값은 원문을 돌려주지 않고 `unknown`이다(§2 2·3.3).
 */
export function maskGraphIp(ip: string): string {
  const trimmed = ip.trim();
  if (trimmed === '') return 'unknown';
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(trimmed);
  const v4 = octetsOf(mapped ? mapped[1]! : trimmed);
  if (v4) return `${v4[0]}.${v4[1]}.${v4[2]}.0/24`;
  const groups = groupsOf(trimmed);
  if (!groups) return 'unknown';
  return `${groups.slice(0, 3).join(':')}::/48`;
}

const pseudonymHash = (value: string): string => createHash('sha256').update(value, 'utf8').digest('base64url');

/**
 * 가명 8글자. `k1.<base64url>` 꼴은 첫 '.' 뒤부터 8글자를 그대로 쓰고, 그 밖의 값은
 * 값에서 되돌릴 수 없는 SHA-256(base64url) 앞 8글자를 쓴다(§2 3).
 */
export function graphPseudonym(value: string): string {
  const dot = value.indexOf('.');
  if (dot >= 0) {
    const tail = value.slice(dot + 1);
    if (tail.length >= 8) return tail.slice(0, 8);
    return `${tail}${pseudonymHash(value)}`.slice(0, 8);
  }
  return pseudonymHash(value).slice(0, 8);
}

interface NodeCandidate {
  readonly key: string;
  readonly kind: FraudGraphNode['kind'];
  readonly label: string;
  readonly refValue: string;
  readonly sourceRequestId: string | null;
  readonly inCluster: boolean;
}

/** 원래 IP가 없는 점의 이름. 바꾼 값의 앞부분으로 점끼리만 구분한다 */
const removedIpLabel = (ref: string): string => `주소 ${ref.slice(0, 6)}`;

const KIND_ORDER: Record<FraudGraphEdgeKind, number> = { ACCOUNT: 0, IP: 1, ASN: 2, DEVICE: 3, CONTACT: 4, PAYMENT_METHOD: 5, IDENTITY_CONFLICT: 6 };

const compareNodes = (a: NodeCandidate, b: NodeCandidate): number => {
  const kind = KIND_ORDER[a.kind] - KIND_ORDER[b.kind];
  if (kind !== 0) return kind;
  // 활성 사건 계정 ACCOUNT가 사건 밖 계정보다 먼저 온다(§2 4)
  if (a.kind === 'ACCOUNT' && a.inCluster !== b.inCluster) return a.inCluster ? -1 : 1;
  if (a.label !== b.label) return a.label < b.label ? -1 : 1;
  if (a.key !== b.key) return a.key < b.key ? -1 : 1;
  return 0;
};

const compareEdges = (a: PlannedGraphEdge, b: PlannedGraphEdge): number => {
  const kind = KIND_ORDER[a.kind] - KIND_ORDER[b.kind];
  if (kind !== 0) return kind;
  if (a.fromKey !== b.fromKey) return a.fromKey < b.fromKey ? -1 : 1;
  if (a.toKey !== b.toKey) return a.toKey < b.toKey ? -1 : 1;
  return 0;
};

const countOf = (value: unknown): number => {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : 1;
};

const finiteOf = (value: unknown): number | null => {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

/** 행에서 모은 점·선 후보. 같은 키는 하나로 합친다 */
function createCandidates(scopeAccounts: ReadonlySet<string>) {
  const candidates = new Map<string, NodeCandidate>();
  const edgeCandidates = new Map<string, PlannedGraphEdge>();

  const addNode = (kind: FraudGraphNode['kind'], keyValue: string, label: string, refValue: string, sourceRequestId: string | null): void => {
    const key = `${kind}:${keyValue}`;
    const current = candidates.get(key);
    if (!current) {
      candidates.set(key, { key, kind, label, refValue, sourceRequestId, inCluster: kind === 'ACCOUNT' && scopeAccounts.has(refValue) });
      return;
    }
    // 같은 IP의 대표 요청은 모든 행의 min(request_id)다(§3.2 A)
    if (kind === 'IP' && sourceRequestId !== null && (current.sourceRequestId === null || sourceRequestId < current.sourceRequestId)) {
      candidates.set(key, { ...current, sourceRequestId });
    }
  };

  const addEdge = (kind: FraudGraphEdgeKind, fromKey: string, toKey: string, firstSeenAtMs: number, lastSeenAtMs: number, count: number): void => {
    const key = `${kind}|${fromKey}|${toKey}`;
    const current = edgeCandidates.get(key);
    if (!current) {
      edgeCandidates.set(key, { kind, fromKey, toKey, firstSeenAtMs, lastSeenAtMs, count });
      return;
    }
    edgeCandidates.set(key, {
      ...current,
      firstSeenAtMs: Math.min(current.firstSeenAtMs, firstSeenAtMs),
      lastSeenAtMs: Math.max(current.lastSeenAtMs, lastSeenAtMs),
      count: current.count + count,
    });
  };

  return { scopeAccounts, candidates, edgeCandidates, addNode, addEdge };
}

type CandidateGraph = ReturnType<typeof createCandidates>;

/** 요청 행 하나에서 ACCOUNT·IP·ASN 점과 계정→IP·계정→ASN 선 */
function addRequestRow(graph: CandidateGraph, row: GraphRequestRow, ipRemoved: boolean): void {
  const accountId = typeof row.account_id === 'string' ? row.account_id : '';
  if (accountId === '' || !graph.scopeAccounts.has(accountId)) return;
  const rawIp = typeof row.ip === 'string' ? row.ip : '';
  const ipLabel = ipRemoved ? removedIpLabel(rawIp) : maskGraphIp(rawIp);
  if (rawIp === '' || ipLabel === 'unknown') return;
  const asn = Number(row.asn);
  if (!Number.isInteger(asn) || asn < 0 || asn > ASN_MAX) return;
  const firstSeenAtMs = finiteOf(row.first_seen_at_ms);
  const lastSeenAtMs = finiteOf(row.last_seen_at_ms);
  if (firstSeenAtMs === null || lastSeenAtMs === null) return;
  const sourceRequestId = typeof row.source_request_id === 'string' ? row.source_request_id : '';
  if (sourceRequestId === '') return;
  const count = countOf(row.n);
  const accountKey = `ACCOUNT:${accountId}`;
  const ipKey = `IP:${rawIp}`;
  graph.addNode('ACCOUNT', accountId, accountId, accountId, null);
  graph.addNode('IP', rawIp, ipLabel, '', sourceRequestId);
  graph.addEdge('IP', accountKey, ipKey, firstSeenAtMs, lastSeenAtMs, count);
  if (asn > 0) {
    graph.addNode('ASN', String(asn), String(asn), String(asn), null);
    graph.addEdge('ASN', accountKey, `ASN:${asn}`, firstSeenAtMs, lastSeenAtMs, count);
  }
}

/** 연결 행 하나에서 DEVICE·CONTACT·PAYMENT_METHOD 점과 계정 충돌 선. PID·ACCOUNT는 점·선으로 내지 않는다 */
function addLinkRow(graph: CandidateGraph, row: GraphLinkRow): void {
  const accountId = typeof row.account_id === 'string' ? row.account_id : '';
  if (accountId === '' || !graph.scopeAccounts.has(accountId)) return;
  const firstSeenAtMs = finiteOf(row.first_seen_at_ms);
  const lastSeenAtMs = finiteOf(row.last_seen_at_ms);
  if (firstSeenAtMs === null || lastSeenAtMs === null) return;
  const count = countOf(row.n);
  const value = typeof row.value === 'string' ? row.value : '';
  const kind = typeof row.kind === 'string' ? row.kind : '';
  // ACCOUNT·PID 행도 그 계정이 연결에 등장했다는 것만 확인한다(값은 점이 아니다)
  graph.addNode('ACCOUNT', accountId, accountId, accountId, null);
  if (kind === 'DEVICE' || kind === 'CONTACT' || kind === 'PAYMENT_METHOD') {
    if (value === '') return;
    graph.addNode(kind, value, graphPseudonym(value), value, null);
    graph.addEdge(kind, `ACCOUNT:${accountId}`, `${kind}:${value}`, firstSeenAtMs, lastSeenAtMs, count);
    return;
  }
  if (kind === 'IDENTITY_CONFLICT') addIdentityConflict(graph, value, firstSeenAtMs, lastSeenAtMs, count);
}

function addIdentityConflict(graph: CandidateGraph, value: string, firstSeenAtMs: number, lastSeenAtMs: number, count: number): void {
  // 값은 `계정A:계정B`다. 빈 쪽·콜론이 더 있는 값·같은 계정은 버린다
  const parts = value.split(':');
  if (parts.length !== 2) return;
  const [first, second] = parts;
  if (!first || !second || first === second) return;
  graph.addNode('ACCOUNT', first, first, first, null);
  graph.addNode('ACCOUNT', second, second, second, null);
  const [fromKey, toKey] = first < second ? [`ACCOUNT:${first}`, `ACCOUNT:${second}`] : [`ACCOUNT:${second}`, `ACCOUNT:${first}`];
  graph.addEdge('IDENTITY_CONFLICT', fromKey, toKey, firstSeenAtMs, lastSeenAtMs, count);
}

/** 점을 먼저 자르고, 남은 점끼리의 선만 다시 자른다 */
function cutToLimits(graph: CandidateGraph) {
  const sorted = [...graph.candidates.values()].sort(compareNodes);
  const kept = sorted.slice(0, GRAPH_NODE_LIMIT);
  const truncatedByNodes = sorted.length > GRAPH_NODE_LIMIT;
  const keptKeys = new Set(kept.map((n) => n.key));
  const sortedEdges = [...graph.edgeCandidates.values()].filter((e) => keptKeys.has(e.fromKey) && keptKeys.has(e.toKey)).sort(compareEdges);
  const keptEdges = sortedEdges.slice(0, GRAPH_EDGE_LIMIT);
  const truncated = truncatedByNodes || sortedEdges.length > GRAPH_EDGE_LIMIT;
  return { kept, keptEdges, truncated };
}

/** 기존 대응에서 내부 키→저장된 nodeId를 만든다. IP는 refValue가 비어 원문 IP 대응을 따로 본다 */
function storedNodeIds(existing: readonly GraphNodeRecord[], existingIpByNode: ReadonlyMap<string, string>) {
  const existingByKey = new Map<string, string>();
  for (const record of existing) {
    if (record.kind === 'IP') continue;
    existingByKey.set(`${record.kind}:${record.refValue}`, record.nodeId);
  }
  const ipNodeByKey = new Map<string, string>();
  for (const [nodeId, ip] of existingIpByNode) ipNodeByKey.set(`IP:${ip}`, nodeId);
  return { existingByKey, ipNodeByKey };
}

/**
 * 사건 범위의 조회 행에서 점·선 후보를 만들고 2,000점·10,000선에서 자른다.
 * 기존 `(kind, refValue)`와 `(nodeId → 원문 IP)` 대응으로 ID를 재사용하고 새 점만 newId()를 부른다.
 * 입력을 바꾸지 않고, 행이 비었거나 범위 밖·빈 값·잘못된 IP/ASN 행은 버리며 전체를 실패시키지 않는다.
 */
export function planFraudGraph(i: {
  readonly scope: FraudGraphScope;
  readonly requests: readonly GraphRequestRow[];
  readonly links: readonly GraphLinkRow[];
  readonly existing: readonly GraphNodeRecord[];
  readonly existingIpByNode: ReadonlyMap<string, string>;
  readonly newId: () => string;
}): FraudGraphPlan {
  const graph = createCandidates(new Set(i.scope.accountIds.filter((a) => a !== '')));
  for (const row of i.requests) addRequestRow(graph, row, i.scope.ipRemoved === true);
  for (const row of i.links) addLinkRow(graph, row);

  const { kept, keptEdges, truncated } = cutToLimits(graph);
  const { existingByKey, ipNodeByKey } = storedNodeIds(i.existing, i.existingIpByNode);

  const nodes = kept.map((candidate): PlannedGraphNode => {
    const nodeId = existingByKey.get(candidate.key) ?? ipNodeByKey.get(candidate.key) ?? i.newId();
    return {
      caseId: i.scope.caseId,
      nodeId,
      kind: candidate.kind,
      refValue: candidate.refValue,
      sourceRequestId: candidate.sourceRequestId,
      internalKey: candidate.key,
      label: candidate.label,
      inCluster: candidate.inCluster,
    };
  });
  return { nodes, edges: keptEdges, truncated };
}

/** 계획의 내부 키를 저장된 nodeId로 바꿔 계약 FraudCaseGraph 모양으로 만든다(§2 4·§3.5) */
export function graphViewOf(i: {
  readonly nodes: readonly PlannedGraphNode[];
  readonly edges: readonly PlannedGraphEdge[];
  readonly truncated: boolean;
  readonly scope: FraudGraphScope;
}): FraudGraphView {
  const nodeIdOf = new Map(i.nodes.map((n) => [n.internalKey, n.nodeId]));
  const nodes = i.nodes.map((n): FraudGraphNode => ({
    nodeId: n.nodeId,
    kind: n.kind,
    label: n.label,
    inCluster: n.inCluster,
    ...(n.kind === 'IP' ? { ipAvailable: i.scope.ipRemoved !== true } : {}),
  }));
  const edges: FraudGraphEdge[] = [];
  for (const edge of i.edges) {
    const from = nodeIdOf.get(edge.fromKey);
    const to = nodeIdOf.get(edge.toKey);
    if (from === undefined || to === undefined) continue;
    edges.push({
      from,
      to,
      kind: edge.kind,
      firstSeenAt: new Date(edge.firstSeenAtMs).toISOString(),
      lastSeenAt: new Date(edge.lastSeenAtMs).toISOString(),
      count: edge.count,
    });
  }
  return { nodes, edges, truncated: i.truncated };
}
