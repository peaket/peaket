// F-06-3-notice J-T47 ①②④ O-05·O-06·O-09: 만료 한 바퀴가 실제 알림 어댑터와 관제 경보 원장까지 닿는 길(시험 담당, 2026-12-14). 계획 §3.3·§3.5·§4.2.
// 정본: docs/features/settlement.md §5.1 '알림과 경보를 보내는 길'·§11, docs/data.md payout_expiry_attempt, ADR-0468.
// 진짜: PayoutApprovals·메모리 원장·HttpPartnerNoticeNotifier·OpsAlertEscalations·메모리 ops_alert. 가짜: payment(FakePayment), core 자리의 HTTP 서버, 시계.
import { randomUUID } from 'node:crypto';
import { createExternalHttpClient, createPlatformLogger, fakeClock } from '@peaket/platform';
import { Writable } from 'node:stream';
import { afterEach, describe, expect, test } from 'vitest';
import { MemoryOpsAlertStore } from '../src/modules/alerts/index.js';
import { HttpPartnerNoticeNotifier, OpsAlertEscalations } from '../src/modules/approvals/index.js';
import { MemoryPayoutApprovalStore, PayoutApprovals } from '../src/modules/payouts/index.js';
import { CORE_TOKEN, CoreNoticeServer } from './core-notice-server.js';
import { approvalRow, COMMANDER, DUE, FakePayment, KST, ledgerOf, notExpellable, PAYOUT_DATE, POSTPONED, TICK } from './payout-expiry-unknown-support.js';

const KIND = 'settlement_batch_unapproved';
const keyOf = (batchId: string) => `payout-batch-unapproved:${batchId}`;

/** 관제 경보 원장. broken이면 쓰기가 던진다 */
class AlertTable extends MemoryOpsAlertStore {
  broken = false;
  override async open(i: Parameters<MemoryOpsAlertStore['open']>[0]): ReturnType<MemoryOpsAlertStore['open']> {
    if (this.broken) throw new Error('ops_alert에 쓰지 못했다(시험 주입)');
    return super.open(i);
  }
}

let server: CoreNoticeServer | undefined;
afterEach(async () => {
  await server?.close();
  server = undefined;
});

async function stage() {
  const core = new CoreNoticeServer();
  server = core;
  const url = await core.listen();
  let wall = DUE;
  const clock = { now: () => wall, monotonicMs: () => wall };
  const store = new MemoryPayoutApprovalStore();
  const payment = new FakePayment();
  const table = new AlertTable();
  const logger = createPlatformLogger({ service: 'ops-svc', version: 'test', env: 'ci', clock: fakeClock({ now: 0 }), level: 'info', destination: new Writable({ write: (_c, _e, done) => done() }) });
  // 진짜 로그 대역처럼 던지지 않고 삼킨다. 실패한 발송이 여기로 물러나면 원장에 '보냄'이 적혀 아래 단언이 잡는다
  const swallowed: unknown[] = [];
  const log = { send: async (i: unknown) => void swallowed.push(i) };
  const ports = { notifier: new HttpPartnerNoticeNotifier(createExternalHttpClient({ provider: 'core-svc', baseUrl: url, timeoutCapMs: 3_000 }), CORE_TOKEN, log, logger), alerts: new OpsAlertEscalations(table) };
  const app = new PayoutApprovals({ store, payments: payment, reauth: { verify: async () => ({ accountId: COMMANDER.accountId, factors: ['passkey'] }) }, clock });
  return {
    core, store, payment, table, app, swallowed,
    tick: async (atMs: number) => {
      wall = atMs;
      return app.expireDue(atMs, ports);
    },
    /** core가 받은 요청의 중복 열쇠(차례대로) */
    noticeIds: () => core.seen.map((r) => (r.body as { noticeId: string }).noticeId),
    openAlerts: () => table.alerts.filter((a) => a.resolvedAtMs === undefined).map((a) => a.eventKey).sort(),
  };
}

describe('F-06-3 NOTICE J-T47 판매자마다 실제로 보낸 것만 보냄으로 적기', () => {
  test('F-06-3 NOTICE J-T47 ② O-05 둘 가운데 하나만 503이면 성공한 쪽만 보냄으로 적고, 다음 바퀴는 실패한 쪽만 부른다 [ASVS v5.0.0-16.5.3]', async () => {
    const s = await stage();
    const [ok, down] = [randomUUID(), randomUUID()].sort() as [string, string];
    const { batchId } = s.payment.add({ promoterIds: [ok, down] });
    s.core.failFor.set(down, 503);
    const key = (promoterId: string) => `payout-postponed:${batchId}:${promoterId}`;

    expect(await s.tick(DUE)).toEqual({ expired: 1, failed: 0 });
    expect(s.noticeIds()).toEqual([key(ok), key(down)]);
    const [row] = await ledgerOf(s.store).listOpen(10);
    expect(row).toMatchObject({ batchId, deliveredPromoterIds: [ok], lastError: 'NOTIFY_FAILED', notifiedAtMs: null });
    expect(s.swallowed).toEqual([]);
    expect((await ledgerOf(s.store).backlog()).undelivered.count).toBe(1);
    expect(s.openAlerts()).toEqual([keyOf(batchId)]);

    // 아직 실패하는 동안에도 그 판매자만 다시 부르고 경보는 한 건 그대로다
    await s.tick(DUE + TICK);
    expect(s.noticeIds().slice(2)).toEqual([key(down)]);

    s.core.failFor.clear();
    await s.tick(DUE + 2 * TICK);
    await s.tick(DUE + 3 * TICK);
    expect(s.noticeIds().slice(3)).toEqual([key(down)]);
    expect((await ledgerOf(s.store).backlog()).undelivered.count).toBe(0);
    expect(s.table.alerts).toHaveLength(1);
  });

  test('F-06-3 NOTICE J-T47 ① O-05 다른 판매자의 묶음이 함께 만료돼도 요청마다 그 묶음의 판매자에게만 간다 [ASVS v5.0.0-8.2.2]', async () => {
    const s = await stage();
    const [p1, p2] = [randomUUID(), randomUUID()];
    const a = s.payment.add({ promoterIds: [p1] });
    const b = s.payment.add({ promoterIds: [p2], firstDate: '2026-12-03' });
    await s.tick(DUE);
    const byId = (x: { noticeId: string }, y: { noticeId: string }) => x.noticeId.localeCompare(y.noticeId);
    expect((s.core.seen.map((r) => r.body) as { noticeId: string }[]).sort(byId)).toStrictEqual(
      [
        { noticeId: `payout-postponed:${a.batchId}:${p1}`, type: 'PAYOUT_POSTPONED', promoterId: p1, payoutDate: POSTPONED },
        { noticeId: `payout-postponed:${b.batchId}:${p2}`, type: 'PAYOUT_POSTPONED', promoterId: p2, payoutDate: '2026-12-03' },
      ].sort(byId),
    );
    // 같은 지급일·결제사의 묶음 둘은 경보 두 건이다(묶음 ID 없이 합쳐지지 않는다)
    expect(s.openAlerts()).toEqual([keyOf(a.batchId), keyOf(b.batchId)].sort());
  });

  test('F-06-3 NOTICE J-T47 ① O-06 반려된 묶음과 만료하지 않았다고 답한 묶음은 판매자에게도 관제에도 알리지 않는다', async () => {
    const s = await stage();
    const rejected = s.payment.add({ status: 'PENDING_APPROVAL', promoterIds: [randomUUID()] });
    const approval = approvalRow({ batchId: rejected.batchId });
    await s.store.insert(approval);
    await s.app.reject(approval.approvalId, COMMANDER, '대상이 틀렸다');
    expect(await s.store.find(approval.approvalId)).toMatchObject({ status: 'REJECTED' });
    const kept = s.payment.add({ promoterIds: [randomUUID()] });
    s.payment.failBefore.set(kept.batchId, [notExpellable(), notExpellable()]);

    await s.tick(DUE);
    await s.tick(DUE + TICK);
    expect(s.payment.callsOf(kept.batchId).length).toBeGreaterThan(0);
    expect(s.core.seen).toEqual([]);
    expect(s.table.alerts).toEqual([]);
  });
});

describe('F-06-3 NOTICE J-T47 묶음 경보가 저절로 열리고 풀린다', () => {
  test('F-06-3 NOTICE J-T47 ④ O-09 미룬 지급일의 KST 끝까지 열려 있고 다음 날 첫 바퀴에 풀린다', async () => {
    const s = await stage();
    const { batchId } = s.payment.add({ promoterIds: [randomUUID()] });
    await s.tick(DUE);
    // UTC로 날을 세는 구현은 KST 09:00 앞뒤에서 갈린다
    for (const at of ['2026-12-02T00:00:00', '2026-12-02T08:59:59', '2026-12-02T23:59:59.999']) {
      await s.tick(KST(at));
      expect(s.openAlerts(), at).toEqual([keyOf(batchId)]);
    }
    await s.tick(KST('2026-12-03T00:00:00'));
    expect(s.openAlerts()).toEqual([]);
    expect(s.table.alerts).toHaveLength(1);
  });

  test('F-06-3 NOTICE J-T47 ④ O-09 원장 목록을 읽지 못한 바퀴는 풀지 않고 실패로도 세지 않으며, 다음 바퀴가 바로잡는다', async () => {
    const s = await stage();
    const { batchId } = s.payment.add({ promoterIds: [randomUUID()] });
    await s.tick(DUE);
    const ledger = s.store.expiry;
    const read = ledger.listUnapproved.bind(ledger);
    ledger.listUnapproved = async () => {
      throw new Error('원장을 읽지 못했다(시험 주입)');
    };
    expect(await s.tick(DUE + TICK)).toEqual({ expired: 0, failed: 0 });
    expect(await s.tick(KST('2026-12-03T00:00:00'))).toEqual({ expired: 0, failed: 0 });
    expect(s.openAlerts()).toEqual([keyOf(batchId)]);
    ledger.listUnapproved = read;
    await s.tick(KST('2026-12-03T00:05:00'));
    expect(s.openAlerts()).toEqual([]);
  });

  test('F-06-3 NOTICE J-T47 ④ O-09 경보 원장에 쓰지 못한 바퀴의 경보를 다음 바퀴가 열고, 판매자에게는 다시 보내지 않는다', async () => {
    const s = await stage();
    const { batchId } = s.payment.add({ promoterIds: [randomUUID()] });
    s.table.broken = true;
    expect(await s.tick(DUE)).toEqual({ expired: 1, failed: 0 });
    expect(s.table.alerts).toEqual([]);
    expect((await ledgerOf(s.store).backlog()).undelivered.count).toBe(1);
    s.table.broken = false;
    await s.tick(DUE + TICK);
    expect(s.openAlerts()).toEqual([keyOf(batchId)]);
    expect(s.core.seen).toHaveLength(1);
    expect((await ledgerOf(s.store).backlog()).undelivered.count).toBe(0);
  });

  test('F-06-3 NOTICE J-T47 ④ O-09 배포 전에 이미 다 보냄으로 적힌 묶음도 첫 바퀴가 경보를 연다(판매자에게는 다시 보내지 않는다)', async () => {
    const s = await stage();
    const batchId = randomUUID();
    const old = ledgerOf(s.store);
    await old.open({ batchId, approvalId: null, pg: 'PORTONE', payoutDate: PAYOUT_DATE }, DUE);
    await old.confirm(batchId, { postponedPayoutDate: POSTPONED, promoterIds: ['promoter-a'], notifyRequired: true }, DUE);
    await old.recordDelivered(batchId, 'promoter-a');
    await old.recordAlerted(batchId, DUE);
    expect(await old.finishDelivery(batchId, DUE)).toBe(true);

    await s.tick(DUE + TICK);
    expect(s.table.alerts).toEqual([expect.objectContaining({ eventKey: keyOf(batchId), kind: KIND, detail: expect.objectContaining({ batchId, pg: 'PORTONE', postponedPayoutDate: POSTPONED }) })]);
    expect(s.core.seen).toEqual([]);
  });
});
