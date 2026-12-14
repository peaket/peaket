// F-06-3-notice J-T47 ④ O-10: 상위 승인 경보가 기다리는 동안 열려 있고 끝나면 풀린다(시험 담당, 2026-12-14). 계획 §3.3·§4.2.
// 정본: docs/features/transfer-refund.md §7.2 '작업' ①, docs/data.md ops_alert, ADR-0468 결정 5.
// 진짜: ApprovalLifecycle·메모리 승인 저장소·OpsAlertEscalations·메모리 ops_alert. 가짜: 시계, 재인증, 환급 실행(다른 서비스).
import { randomUUID } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { MemoryOpsAlertStore } from '../src/modules/alerts/index.js';
import { ApprovalLifecycle, OpsAlertEscalations } from '../src/modules/approvals/index.js';
import { MemoryApprovalLifecycleStore } from '../src/modules/approvals/adapters/memory-lifecycle-store.js';
import type { OpsActor } from '../src/modules/payouts/index.js';

const KST = (local: string): number => Date.parse(`${local}+09:00`);
const MIN = 60_000;
/** 목요일 10:00에 요청하면 1영업일 뒤는 금요일 10:00이다 */
const NOW = KST('2026-11-26T10:00:00');
const ESCALATE = KST('2026-11-27T10:00:00');
const actor = (role: string): OpsActor => {
  const accountId = randomUUID();
  return { accountId, sessionId: accountId, role };
};

class AlertTable extends MemoryOpsAlertStore {
  broken = false;
  override async open(i: Parameters<MemoryOpsAlertStore['open']>[0]): ReturnType<MemoryOpsAlertStore['open']> {
    if (this.broken) throw new Error('ops_alert에 쓰지 못했다(시험 주입)');
    return super.open(i);
  }
}
class Approvals extends MemoryApprovalLifecycleStore {
  unreadable = false;
  override async list(f: Parameters<MemoryApprovalLifecycleStore['list']>[0]): ReturnType<MemoryApprovalLifecycleStore['list']> {
    if (this.unreadable) throw new Error('승인 목록을 읽지 못했다(시험 주입)');
    return super.list(f);
  }
}

const stage = async () => {
  let wall = NOW;
  const table = new AlertTable();
  const store = new Approvals();
  const app = new ApprovalLifecycle({
    store,
    reauth: { verify: async (_t, o) => ({ accountId: o.sessionId, factors: ['totp'] }) },
    clock: { now: () => wall, monotonicMs: () => wall },
    targets: { basis: async () => ({ targetAccountId: randomUUID() }), changed: async () => 'OK' },
    executors: {
      refund: async (i) => ({ status: 'REFUNDED', cancellationId: randomUUID(), refundAmount: i.amount }),
      reclaim: async () => ({ result: 'RECLAIMED' }),
    },
    alerts: new OpsAlertEscalations(table),
  });
  const people = { requester: actor('cs_agent'), lead: actor('cs_lead'), commander: actor('commander') };
  // 30만 원을 넘는 재량 면제는 cs_lead와 commander 두 표가 필요하다
  const { approvalId } = await app.request({ kind: 'DISCRETIONARY_WAIVER', targetRef: randomUUID(), amount: 310_000, reasonCode: 'BEREAVEMENT', reasonText: '고객 사정(밖으로 나가면 안 되는 글)' }, people.requester);
  return {
    app, store, table, people, approvalId,
    tick: async (atMs: number) => {
      wall = atMs;
      return app.tick();
    },
    version: async () => `"${(await store.find(approvalId))!.version}"`,
    open: () => table.alerts.filter((a) => a.resolvedAtMs === undefined).map((a) => a.eventKey),
  };
};
type Stage = Awaited<ReturnType<typeof stage>>;

describe('F-06-3 NOTICE J-T47 상위 승인 경보', () => {
  test.each<{ how: string; finish: (s: Stage) => Promise<unknown>; status: string; at?: number }>([
    { how: '둘째 승인', status: 'DONE', finish: async (s) => s.app.approve(s.approvalId, s.people.commander, 't', undefined, await s.version()) },
    { how: '반려', status: 'REJECTED', finish: async (s) => s.app.reject(s.approvalId, s.people.commander, '근거 부족', await s.version()) },
    { how: '철회', status: 'WITHDRAWN', finish: async (s) => s.app.withdraw(s.approvalId, s.people.requester, '요청 철회', await s.version()) },
    // 만료는 바퀴 안에서 일어나므로 그 바퀴의 끝에 바로 풀린다
    { how: '만료', status: 'EXPIRED', at: KST('2026-12-31T10:00:00'), finish: async () => undefined },
  ])('F-06-3 NOTICE J-T47 ④ O-10 1영업일 뒤 열리고 첫 표 뒤에도 열려 있다가 $how 뒤 다음 바퀴에 풀린다', async ({ finish, status, at }) => {
    const s = await stage();
    await s.tick(ESCALATE - 1);
    expect(s.open()).toEqual([]);
    await s.tick(ESCALATE);
    const key = `approval-escalated:${s.approvalId}`;
    expect(s.open()).toEqual([key]);
    expect(JSON.stringify(s.table.alerts)).not.toContain('밖으로 나가면 안 되는 글');

    expect(await s.app.approve(s.approvalId, s.people.lead, 't', undefined, await s.version())).toMatchObject({ status: 'PENDING_APPROVAL' });
    await s.tick(ESCALATE + 5 * MIN);
    expect(s.open()).toEqual([key]);

    await finish(s);
    await s.tick(at ?? ESCALATE + 10 * MIN);
    expect((await s.store.find(s.approvalId))!.status).toBe(status);
    expect(s.open()).toEqual([]);
    expect(s.table.alerts).toHaveLength(1);
  });

  test('F-06-3 NOTICE J-T47 ④ O-10 경보를 열지 못한 바퀴의 것을 다음 바퀴가 연다', async () => {
    const s = await stage();
    s.table.broken = true;
    expect(await s.tick(ESCALATE)).toMatchObject({ escalated: 1 });
    expect((await s.store.find(s.approvalId))!.status).toBe('ESCALATED');
    expect(s.table.alerts).toEqual([]);
    s.table.broken = false;
    await s.tick(ESCALATE + 5 * MIN);
    expect(s.open()).toEqual([`approval-escalated:${s.approvalId}`]);
  });

  test('F-06-3 NOTICE J-T47 ④ O-10 승인 목록을 읽지 못한 바퀴는 열린 경보를 풀지 않는다', async () => {
    const s = await stage();
    await s.tick(ESCALATE);
    s.store.unreadable = true;
    // 목록을 못 읽은 바퀴가 던지는지는 이 묶음이 정하지 않는다
    await s.tick(ESCALATE + 5 * MIN).catch(() => undefined);
    expect(s.open()).toEqual([`approval-escalated:${s.approvalId}`]);
  });
});
