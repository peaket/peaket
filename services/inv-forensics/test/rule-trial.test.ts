// 규칙 판을 입력으로 받는 후보 계산과 규칙 돌려 보기의 계산(docs/features/forensic-replay.md §3.2·§3.3, FX-T26, ADR-0701).
// 시드는 조사 갈래 시험 시드다. 심어 둔 결제 수단 9계정 묶음을 기준으로 본다.
import { describe, expect, test } from 'vitest';
import { buildInvSeed } from '../../../tools/local/inv-seed/seed-inv.mjs';
import { computeClusters, resolveClusterRefs, type ClusterInput, type ClusterLink, type ClusterStep } from '../src/cluster.js';
import { runRuleTrial } from '../src/rule-trial.js';
import { RULE_VERSION, ruleSetOf, withThresholds } from '../src/rules.js';

const SALE_START = Date.parse('2026-11-28T09:00:00.000Z');
const seed = buildInvSeed({ eventId: '11111111-1111-7111-8111-111111111111', performanceDate: '2026-12-01' });
const NINE = [...seed.bundles.paymentNine.accountIds].sort();

function seedInput(): ClusterInput {
  const links = seed.links.map((l): ClusterLink => ({ kind: l.kind as ClusterLink['kind'], value: l.value!, accountId: l.account_id!, journeyId: l.journey_id!, firstSeenAt: Date.parse(l.first_seen_at!) }));
  const steps = seed.steps.map((s): ClusterStep => ({ accountId: s.account_id, journeyId: s.journey_id, step: s.step, ts: Date.parse(s.ts), seatIds: s.seat_ids, result: s.result, sourceKey: s.source_key }));
  const resolved = resolveClusterRefs({ links, steps });
  return {
    eventId: seed.eventId,
    snapshotVersion: 1,
    limitPerPerson: 4,
    saleStartMs: SALE_START,
    links: [...resolved.links.filter((l) => l.accountId), ...resolved.paymentLinks],
    requests: seed.requests.filter((r) => r.account_id).map((r) => ({ accountId: r.account_id, ip: r.ip, netClass: r.net_class, asn: r.asn, ts: Date.parse(r.ts) })),
    steps: resolved.steps,
  };
}

const accountsOf = (clusters: readonly { accounts: string[] }[]) => clusters.map((c) => c.accounts.join(','));

describe('규칙 판을 입력으로 받기', () => {
  test('FX-T26 ① 지금 값 그대로면 두 계산의 후보가 같고 지문이 정식 계산과 같다', () => {
    const input = seedInput();
    const out = runRuleTrial(input, {});
    expect(out.changedCandidates).toEqual(out.baseCandidates);
    expect(out.baseCandidates.length).toBeGreaterThan(0);
    expect(out.baseFingerprint).toBe(computeClusters(input).resultFingerprint);
  });

  test('FX-T26 ② 결제 수단 공유 계정 수를 3에서 10으로 올리면 9계정 묶음이 빠진다', () => {
    const out = runRuleTrial(seedInput(), { paymentStrongMinAccounts: 10 });
    expect(accountsOf(out.baseCandidates)).toContain(NINE.join(','));
    expect(out.changedCandidates.some((c) => c.accounts.some((a) => NINE.includes(a)))).toBe(false);
  });

  test('FX-T26 ③ 같은 판과 같은 값이면 결과가 같고, 입력과 배포된 규칙 판은 바뀌지 않는다', () => {
    const input = seedInput();
    const before = structuredClone(input);
    const a = runRuleTrial(input, { ipWindowMinutes: 60, weakGroupMaxAccounts: 60 });
    expect(runRuleTrial(input, { ipWindowMinutes: 60, weakGroupMaxAccounts: 60 })).toEqual(a);
    expect(input).toEqual(before);
    expect(ruleSetOf(RULE_VERSION).thresholds.ipWindowMinutes).toBe(10);
  });

  test('FX-T26 강한 연결의 수에 못 미치는 결제 수단 공유는 약한 연결로 남아, 다른 종류의 약한 연결이 있을 때만 묶인다', () => {
    const accounts = ['a', 'b', 'c', 'd'];
    const pay = accounts.map((accountId): ClusterLink => ({ kind: 'PAYMENT_METHOD', value: 'pm', accountId, journeyId: `j-${accountId}`, firstSeenAt: 0 }));
    const steps = accounts.flatMap((accountId): ClusterStep[] => [0, 1].map((n) => ({ accountId, journeyId: `j-${accountId}`, step: 'SALE', ts: 10_000 * n + accountId.charCodeAt(0) * 1_000, seatIds: [`${accountId}${n}`] })));
    const input: ClusterInput = { eventId: 'e', snapshotVersion: 1, limitPerPerson: 4, saleStartMs: 0, links: pay, requests: [], steps, rules: withThresholds(ruleSetOf(RULE_VERSION), { paymentStrongMinAccounts: 10 }) };
    expect(computeClusters(input).candidateCount).toBe(0);
    const sameIp = accounts.map((accountId) => ({ accountId, ip: '192.0.2.1', netClass: 'OTHER', asn: 1, ts: 0 }));
    expect(accountsOf(computeClusters({ ...input, requests: sameIp }).clusters)).toEqual(['a,b,c,d']);
  });

  test('FX-T26 ⑥ 배포되지 않은 규칙 판과 모르는 기준값은 던진다', () => {
    expect(() => ruleSetOf('fraud-rules-v9')).toThrow(/배포되지 않은/);
    expect(() => ruleSetOf('toString')).toThrow(/배포되지 않은/);
    const base = ruleSetOf(RULE_VERSION);
    expect(() => withThresholds(base, { scoreHigh: 1 } as never)).toThrow(/모르는 기준값/);
    expect(() => withThresholds(base, { syncWindowMs: 0 })).toThrow(/0보다 큰/);
  });
});
