// Q-T59 ⑤·R-T34 ⑤ 예매 제한 집행 사본 다시 보내기 시험(F-06-4, GAT-310).
// 정본: docs/data.md `q:rst`·`s:rst`(10분 [가정]마다 ACTIVE 제한을 다시 보낸다), docs/features/queue-admission.md Q-T59 ⑤.
// 사본이 장애 전환으로 사라져도 ops DB의 ACTIVE 행을 같은 판으로 다시 세우고, 한 곳이 실패해도 나머지를 계속한다.
import 'reflect-metadata';
import { describe, expect, test } from 'vitest';
import { FraudActions, MemoryFraudApprovalStore, MemoryInvestigationStore, type FraudRestrictionRows, type FraudRestrictionState } from '../src/modules/investigations/index.js';
import { WeekendHolidayCalendar } from '../src/modules/cases/index.js';

const NOW = Date.parse('2026-12-02T00:00:00.000Z');
const HOUR = 3_600_000;

const row = (n: number, o: Partial<FraudRestrictionState & { accountId: string; caseId: string; restrictionId: string; untilMs: number }> = {}) => ({
  accountId: `0194b230-0000-7000-8000-${String(n).padStart(12, '0')}`,
  caseId: `0194b230-0000-7000-8000-${String(100 + n).padStart(12, '0')}`,
  restrictionId: `0194b230-0000-7000-8000-${String(200 + n).padStart(12, '0')}`,
  untilMs: NOW + 30 * 24 * HOUR,
  version: n,
  ...o,
});

class Rows implements FraudRestrictionRows {
  constructor(private readonly active: readonly ReturnType<typeof row>[]) {}
  async restrict(i: { version: number }): Promise<FraudRestrictionState> {
    return { version: i.version };
  }
  async lift(i: { version: number }): Promise<FraudRestrictionState> {
    return { version: i.version };
  }
  async activeForCase(): Promise<readonly never[]> {
    return [];
  }
  async listActive(): Promise<readonly ReturnType<typeof row>[]> {
    return this.active;
  }
}

const harness = (active: readonly ReturnType<typeof row>[]) => {
  const sent: { where: 'queue' | 'purchase'; input: Record<string, unknown> }[] = [];
  const fail = { queue: 0, purchase: 0 };
  const copy = (where: 'queue' | 'purchase') => ({
    set: async (i: Record<string, unknown>) => {
      if (fail[where] > 0) {
        fail[where] -= 1;
        throw new Error(`${where} down`);
      }
      sent.push({ where, input: i });
    },
  });
  const actions = new FraudActions({
    store: new MemoryInvestigationStore(),
    approvals: new MemoryFraudApprovalStore(new MemoryInvestigationStore()),
    schedule: { get: async () => undefined },
    restrictions: { identity: { restrict: async () => undefined, lift: async () => undefined }, queue: copy('queue'), purchase: copy('purchase'), activeForCase: async () => [] },
    restrictionRows: new Rows(active),
    locks: { set: async () => ({ lockedTicketCount: 0, withdrawnOfferCount: 0, holders: [] }), release: async () => undefined },
    labels: { apply: async () => undefined },
    notifier: {
      holderNotice: async () => undefined,
      actionNotice: async () => undefined,
      holderResult: async () => undefined,
      objectionDecided: async () => undefined,
      restrictionLifted: async () => undefined,
      transferLockReleased: async () => undefined,
      deadlineNotice: async () => undefined,
    },
    calendar: new WeekendHolidayCalendar(),
    now: () => NOW,
  });
  return { actions, sent, fail };
};

describe('Q-T59 ⑤ 예매 제한 사본 다시 보내기', () => {
  test('Q-T59 ⑤ ACTIVE 제한을 queue·purchase 두 곳에 같은 판·끝 시각으로 다시 세운다', async () => {
    const a = row(1);
    const b = row(2);
    const h = harness([a, b]);
    expect(await h.actions.resendRestrictions(NOW)).toEqual({ resent: 2, failed: 0 });
    expect(h.sent.filter((x) => x.where === 'queue')).toEqual([
      { where: 'queue', input: { accountId: a.accountId, caseId: a.caseId, restrictionId: a.restrictionId, state: 'ACTIVE', version: 1, untilMs: a.untilMs } },
      { where: 'queue', input: { accountId: b.accountId, caseId: b.caseId, restrictionId: b.restrictionId, state: 'ACTIVE', version: 2, untilMs: b.untilMs } },
    ]);
    expect(h.sent.filter((x) => x.where === 'purchase').map((x) => x.input)).toEqual(h.sent.filter((x) => x.where === 'queue').map((x) => x.input));
  });

  test('R-T34 ⑤ 한 곳이 실패해도 나머지를 계속하고 다음 바퀴에 같은 판으로 다시 보낸다', async () => {
    const a = row(1);
    const b = row(2);
    const h = harness([a, b]);
    h.fail.purchase = 1;
    expect(await h.actions.resendRestrictions(NOW)).toEqual({ resent: 1, failed: 1 });
    // 실패한 계정만 다음 바퀴에 성공한다(같은 판·같은 제한 ID, 멱등)
    expect(await h.actions.resendRestrictions(NOW)).toEqual({ resent: 2, failed: 0 });
    const bPurchase = h.sent.filter((x) => x.where === 'purchase' && (x.input as { accountId: string }).accountId === b.accountId);
    expect(bPurchase.length).toBe(2);
    expect(bPurchase.every((x) => (x.input as { restrictionId: string; version: number }).restrictionId === b.restrictionId && (x.input as { version: number }).version === 2)).toBe(true);
  });

  test('listActive가 없는 조립(메모)은 아무것도 보내지 않는다', async () => {
    const h = harness([]);
    expect(await h.actions.resendRestrictions(NOW)).toEqual({ resent: 0, failed: 0 });
    expect(h.sent).toEqual([]);
  });

  test('같은 제한 ID는 계정마다 한 번만 보낸다(저장소가 중복을 주지 않는 전제를 드러낸다)', async () => {
    const a = row(1);
    const h = harness([a]);
    await h.actions.resendRestrictions(NOW);
    expect(h.sent.filter((x) => (x.input as { restrictionId: string }).restrictionId === a.restrictionId)).toHaveLength(2);
  });
});
