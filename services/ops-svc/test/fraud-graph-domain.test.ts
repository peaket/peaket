// F-04-15-graph-source 도메인 시험(동결 로컬, LCH-310, F04G ①③④⑧).
// 정본: docs/features/forensic-replay.md §6.7.1·§6.7.8, docs/api/openapi.yaml FraudCaseGraph·FraudLinkKind,
// docs/data.md fraud_graph_node, docs/security/authz-matrix.md §4.3 5, ADR-0171.
// [ASVS v5.0.0-2.1.3] 점 2,000·선 10,000 상한, [ASVS v5.0.0-8.1.2] 가림·가명,
// [ASVS v5.0.0-8.2.3] 사건 회차·계정 범위와 노드 ID 불변식.
// 순수 도메인이라 시계·난수를 직접 쓰지 않는다. newId는 시험이 준다.
import { describe, expect, test } from 'vitest';
import {
  GRAPH_EDGE_LIMIT,
  GRAPH_IP_REVEAL_DAILY_LIMIT,
  GRAPH_NODE_LIMIT,
  graphPseudonym,
  graphViewOf,
  maskGraphIp,
  planFraudGraph,
} from '../src/modules/investigations/domain/fraud-graph.js';

const NOW = Date.parse('2026-12-01T10:00:00.000Z');
const MINUTE = 60_000;
const CASE = '0194b220-0000-7000-8000-000000000001';
const EVENT = '0194b220-0000-7000-8000-000000000101';
const ACC = (n: number) => `0194b220-0000-7000-8000-${String(0x1000 + n).padStart(12, '0')}`;
const NODE = (n: number) => `0194b230-0000-4000-8000-${String(n).padStart(12, '0')}`;
const A1 = ACC(1);
const A2 = ACC(2);
const A3 = ACC(3);
const OUT = ACC(9);

const scopeOf = (accountIds: readonly string[] = [A1, A2]) => ({ caseId: CASE, eventId: EVENT, accountIds });

let idSeq = 0;
const nextId = () => NODE(++idSeq);

/** §3.2 A 조회 행. source_request_id·n·처음/마지막 시각은 어댑터가 채운다 */
const req = (o: { account: string; ip: string; asn?: number; source?: string; first?: number; last?: number; n?: number }) => ({
  account_id: o.account,
  ip: o.ip,
  asn: o.asn ?? 0,
  source_request_id: o.source ?? `req-${o.account.slice(-4)}-${o.ip}`,
  first_seen_at_ms: o.first ?? NOW - MINUTE,
  last_seen_at_ms: o.last ?? NOW,
  n: o.n ?? 1,
});

/** §3.2 B 조회 행 */
const link = (o: { kind: string; value: string; account: string; first?: number; last?: number; n?: number }) => ({
  kind: o.kind,
  value: o.value,
  account_id: o.account,
  first_seen_at_ms: o.first ?? NOW - 2 * MINUTE,
  last_seen_at_ms: o.last ?? NOW - MINUTE,
  n: o.n ?? 1,
});

const planOf = (o: {
  scope?: { caseId: string; eventId: string; accountIds: readonly string[] };
  requests?: ReturnType<typeof req>[];
  links?: ReturnType<typeof link>[];
  existing?: Array<{ caseId: string; nodeId: string; kind: 'ACCOUNT' | 'DEVICE' | 'PAYMENT_METHOD' | 'CONTACT' | 'IP' | 'ASN'; refValue: string; sourceRequestId: string | null }>;
  existingIpByNode?: ReadonlyMap<string, string>;
  newId?: () => string;
}) => {
  const scope = o.scope ?? scopeOf();
  const plan = planFraudGraph({
    scope,
    requests: o.requests ?? [],
    links: o.links ?? [],
    existing: o.existing ?? [],
    existingIpByNode: o.existingIpByNode ?? new Map<string, string>(),
    newId: o.newId ?? nextId,
  });
  return { scope, plan, view: graphViewOf({ nodes: plan.nodes, edges: plan.edges, truncated: plan.truncated, scope }) };
};

describe('F-04-15-graph-source 도메인', () => {
  test('F04G ① [ASVS v5.0.0-8.1.2] IP는 IPv4 /24·IPv6 /48로 가리고 IPv4-mapped를 먼저 풀며 가명은 8글자다', () => {
    expect(maskGraphIp('203.0.113.45')).toBe('203.0.113.0/24');
    expect(maskGraphIp('203.0.113.0')).toBe('203.0.113.0/24');
    expect(maskGraphIp('::ffff:203.0.113.45')).toBe('203.0.113.0/24');
    expect(maskGraphIp('2001:db8:abcd:12::1')).toBe('2001:db8:abcd::/48');
    expect(maskGraphIp('2001:DB8:ABCD::')).toBe('2001:db8:abcd::/48');
    // 읽을 수 없는 값은 원문을 돌려주지 않는다
    expect(maskGraphIp('not-an-ip')).toBe('unknown');
    expect(maskGraphIp('')).toBe('unknown');

    // k1.<base64url>은 첫 '.' 뒤부터 8글자다. 나머지 값은 값에서 되돌릴 수 없는 8글자다
    expect(graphPseudonym('k1.aBcDeFgHiJkL')).toBe('aBcDeFgH');
    const a = graphPseudonym('device-ref-aaaa');
    const b = graphPseudonym('contact-ref-bbbb');
    expect(a).toMatch(/^[A-Za-z0-9_-]{8}$/);
    expect(a).not.toContain('device');
    expect(graphPseudonym('device-ref-aaaa')).toBe(a);
    expect(a).not.toBe(b);
    const many = new Set(['v-1', 'v-2', 'v-3', 'v-4'].map((v) => graphPseudonym(v)));
    expect(many.size).toBe(4);
  });

  test('F04G ⑧ [ASVS v5.0.0-8.1.2] 점은 계정 ID·가명 8글자·가린 IP·ASN 숫자만 싣고 inCluster는 활성 계정만 true다', () => {
    const requests = [
      req({ account: A1, ip: '203.0.113.45', asn: 64500, source: 'req-45', first: NOW - 3 * MINUTE, last: NOW - 2 * MINUTE, n: 2 }),
      req({ account: A1, ip: '203.0.113.46', asn: 64500, source: 'req-46' }),
      req({ account: A2, ip: '2001:db8:abcd:12::1', asn: 0 }),
      // 사건 계정이 아닌 계정의 요청은 이 사건 그래프에 들이지 않는다
      req({ account: OUT, ip: '198.51.100.7', asn: 64999 }),
    ];
    const links = [
      link({ kind: 'DEVICE', value: 'k1.abcdefghij', account: A1 }),
      link({ kind: 'CONTACT', value: 'k2.klmnopqrst', account: A2 }),
      link({ kind: 'PAYMENT_METHOD', value: 'k3.uvwxyz0123', account: A1 }),
      link({ kind: 'ACCOUNT', value: A2, account: A1 }),
      link({ kind: 'PID', value: 'pid-raw-1', account: A1 }),
      link({ kind: 'IDENTITY_CONFLICT', value: `${A1}:${A3}`, account: A1, first: NOW - 5 * MINUTE, last: NOW - 4 * MINUTE }),
    ];
    const { plan, view } = planOf({ requests, links });

    // 종류 순서: 활성 ACCOUNT(계정 ID 순) → 사건 밖 ACCOUNT → IP(가린 라벨, 원문) → ASN → DEVICE → CONTACT → PAYMENT_METHOD
    expect(view.nodes.map((n) => n.kind)).toEqual(['ACCOUNT', 'ACCOUNT', 'ACCOUNT', 'IP', 'IP', 'IP', 'ASN', 'DEVICE', 'CONTACT', 'PAYMENT_METHOD']);
    expect(view.nodes.filter((n) => n.kind === 'ACCOUNT')).toEqual([
      { nodeId: expect.any(String), kind: 'ACCOUNT', label: A1, inCluster: true },
      { nodeId: expect.any(String), kind: 'ACCOUNT', label: A2, inCluster: true },
      { nodeId: expect.any(String), kind: 'ACCOUNT', label: A3, inCluster: false },
    ]);
    expect(view.nodes.filter((n) => n.kind === 'IP').map((n) => n.label)).toEqual(['2001:db8:abcd::/48', '203.0.113.0/24', '203.0.113.0/24']);
    expect(view.nodes.filter((n) => n.kind === 'ASN').map((n) => n.label)).toEqual(['64500']);
    expect(view.nodes.find((n) => n.kind === 'DEVICE')!.label).toBe('abcdefgh');
    expect(view.nodes.find((n) => n.kind === 'CONTACT')!.label).toBe('klmnopqr');
    expect(view.nodes.find((n) => n.kind === 'PAYMENT_METHOD')!.label).toBe('uvwxyz01');
    // 사건 밖 계정(OUT)은 IDENTITY_CONFLICT 상대가 아니므로 점도 선도 없다
    expect(view.nodes.some((n) => n.label === OUT)).toBe(false);
    expect(view.nodes.some((n) => n.label === '198.51.100.0/24')).toBe(false);
    // PID·ACCOUNT는 계약 여섯 종류에 없어 점·선으로 내지 않는다
    expect(view.edges.some((e) => e.kind === 'PID' || e.kind === 'ACCOUNT')).toBe(false);
    expect(view.nodes.every((n) => ['ACCOUNT', 'DEVICE', 'PAYMENT_METHOD', 'CONTACT', 'IP', 'ASN'].includes(n.kind))).toBe(true);

    // 저장할 점은 IP면 ref_value가 비고 source_request_id가 있고, 그 밖은 그 반대다
    const byNode = new Map(view.nodes.map((n) => [n.nodeId, n]));
    for (const record of plan.nodes) {
      expect(record.caseId).toBe(CASE);
      if (record.kind === 'IP') expect(record).toMatchObject({ refValue: '', sourceRequestId: expect.any(String) });
      else {
        expect(record.refValue).not.toBe('');
        expect(record.sourceRequestId).toBeNull();
      }
    }
    const accountA1 = view.nodes.find((n) => n.kind === 'ACCOUNT' && n.label === A1)!;
    const accountA3 = view.nodes.find((n) => n.kind === 'ACCOUNT' && n.label === A3)!;
    const conflict = view.edges.find((e) => e.kind === 'IDENTITY_CONFLICT')!;
    expect([byNode.get(conflict.from)!.label, byNode.get(conflict.to)!.label].sort()).toEqual([A1, A3].sort());
    expect(conflict).toMatchObject({ from: accountA1.nodeId, to: accountA3.nodeId, count: 1, firstSeenAt: new Date(NOW - 5 * MINUTE).toISOString() });

    // 계정→IP 선의 요청 수·처음/마지막 시각은 그 묶음의 값이다
    const ip45 = plan.nodes.find((n) => n.kind === 'IP' && n.sourceRequestId === 'req-45')!;
    const edge45 = view.edges.find((e) => e.from === accountA1.nodeId && e.to === ip45.nodeId)!;
    expect(edge45).toMatchObject({
      kind: 'IP',
      count: 2,
      firstSeenAt: new Date(NOW - 3 * MINUTE).toISOString(),
      lastSeenAt: new Date(NOW - 2 * MINUTE).toISOString(),
    });
    // 선은 같은 종류끼리 모여 있다(종류 순서)
    const kinds = view.edges.map((e) => e.kind);
    for (let i = 1; i < kinds.length; i += 1) {
      if (kinds[i] === kinds[i - 1]) continue;
      expect(kinds.slice(i).includes(kinds[i - 1]), `선 종류가 섞였다: ${kinds.join(',')}`).toBe(false);
    }
  });

  test('F04G ③ AZ-T15 ⑧ [ASVS v5.0.0-8.2.3] 같은 사건·값은 기존 nodeId를 재사용하고 새 점만 newId를 부른다', () => {
    const existingAccount = NODE(901);
    const existingDevice = NODE(902);
    const existingIp = NODE(903);
    const goneIp = NODE(904);
    const existing = [
      { caseId: CASE, nodeId: existingAccount, kind: 'ACCOUNT' as const, refValue: A1, sourceRequestId: null },
      { caseId: CASE, nodeId: existingDevice, kind: 'DEVICE' as const, refValue: 'k1.abcdefghij', sourceRequestId: null },
      { caseId: CASE, nodeId: existingIp, kind: 'IP' as const, refValue: '', sourceRequestId: 'req-old' },
      // 원천 요청 행이 파기된 옛 IP 점은 다시 실리지 않는다
      { caseId: CASE, nodeId: goneIp, kind: 'IP' as const, refValue: '', sourceRequestId: 'req-gone' },
    ];
    const existingIpByNode = new Map([
      [existingIp, '203.0.113.45'],
      [goneIp, '198.51.100.9'],
    ]);
    const calls: string[] = [];
    const { plan } = planOf({
      scope: scopeOf([A1]),
      requests: [req({ account: A1, ip: '203.0.113.45', asn: 64500 }), req({ account: A1, ip: '203.0.113.46', asn: 64500 })],
      links: [link({ kind: 'DEVICE', value: 'k1.abcdefghij', account: A1 })],
      existing,
      existingIpByNode,
      newId: () => {
        const id = NODE(950 + calls.length);
        calls.push(id);
        return id;
      },
    });
    expect(plan.nodes.find((n) => n.kind === 'ACCOUNT')!.nodeId).toBe(existingAccount);
    expect(plan.nodes.find((n) => n.kind === 'DEVICE')!.nodeId).toBe(existingDevice);
    expect(plan.nodes.find((n) => n.nodeId === existingIp)).toBeDefined();
    expect(plan.nodes.some((n) => n.nodeId === goneIp)).toBe(false);
    // 새 점은 IP .46과 ASN 64500 둘뿐이다
    expect(calls).toHaveLength(2);
    expect(plan.nodes.filter((n) => calls.includes(n.nodeId))).toHaveLength(2);
    // 응답에 실린 점만 저장한다(2,000 상한)
    expect(plan.nodes.length).toBe(new Set(plan.nodes.map((n) => n.nodeId)).size);
  });

  test('F04G ④ [ASVS v5.0.0-2.1.3] 점 2,000·선 10,000에서 자르고 truncated를 세우며 남은 점만 가리킨다', () => {
    expect(GRAPH_NODE_LIMIT).toBe(2_000);
    expect(GRAPH_EDGE_LIMIT).toBe(10_000);
    expect(GRAPH_IP_REVEAL_DAILY_LIMIT).toBe(200);

    // IP 2,001개: 계정 점 하나와 합쳐 2,002 → 2,000에서 자른다. ASN 0은 점을 만들지 않는다
    const ipsOf = (count: number) => Array.from({ length: count }, (_, i) => `10.${Math.floor(i / 256)}.${i % 256}.1`);
    const big = planOf({ scope: scopeOf([A1]), requests: ipsOf(2_001).map((ip) => req({ account: A1, ip, asn: 0 })) });
    expect(big.plan.nodes).toHaveLength(2_000);
    expect(big.plan.edges.length).toBeLessThanOrEqual(GRAPH_EDGE_LIMIT);
    expect(big.plan.truncated).toBe(true);
    const kept = new Set(big.view.nodes.map((n) => n.nodeId));
    expect(big.view.edges.every((e) => kept.has(e.from) && kept.has(e.to)), '잘린 점을 가리키는 선이 있다').toBe(true);
    expect(big.view.edges).toHaveLength(1_999);

    // 정확히 2,000점이면 자르지 않는다
    const exact = planOf({ scope: scopeOf([A1]), requests: ipsOf(1_999).map((ip) => req({ account: A1, ip, asn: 0 })) });
    expect(exact.plan.nodes).toHaveLength(2_000);
    expect(exact.plan.edges).toHaveLength(1_999);
    expect(exact.plan.truncated).toBe(false);

    // 101계정 × 100IP = 10,100선 → 10,000에서 자른다. 점은 201개라 점 자르기는 아니다
    const accounts = Array.from({ length: 101 }, (_, i) => ACC(100 + i));
    const grid = accounts.flatMap((account) => Array.from({ length: 100 }, (_, i) => req({ account, ip: `192.0.2.${i + 1}`, asn: 0 })));
    const edgeBig = planOf({ scope: scopeOf(accounts), requests: grid });
    expect(edgeBig.plan.nodes).toHaveLength(201);
    expect(edgeBig.plan.edges).toHaveLength(10_000);
    expect(edgeBig.plan.truncated).toBe(true);
    const edgeKept = new Set(edgeBig.view.nodes.map((n) => n.nodeId));
    expect(edgeBig.view.edges.every((e) => edgeKept.has(e.from) && edgeKept.has(e.to))).toBe(true);
    // 정확히 10,000선이면 자르지 않는다
    const edgeExact = planOf({ scope: scopeOf(accounts.slice(0, 100)), requests: grid.filter((r) => accounts.slice(0, 100).includes(r.account_id)) });
    expect(edgeExact.plan.edges).toHaveLength(10_000);
    expect(edgeExact.plan.truncated).toBe(false);
  });

  test('F04G ④ [ASVS v5.0.0-2.1.3] 점·선 순서는 무작위 nodeId가 아니라 종류·내부 값 순이라 newId가 달라도 같다', () => {
    const accounts = Array.from({ length: 101 }, (_, i) => ACC(100 + i));
    const grid = accounts.flatMap((account) => Array.from({ length: 100 }, (_, i) => req({ account, ip: `192.0.2.${i + 1}`, asn: 0 })));
    const ordered = (reverse: boolean) => {
      let n = 0;
      const { view } = planOf({
        scope: scopeOf(accounts),
        requests: grid,
        // 점 ID를 반대 순서로 줘도 선 순서가 같아야 한다
        newId: () => NODE(reverse ? 10_000 - (n += 1) : (n += 1)),
      });
      const labelOf = new Map(view.nodes.map((node) => [node.nodeId, `${node.kind}:${node.label}`]));
      return view.edges.map((e) => `${e.kind}|${labelOf.get(e.from)}|${labelOf.get(e.to)}|${e.count}`);
    };
    const first = ordered(false);
    const second = ordered(true);
    expect(first).toHaveLength(10_000);
    expect(first).toEqual(second);
  });

  test('F04G ⑧ [ASVS v5.0.0-8.1.2] 사건 계정이 없으면 빈 그래프이고 계정 범위 밖 값은 점·선이 되지 않는다', () => {
    const empty = planOf({
      scope: scopeOf([]),
      requests: [req({ account: A1, ip: '203.0.113.45', asn: 64500 })],
      links: [link({ kind: 'DEVICE', value: 'k1.abcdefghij', account: A1 })],
    });
    expect(empty.view).toEqual({ nodes: [], edges: [], truncated: false });

    // 사건 범위에 A1만 있으면 A2의 값은 읽지 않는다
    const scoped = planOf({
      scope: scopeOf([A1]),
      requests: [req({ account: A1, ip: '203.0.113.45', asn: 64500 }), req({ account: A2, ip: '203.0.113.46', asn: 64501 })],
      links: [link({ kind: 'PAYMENT_METHOD', value: 'k3.uvwxyz0123', account: A2 })],
    });
    expect(scoped.view.nodes.filter((n) => n.kind === 'ACCOUNT').map((n) => n.label)).toEqual([A1]);
    // A2의 IP(.46)·ASN(64501)·결제 수단은 점도 선도 되지 않는다
    expect(scoped.view.nodes.filter((n) => n.kind === 'IP')).toHaveLength(1);
    expect(scoped.view.nodes.filter((n) => n.kind === 'ASN').map((n) => n.label)).toEqual(['64500']);
    expect(scoped.view.nodes.some((n) => n.label === 'uvwxyz01')).toBe(false);
    expect(scoped.view.edges.every((e) => e.kind !== 'PAYMENT_METHOD')).toBe(true);
  });

  test('F04G ⑧ [ASVS v5.0.0-8.1.2] 빈 계정·빈 값·잘못된 IP/ASN 행은 버리고 전체 그래프를 실패시키지 않는다', () => {
    const requests = [
      req({ account: A1, ip: '203.0.113.45', asn: 64500, source: 'req-ok' }),
      req({ account: '', ip: '203.0.113.99', asn: 64500 }),
      req({ account: A1, ip: 'not-an-ip', asn: 64500 }),
      // ASN은 UInt32(0~4,294,967,295)만 받는다. 잘못된 ASN 행은 IP 점도 만들지 않는다
      req({ account: A1, ip: '198.51.100.8', asn: -1 }),
      req({ account: A1, ip: '198.51.100.9', asn: 4_294_967_296 }),
      req({ account: A2, ip: '203.0.113.46', asn: 64501 }),
    ];
    const links = [
      link({ kind: 'DEVICE', value: 'k1.abcdefghij', account: A1 }),
      link({ kind: 'DEVICE', value: '', account: A1 }),
      link({ kind: 'DEVICE', value: 'k1.emptyaccount', account: '' }),
      link({ kind: 'ACCOUNT', value: '', account: A1 }),
      link({ kind: 'IDENTITY_CONFLICT', value: 'broken', account: A1 }),
      link({ kind: 'IDENTITY_CONFLICT', value: `${A1}:`, account: A1 }),
    ];
    const { view } = planOf({ requests, links });

    // 잘못된 행이 하나 있어도 전체를 던지지 않고 유효한 행만 남긴다
    expect(view.nodes.map((n) => n.kind)).toEqual(['ACCOUNT', 'ACCOUNT', 'IP', 'IP', 'ASN', 'ASN', 'DEVICE']);
    expect(view.nodes.filter((n) => n.kind === 'ACCOUNT').map((n) => n.label)).toEqual([A1, A2]);
    expect(view.nodes.filter((n) => n.kind === 'IP').map((n) => n.label)).toEqual(['203.0.113.0/24', '203.0.113.0/24']);
    expect(view.nodes.filter((n) => n.kind === 'ASN').map((n) => n.label)).toEqual(['64500', '64501']);
    expect(view.nodes.find((n) => n.kind === 'DEVICE')!.label).toBe('abcdefgh');
    // 빈 라벨·unknown IP·빈 가명은 응답에 없다
    expect(view.nodes.some((n) => n.label === '' || n.label === 'unknown')).toBe(false);
    expect(view.nodes.some((n) => n.label === '198.51.100.0/24')).toBe(false);
    expect(view.edges.every((e) => ['IP', 'ASN', 'DEVICE'].includes(e.kind))).toBe(true);
    expect(view.truncated).toBe(false);
  });

  test('F04G ⑩ [ASVS v5.0.0-8.1.2] 원천 행이 없는 사건 계정은 점을 만들지 않아 빈 그래프다', () => {
    // 사건에 활성 계정 A1이 있어도 inv 행이 하나도 없으면 200 빈 그래프다(계획 §3.1·§3.3)
    const none = planOf({ scope: scopeOf([A1]) });
    expect(none.view).toEqual({ nodes: [], edges: [], truncated: false });
    const otherAccountOnly = planOf({
      scope: scopeOf([A1]),
      requests: [req({ account: A2, ip: '203.0.113.46', asn: 64501 })],
      links: [link({ kind: 'DEVICE', value: 'k1.abcdefghij', account: A2 })],
    });
    expect(otherAccountOnly.view).toEqual({ nodes: [], edges: [], truncated: false });
  });
});
