// 규모 올리기 유스케이스가 전역 잠금을 거치고 규모·판을 쓰는지 단위로 본다(ADR-0078 결정 1).
// 저장소·카탈로그는 대역이다. 실제 잠금·저장은 test-int/ops-event.int.test.ts가 본다.
import { describe, expect, test } from 'vitest';
import { fakeClock } from '@peaket/platform';
import { ChangeEventScale } from '../src/modules/catalog/application/change-event-scale.js';
import type { ScaleChangeRow } from '../src/modules/catalog/domain/scale-change-audit.js';
import type { ScaleChangeReauth } from '../src/modules/catalog/domain/scale-change-reauth.js';
import type { SaleEventRow, SaleState, SaleStore, SaleTx } from '../src/modules/catalog/domain/sale-ports.js';

const OPEN = new Date('2026-11-20T11:00:00.000Z');
const NOW = new Date('2026-11-01T00:00:00.000Z');

class FakeStore {
  lockCalls = 0;
  scale: 'LARGE' | 'MEDIUM' | 'SMALL' = 'SMALL';
  version = 1;
  recorded: ScaleChangeRow[] = [];

  async eventOwner(): Promise<{ productionId: string; tenantId: string }> {
    return { productionId: 'prod-1', tenantId: 'prom-1' };
  }

  async withScaleChangeLock<T>(_tenantId: string, fn: () => Promise<T>): Promise<T> {
    this.lockCalls++;
    return fn();
  }

  async withLockedProduction<T>(_productionId: string, _tenantId: string, fn: (tx: SaleTx) => Promise<T>): Promise<T> {
    return fn(this.#tx());
  }

  #tx(): SaleTx {
    const state = {
      production: { id: 'prod-1', promoterId: 'prom-1', saleReview: 'APPROVED', saleApprovedAt: NOW, rules: [], pendingRules: undefined, salePolicyVersion: 1 },
      events: [{ eventId: 'ev-1', status: 'SCHEDULED', version: this.version, openAt: OPEN, startsAt: OPEN, endsAt: OPEN, lobbyMinutes: 10, entryOpensAt: null, lobbyShuffle: true, openBatch: true, seatAssignment: 'PICK', perPersonLimit: 4, scale: this.scale } as SaleEventRow],
      eventChanges: {},
      addedEvents: [],
      grades: [],
      lists: [],
    } as unknown as SaleState;
    return {
      state: async () => state,
      largeOpenTimes: async (_from: Date, _to: Date, _exclude: string) => [],
      setEventScale: async (_eventId: string, scale: 'LARGE' | 'MEDIUM' | 'SMALL', version: number) => {
        this.scale = scale;
        this.version = version;
      },
      recordScaleChange: async (row: ScaleChangeRow) => void this.recorded.push(row),
    } as unknown as SaleTx;
  }
}

const ME = { accountId: 'acc-1', sessionId: 'ses-1' };
/** 재인증 확인기 대역. 확인하는 순간 잠금을 이미 잡았는지도 적는다 */
class FakeReauth implements ScaleChangeReauth {
  lockCallsAtVerify: number[] = [];
  constructor(
    private readonly store: FakeStore,
    private readonly answer: boolean,
  ) {}
  async verify(): Promise<boolean> {
    this.lockCallsAtVerify.push(this.store.lockCalls);
    return this.answer;
  }
}

describe('규모 올리기 유스케이스', () => {
  test('C-T43 전역 잠금 안에서 규모와 판을 쓴다', async () => {
    const store = new FakeStore();
    const useCase = new ChangeEventScale(store as unknown as SaleStore, fakeClock({ now: NOW.getTime() }), new FakeReauth(store, false));
    await expect(useCase.run({ eventId: 'ev-1', scale: 'MEDIUM', reason: '수요 상단 상승', intervalException: false, role: 'operator', ...ME, reauthToken: undefined })).resolves.toEqual({ applied: true });
    expect(store.lockCalls).toBe(1);
    expect(store.scale).toBe('MEDIUM');
    expect(store.version).toBe(2);
    // 사유와 한 사람을 같은 트랜잭션에서 남긴다(POL-030)
    expect(store.recorded).toEqual([expect.objectContaining({ eventId: 'ev-1', promoterId: 'prom-1', fromScale: 'SMALL', toScale: 'MEDIUM', reason: '수요 상단 상승', intervalException: false, changedBy: 'acc-1', changedByRole: 'operator', changedAt: NOW })]);
  });

  test('C-T43 ⑬ 세부 4 간격 예외의 재인증은 잠금을 잡기 전에 보고, 거절이면 잠금도 쓰기도 없다', async () => {
    const run = (store: FakeStore, reauth: ScaleChangeReauth) =>
      new ChangeEventScale(store as unknown as SaleStore, fakeClock({ now: NOW.getTime() }), reauth).run({ eventId: 'ev-1', scale: 'LARGE', reason: '간격 예외', intervalException: true, role: 'commander', ...ME, reauthToken: 't' });
    const refused = new FakeStore();
    await expect(run(refused, new FakeReauth(refused, false))).rejects.toMatchObject({ status: 403 });
    expect({ lockCalls: refused.lockCalls, scale: refused.scale, version: refused.version }).toEqual({ lockCalls: 0, scale: 'SMALL', version: 1 });

    const passed = new FakeStore();
    const reauth = new FakeReauth(passed, true);
    await expect(run(passed, reauth)).resolves.toEqual({ applied: true });
    expect(reauth.lockCallsAtVerify).toEqual([0]);
    expect({ lockCalls: passed.lockCalls, scale: passed.scale, version: passed.version }).toEqual({ lockCalls: 1, scale: 'LARGE', version: 2 });
  });
});
