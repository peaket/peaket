// F-06-3 IR-02: 15시 만료의 답을 잃어도 지연 알림·경보가 빠지지 않는다(시험 담당, 2026-12-14). 계획 §4.1 U-01~U-17·U-23~U-26·U-29~U-39.
// 정본: docs/features/settlement.md §5.1 '만료 응답 유실'·§13 J-T44 ①~⑤·⑨, docs/data.md payout_expiry_attempt·§5, ADR-0452 '고침'.
// 무대는 payout-expiry-unknown-support.ts다: 진짜 PayoutApprovals·메모리 저장소와 payment 규칙을 지키는 짝 가짜, 시험이 움직이는 시계.
import { ProblemError } from '@peaket/platform';
import { describe, expect, test, vi } from 'vitest';
import { MemoryAuditChain } from '../src/modules/audit/index.js';
import { MemoryPayoutApprovalStore, PayoutApprovals, type ApprovalReauthVerifier, type PayoutApprovalRecord } from '../src/modules/payouts/index.js';
import {
  alertOf,
  approvalRow,
  type AttemptFailure,
  barrierOf,
  CLAIM,
  COMMANDER,
  DUE,
  FakePayment,
  KST,
  ledgerOf,
  noticesOf,
  notExpellable,
  notFound,
  Outbound,
  overlap,
  PAYOUT_DATE,
  type PlannedAttempt,
  plannedStore,
  POSTPONED,
  STALLED,
  TICK,
  timedOut,
} from './payout-expiry-unknown-support.js';

/** 승인 저장이 다른 파드에 지거나(false) 던지는 일을 넣는 저장소. 나머지는 진짜 메모리 저장소다 */
class LosingStore extends MemoryPayoutApprovalStore {
  loseNextSave = false;
  /** 이 승인의 저장은 늘 던진다(감사 쓰기 실패·잠금 시간 초과). 실제 저장소도 이때 던지고 아무것도 쓰지 않는다 */
  brokenSaveOf: string | undefined;
  override async save(record: PayoutApprovalRecord, audit?: Parameters<MemoryPayoutApprovalStore['save']>[1]): Promise<boolean> {
    if (this.loseNextSave) {
      this.loseNextSave = false;
      return false;
    }
    if (record.approvalId === this.brokenSaveOf) throw new Error('승인을 저장하지 못했다(시험 주입)');
    return super.save(record, audit);
  }
}

const reauth: ApprovalReauthVerifier = { verify: async () => ({ accountId: COMMANDER.accountId, factors: ['passkey'] }) };

/** 시험마다 새 무대. tick(시각)은 앱 시계와 만료 시각을 함께 옮긴다 */
const stage = () => {
  let wall = DUE;
  const clock = { now: () => wall, monotonicMs: () => wall };
  const audit = new MemoryAuditChain();
  const store = new LosingStore(audit);
  const payment = new FakePayment();
  const out = new Outbound();
  /** 같은 DB와 payment를 쓰는 다른 파드. 시각을 주면 그 시각에 멈춘 시계를 쓴다(시계가 어긋난 파드) */
  const pod = (skewedAtMs?: number) => new PayoutApprovals({ store, payments: payment, reauth, clock: skewedAtMs === undefined ? clock : { now: () => skewedAtMs, monotonicMs: () => skewedAtMs } });
  const app = pod();
  const tick = async (atMs: number, ports: Parameters<PayoutApprovals['expireDue']>[1] = out.ports(), by: PayoutApprovals = app) => {
    wall = atMs;
    return by.expireDue(atMs, ports);
  };
  return {
    app,
    audit,
    store,
    payment,
    out,
    pod,
    tick,
    /** 바퀴가 도는 도중에 앱 시계만 흘린다 */
    elapse: (ms: number) => {
      wall += ms;
    },
    openRows: async (): Promise<readonly PlannedAttempt[]> => ledgerOf(store).listOpen(1_000),
    expiredAudits: () => audit.entries.filter((e) => e.recordType === 'PAYOUT_APPROVAL_EXPIRED').length,
    /** 승인 행이 있는 묶음(갈래 A) */
    withApproval: async (o: Parameters<FakePayment['add']>[0] = {}) => {
      const batch = payment.add({ ...o, status: 'PENDING_APPROVAL' });
      const row = approvalRow({ batchId: batch.batchId, pg: batch.pg });
      await store.insert(row);
      return { batch, row };
    },
  };
};

const NOTHING = { expired: 0, failed: 0 };
const ONE_FAILED = { expired: 0, failed: 1 };
const ONE_EXPIRED = { expired: 1, failed: 0 };
const SILENT = { sent: [], opened: [] };
const outOf = (o: Outbound) => ({ sent: [...o.sent], opened: [...o.opened] });

describe('F-06-3 IR-02 ① 답을 잃으면 다음 바퀴가 다시 묻는다', () => {
  test('F-06-3 IR-02 J-T44 ① U-01 커밋 뒤 응답을 잃은 PREPARED 묶음은 다음 바퀴가 처음 날짜로 한 번 알린다 [ASVS v5.0.0-2.3.3]', async () => {
    const s = stage();
    // payment가 남긴 처음 날짜(12-03)를 ops가 계산하는 다음 영업일(12-02)과 다르게 둔다
    const batch = s.payment.add({ pg: 'PORTONE', promoterIds: ['promoter-b', 'promoter-a'], firstDate: '2026-12-03' });
    s.payment.failAfter.set(batch.batchId, [timedOut()]);

    expect(await s.tick(DUE)).toEqual(ONE_FAILED);
    // 잃은 자리가 커밋 뒤였다
    expect(s.payment.statusOf(batch.batchId)).toBe('EXPIRED');
    expect(outOf(s.out)).toEqual(SILENT);

    expect(await s.tick(DUE + TICK)).toEqual(ONE_EXPIRED);
    expect(s.out.sent).toEqual(noticesOf(batch.batchId, ['promoter-a', 'promoter-b'], { payoutDate: '2026-12-03' }));
    expect(s.out.opened).toEqual([alertOf(batch.batchId, { postponedPayoutDate: '2026-12-03', pg: 'PORTONE' })]);
    // 다시 부를 때도 요청은 지금과 같다(승인 행이 없으면 system:{묶음})
    const input = { approvalId: `system:${batch.batchId}`, postponedPayoutDate: POSTPONED };
    expect(s.payment.calls).toEqual([
      { batchId: batch.batchId, input },
      { batchId: batch.batchId, input },
    ]);

    s.out.clear();
    expect(await s.tick(DUE + 2 * TICK)).toEqual(NOTHING);
    expect(s.payment.calls).toHaveLength(2);
    expect(outOf(s.out)).toEqual(SILENT);
    expect(s.payment.transitions).toBe(1);
  });

  test('F-06-3 IR-02 J-T44 ① U-01 시도는 payment를 부르기 전에 REQUESTED로 적혀 있고, 답을 잃으면 그대로 남는다', async () => {
    const s = stage();
    const batch = s.payment.add();
    s.payment.failAfter.set(batch.batchId, [timedOut()]);
    const during: (readonly PlannedAttempt[])[] = [];
    s.payment.onExpire = async () => {
      during.push(await s.openRows());
    };

    await s.tick(DUE);
    const want = { batchId: batch.batchId, approvalId: null, pg: 'TOSS', payoutDate: PAYOUT_DATE, status: 'REQUESTED', attempts: 1, requestedAtMs: DUE };
    expect(during).toEqual([[expect.objectContaining({ ...want, lastError: null })]]);
    expect(await s.openRows()).toEqual([expect.objectContaining({ ...want, lastError: 'NO_RESPONSE' })]);

    await s.tick(DUE + TICK);
    // 두 번째 시도도 부르기 전에 적히고, 모르기 시작한 시각은 처음 그대로다
    expect(during[1]).toEqual([expect.objectContaining({ status: 'REQUESTED', attempts: 2, requestedAtMs: DUE })]);
    expect(await s.openRows()).toEqual([]);
  });

  test('F-06-3 IR-02 J-T44 ① U-02 요청이 닿지 않은 묶음은 다음 바퀴가 실제로 만료하고 한 번 알린다', async () => {
    const s = stage();
    const batch = s.payment.add();
    s.payment.failBefore.set(batch.batchId, [timedOut()]);

    expect(await s.tick(DUE)).toEqual(ONE_FAILED);
    expect(s.payment.statusOf(batch.batchId)).toBe('PREPARED');
    expect(await s.openRows()).toEqual([expect.objectContaining({ batchId: batch.batchId, status: 'REQUESTED' })]);

    expect(await s.tick(DUE + TICK)).toEqual(ONE_EXPIRED);
    expect(s.payment.statusOf(batch.batchId)).toBe('EXPIRED');
    // 남은 시도와 PREPARED 목록 양쪽에 있어도 한 바퀴에 한 번만 부른다
    expect(s.payment.calls).toHaveLength(2);
    expect(s.out.sent).toEqual(noticesOf(batch.batchId, ['promoter-a', 'promoter-b']));
    expect(s.out.opened).toEqual([alertOf(batch.batchId)]);
  });

  test('F-06-3 IR-02 J-T44 ① U-02 계속 닿지 않아도 한 바퀴에 한 번만 부르고 한 번만 실패로 센다', async () => {
    const s = stage();
    const batch = s.payment.add();
    s.payment.failBefore.set(batch.batchId, [timedOut(), timedOut(), timedOut()]);
    for (const n of [0, 1, 2]) {
      expect(await s.tick(DUE + n * TICK)).toEqual(ONE_FAILED);
      expect(s.payment.calls).toHaveLength(n + 1);
    }
    expect(await s.openRows()).toEqual([expect.objectContaining({ status: 'REQUESTED', attempts: 3, requestedAtMs: DUE, lastAttemptAtMs: DUE + 2 * TICK })]);
    expect(outOf(s.out)).toEqual(SILENT);
  });

  test('F-06-3 IR-02 J-T44 ① U-03 PREPARED 목록을 읽지 못해도 남은 시도를 다시 묻고 알린다', async () => {
    const s = stage();
    const batch = s.payment.add();
    s.payment.failAfter.set(batch.batchId, [timedOut()]);
    await s.tick(DUE);

    s.payment.listFailures.push(new Error('지급 묶음 목록을 읽지 못했다(시험 주입)'));
    expect(await s.tick(DUE + TICK)).toEqual(ONE_EXPIRED);
    // 목록 읽기가 실제로 실패했다
    expect(s.payment.listFailures).toEqual([]);
    expect(s.out.sent).toEqual(noticesOf(batch.batchId, ['promoter-a', 'promoter-b']));
    expect(s.out.opened).toEqual([alertOf(batch.batchId)]);
  });

  test('F-06-3 IR-02 J-T44 ① U-04 남은 시도도 기한 1ms 전에는 부르지 않고 15:00 정각에는 부른다', async () => {
    const s = stage();
    const batch = s.payment.add();
    await s.payment.expireBatch(batch.batchId, { approvalId: 'system', postponedPayoutDate: POSTPONED });
    s.payment.calls.length = 0;
    // 시계가 앞선 파드가 적고 멈춘 시도. 그 묶음은 이미 만료돼 PREPARED 목록에 없다
    await ledgerOf(s.store).open({ batchId: batch.batchId, approvalId: null, pg: 'TOSS', payoutDate: PAYOUT_DATE }, DUE - 60_000);

    expect(await s.tick(KST('2026-11-30T14:59:59.999'))).toEqual(NOTHING);
    expect(s.payment.calls).toEqual([]);
    expect(await s.tick(KST('2026-11-30T15:00:00.000'))).toEqual(ONE_EXPIRED);
    expect(s.payment.calls).toHaveLength(1);
    expect(s.out.sent).toEqual(noticesOf(batch.batchId, ['promoter-a', 'promoter-b']));
  });

  test('F-06-3 IR-02 J-T44 ① F5 확인한 답을 적지 못하면 모름으로 세고 다음 바퀴가 처음 답으로 한 번 알린다', async () => {
    const s = stage();
    const batch = s.payment.add({ firstDate: '2026-12-03' });
    vi.spyOn(ledgerOf(s.store), 'confirm').mockImplementationOnce(async () => {
      throw new Error('원장에 쓰지 못했다(시험 주입)');
    });

    expect(await s.tick(DUE)).toEqual(ONE_FAILED);
    expect(s.payment.statusOf(batch.batchId)).toBe('EXPIRED');
    expect(outOf(s.out)).toEqual(SILENT);

    expect(await s.tick(DUE + TICK)).toEqual(ONE_EXPIRED);
    expect(s.out.sent).toEqual(noticesOf(batch.batchId, ['promoter-a', 'promoter-b'], { payoutDate: '2026-12-03' }));
    expect(s.out.opened).toEqual([alertOf(batch.batchId, { postponedPayoutDate: '2026-12-03' })]);
  });
});

const problem = (type: string, status: number) => new ProblemError({ type, status, title: '시험이 고른 payment 오류' });

/** settlement §5.1 '답을 셋으로 가른다'와 계획 §2.4 '실패 이름' */
const unknownFailures: readonly { name: string; make: () => unknown; lastError: AttemptFailure }[] = [
  { name: '409 다른 이름(payout-batch-not-releasable)', make: () => problem('payout-batch-not-releasable', 409), lastError: 'REJECTED' },
  { name: '409 이름 모름(payout-request-rejected)', make: () => problem('payout-request-rejected', 409), lastError: 'REJECTED' },
  { name: '404(반려한 승인 없음)', make: () => notFound(), lastError: 'REJECTED' },
  { name: '상태가 다른 payout-batch-not-expellable(422)', make: () => problem('payout-batch-not-expellable', 422), lastError: 'REJECTED' },
  { name: '400', make: () => problem('invalid-query', 400), lastError: 'REJECTED' },
  { name: '401', make: () => problem('unauthorized', 401), lastError: 'REJECTED' },
  { name: '403', make: () => problem('forbidden', 403), lastError: 'REJECTED' },
  { name: '422', make: () => problem('invalid-query', 422), lastError: 'REJECTED' },
  { name: '429', make: () => problem('rate-limited', 429), lastError: 'REJECTED' },
  { name: '503', make: () => problem('payout-dependency-unavailable', 503), lastError: 'UNAVAILABLE' },
  { name: '504', make: () => problem('deadline-exceeded', 504), lastError: 'UNAVAILABLE' },
  { name: '시간 초과', make: () => timedOut(), lastError: 'NO_RESPONSE' },
  { name: '연결 끊김', make: () => new TypeError('fetch failed', { cause: new Error('ECONNRESET') }), lastError: 'NO_RESPONSE' },
  { name: '잘린 본문', make: () => new SyntaxError('Unexpected end of JSON input'), lastError: 'NO_RESPONSE' },
];

/** 모양이 틀린 200(계획 §2.4 '모양이 맞는 답') */
const badShapes: readonly { name: string; reply: (batchId: string) => unknown }[] = [
  { name: 'status가 PREPARED', reply: (batchId) => ({ batchId, status: 'PREPARED', postponedPayoutDate: POSTPONED, promoterIds: ['promoter-a'], firstExpiry: true }) },
  { name: 'status 없음', reply: (batchId) => ({ batchId, postponedPayoutDate: POSTPONED, promoterIds: ['promoter-a'], firstExpiry: true }) },
  { name: '날짜 없음', reply: (batchId) => ({ batchId, status: 'EXPIRED', promoterIds: ['promoter-a'], firstExpiry: true }) },
  { name: '날짜 꼴 아님(빗금)', reply: (batchId) => ({ batchId, status: 'EXPIRED', postponedPayoutDate: '2026/12/02', promoterIds: ['promoter-a'], firstExpiry: true }) },
  { name: '날짜 뒤에 시각이 붙음', reply: (batchId) => ({ batchId, status: 'EXPIRED', postponedPayoutDate: '2026-12-02T00:00:00Z', promoterIds: ['promoter-a'], firstExpiry: true }) },
  { name: '목록이 글자', reply: (batchId) => ({ batchId, status: 'EXPIRED', postponedPayoutDate: POSTPONED, promoterIds: 'promoter-a', firstExpiry: true }) },
  { name: '목록에 글자 아닌 값', reply: (batchId) => ({ batchId, status: 'EXPIRED', postponedPayoutDate: POSTPONED, promoterIds: ['promoter-a', 7], firstExpiry: true }) },
  { name: '본문이 null', reply: () => null },
];

describe('F-06-3 IR-02 ② 확인·거절·모름을 가른다', () => {
  test.each(unknownFailures)('F-06-3 IR-02 J-T44 ② U-05 답이 모름($name)이면 다음 바퀴가 다시 부른다 [ASVS v5.0.0-16.5.3]', async ({ make, lastError }) => {
    const s = stage();
    const batch = s.payment.add();
    // 전이를 저장한 뒤의 오류로 두어 PREPARED 목록이 대신 다시 부르지 못하게 한다
    s.payment.failAfter.set(batch.batchId, [make()]);

    expect(await s.tick(DUE)).toEqual(ONE_FAILED);
    expect(outOf(s.out)).toEqual(SILENT);

    expect(await s.tick(DUE + TICK)).toEqual(ONE_EXPIRED);
    expect(s.payment.calls).toHaveLength(2);
    expect(s.out.sent).toEqual(noticesOf(batch.batchId, ['promoter-a', 'promoter-b']));

    // 실패 이름만 남긴다(원문은 넣지 않는다, docs/data.md)
    const again = s.payment.add();
    s.payment.failAfter.set(again.batchId, [make()]);
    await s.tick(DUE + 2 * TICK);
    expect(await s.openRows()).toEqual([expect.objectContaining({ batchId: again.batchId, status: 'REQUESTED', lastError })]);
  });

  test('F-06-3 IR-02 J-T44 ② U-05 409 payout-batch-not-expellable은 거절이라 닫고, 목록에 없으면 다시 부르지 않는다 [ASVS v5.0.0-16.5.3]', async () => {
    const s = stage();
    const batch = s.payment.add();
    s.payment.failAfter.set(batch.batchId, [notExpellable()]);

    expect(await s.tick(DUE)).toEqual(ONE_FAILED);
    expect(await s.openRows()).toEqual([]);

    expect(await s.tick(DUE + TICK)).toEqual(NOTHING);
    expect(s.payment.calls).toHaveLength(1);
    expect(outOf(s.out)).toEqual(SILENT);
  });

  test('F-06-3 IR-02 J-T44 ② U-05 승인 행이 있는 묶음도 모름이면 승인을 대기로 두고 같은 승인 ID로 다시 묻는다', async () => {
    const s = stage();
    const { batch, row } = await s.withApproval();
    s.payment.failAfter.set(batch.batchId, [timedOut()]);

    expect(await s.tick(DUE)).toEqual(ONE_FAILED);
    expect(await s.store.find(row.approvalId)).toMatchObject({ status: 'PENDING_APPROVAL', version: 1 });
    expect(await s.openRows()).toEqual([expect.objectContaining({ batchId: batch.batchId, approvalId: row.approvalId, status: 'REQUESTED', lastError: 'NO_RESPONSE' })]);

    expect(await s.tick(DUE + TICK)).toEqual(ONE_EXPIRED);
    expect(s.payment.calls.map((c) => c.input.approvalId)).toEqual([row.approvalId, row.approvalId]);
    expect(await s.store.find(row.approvalId)).toMatchObject({ status: 'EXPIRED', version: 2 });
    expect(s.out.sent).toEqual(noticesOf(batch.batchId, ['promoter-a', 'promoter-b'], { approvalId: row.approvalId }));
    expect(s.out.opened).toEqual([alertOf(batch.batchId, { approvalId: row.approvalId })]);
  });

  test('F-06-3 IR-02 J-T44 ② U-05b 답을 모르는 동안 반려한 묶음은 404를 받으면 거절로 닫힌다', async () => {
    const s = stage();
    const { batch, row } = await s.withApproval();
    s.payment.failBefore.set(batch.batchId, [timedOut()]);
    expect(await s.tick(DUE)).toEqual(ONE_FAILED);

    // 운영자의 실제 반려 길: payment가 묶음을 지운 뒤 승인이 REJECTED로 저장된다
    await s.app.reject(row.approvalId, COMMANDER, '대상이 틀렸다');
    expect(s.payment.statusOf(batch.batchId)).toBeUndefined();
    expect(await s.openRows()).toHaveLength(1);

    expect(await s.tick(DUE + TICK)).toEqual(ONE_FAILED);
    expect(s.payment.calls).toHaveLength(2);
    expect(await s.openRows()).toEqual([]);

    expect(await s.tick(DUE + 2 * TICK)).toEqual(NOTHING);
    expect(s.payment.calls).toHaveLength(2);
    expect(outOf(s.out)).toEqual(SILENT);
  });

  test('F-06-3 IR-02 J-T44 ② U-05b 승인 ID가 원장에 없던 묶음도 반려로 사라졌으면 닫힌다', async () => {
    const s = stage();
    const batch = s.payment.add();
    s.payment.failBefore.set(batch.batchId, [timedOut()]);
    await s.tick(DUE);
    expect(await s.openRows()).toEqual([expect.objectContaining({ approvalId: null })]);
    // 그 뒤 승인 행이 생기고 곧 반려됐다
    s.payment.batches.delete(batch.batchId);
    await s.store.insert(approvalRow({ batchId: batch.batchId, status: 'REJECTED' }));

    expect(await s.tick(DUE + TICK)).toEqual(ONE_FAILED);
    expect(await s.openRows()).toEqual([]);
    expect(await s.tick(DUE + 2 * TICK)).toEqual(NOTHING);
    expect(s.payment.calls).toHaveLength(2);
  });

  test.each(['APPROVED', 'EXECUTING', 'DONE', 'FAILED', 'EXPIRED', '없음'] as const)('F-06-3 IR-02 J-T44 ② U-05b 그 묶음의 승인 상태(%s)가 REJECTED가 아니면 404는 모름이라 계속 묻는다', async (status) => {
    const s = stage();
    const batch = s.payment.add();
    s.payment.failBefore.set(batch.batchId, [timedOut()]);
    await s.tick(DUE);
    s.payment.batches.delete(batch.batchId);
    if (status !== '없음') await s.store.insert(approvalRow({ batchId: batch.batchId, status }));
    // 다른 묶음의 반려는 이 묶음의 증거가 아니다
    await s.store.insert(approvalRow({ status: 'REJECTED' }));

    expect(await s.tick(DUE + TICK)).toEqual(ONE_FAILED);
    expect(await s.openRows()).toEqual([expect.objectContaining({ batchId: batch.batchId, status: 'REQUESTED', lastError: 'REJECTED', attempts: 2 })]);
    expect(await s.tick(DUE + 2 * TICK)).toEqual(ONE_FAILED);
    expect(s.payment.calls).toHaveLength(3);
  });

  test('F-06-3 IR-02 J-T44 ② U-05b 승인이 대기 중인데 묶음이 사라져 404면(F15) 거절로 닫거나 승인을 만료로 바꾸지 않고 처음 시각부터 계속 묻는다 [ASVS v5.0.0-16.5.3]', async () => {
    const s = stage();
    const { batch, row } = await s.withApproval();
    // 반려가 payment의 묶음은 지웠는데 승인 저장 전에 멈췄다
    s.payment.batches.delete(batch.batchId);

    for (const [n, atMs] of [DUE, DUE + TICK].entries()) {
      expect(await s.tick(atMs)).toEqual(ONE_FAILED);
      expect(s.payment.calls).toHaveLength(n + 1);
    }
    expect(await s.openRows()).toEqual([expect.objectContaining({ batchId: batch.batchId, approvalId: row.approvalId, status: 'REQUESTED', attempts: 2, requestedAtMs: DUE, lastError: 'REJECTED' })]);
    expect(await s.store.find(row.approvalId)).toEqual(row);
    expect(s.audit.entries).toEqual([]);
    expect(outOf(s.out)).toEqual(SILENT);
  });

  test.each(badShapes)('F-06-3 IR-02 J-T44 ② U-06 모양이 틀린 200($name)은 만료로 세지 않고 다음 바퀴가 다시 묻는다 [ASVS v5.0.0-16.5.3]', async ({ reply }) => {
    const s = stage();
    const batch = s.payment.add();
    s.payment.badReplies.set(batch.batchId, [reply(batch.batchId)]);

    expect(await s.tick(DUE)).toEqual(ONE_FAILED);
    expect(outOf(s.out)).toEqual(SILENT);

    expect(await s.tick(DUE + TICK)).toEqual(ONE_EXPIRED);
    expect(s.out.sent).toEqual(noticesOf(batch.batchId, ['promoter-a', 'promoter-b']));
    expect(s.out.opened).toEqual([alertOf(batch.batchId)]);

    const again = s.payment.add();
    s.payment.badReplies.set(again.batchId, [reply(again.batchId)]);
    await s.tick(DUE + 2 * TICK);
    expect(await s.openRows()).toEqual([expect.objectContaining({ batchId: again.batchId, status: 'REQUESTED', lastError: 'BAD_REPLY' })]);
  });

  test.each(badShapes)('F-06-3 IR-02 J-T44 ② U-06 승인 행이 있는 묶음도 모양이 틀린 200($name)이면 승인을 EXPIRED로 바꾸지 않는다', async ({ reply }) => {
    const s = stage();
    const { batch, row } = await s.withApproval();
    s.payment.badReplies.set(batch.batchId, [reply(batch.batchId)]);

    expect(await s.tick(DUE)).toEqual(ONE_FAILED);
    expect(await s.store.find(row.approvalId)).toMatchObject({ status: 'PENDING_APPROVAL', version: 1 });
    expect(s.expiredAudits()).toBe(0);
    expect(outOf(s.out)).toEqual(SILENT);
  });

  test('F-06-3 IR-02 J-T44 ② U-07 거절된 묶음이 다시 PREPARED로 보이면 새 시도로 열고, 첫 만료가 아니면 알리지 않는다', async () => {
    const s = stage();
    const batch = s.payment.add();
    s.payment.failBefore.set(batch.batchId, [notExpellable()]);
    expect(await s.tick(DUE)).toEqual(ONE_FAILED);

    const during: (readonly PlannedAttempt[])[] = [];
    s.payment.onExpire = async (batchId) => {
      // 목록을 읽은 뒤 다른 ops가 먼저 만료하고 알렸다
      s.payment.onExpire = undefined;
      during.push(await s.openRows());
      await s.payment.expireBatch(batchId, { approvalId: 'system', postponedPayoutDate: POSTPONED });
    };
    expect(await s.tick(DUE + TICK)).toEqual(ONE_EXPIRED);
    expect(during).toEqual([[expect.objectContaining({ batchId: batch.batchId, status: 'REQUESTED', attempts: 1, requestedAtMs: DUE + TICK })]]);
    expect(outOf(s.out)).toEqual(SILENT);
    expect(await s.openRows()).toEqual([]);
  });
});

/** 승인이 없거나 어느 상태든 같은 보내기를 본다(계획 D-04, §2.4 단계 2는 승인 상태를 보지 않는다). 단언은 같고 승인 ID와 승인 행의 끝만 다르다 */
const branches: readonly { branch: string; approval: Partial<PayoutApprovalRecord> | undefined }[] = [
  { branch: '승인 행이 없는 묶음', approval: undefined },
  { branch: '승인이 대기 중인 묶음', approval: { status: 'PENDING_APPROVAL' } },
  { branch: '승인이 FAILED인 묶음', approval: { status: 'FAILED', failure: '지급을 시작하지 못했다', version: 3, approverId: COMMANDER.accountId } },
  { branch: '승인이 멈춘 EXECUTING인 묶음', approval: { status: 'EXECUTING', version: 2, approverId: COMMANDER.accountId, updatedAt: new Date(DUE - STALLED) } },
];
const prepare = async (s: ReturnType<typeof stage>, approval: (typeof branches)[number]['approval'], promoterIds: readonly string[]) => {
  const { batchId } = s.payment.add({ promoterIds, status: approval ? 'PENDING_APPROVAL' : 'PREPARED' });
  const row = approval && approvalRow({ batchId, ...approval });
  if (row) await s.store.insert(row);
  /** 대기 승인만 EXPIRED가 되고, FAILED·EXECUTING 승인 행은 한 칸도 바뀌지 않는다 */
  const closed = row?.status === 'PENDING_APPROVAL' ? expect.objectContaining({ status: 'EXPIRED', version: row.version + 1 }) : row;
  return { batchId, approvalId: row?.approvalId, approvalNow: async () => (row ? s.store.find(row.approvalId) : undefined), closed };
};
const idOf = (approvalId: string | undefined) => (approvalId === undefined ? {} : { approvalId });

describe('F-06-3 IR-02 ③ 실패한 것만, 한 파드만 다시 보낸다', () => {
  test.each(branches)('F-06-3 IR-02 J-T44 ③ U-08 $branch: 한 판매자가 실패하면 다음 바퀴는 그 판매자에게만 보낸다', async ({ approval }) => {
    const s = stage();
    const { batchId, approvalId, approvalNow, closed } = await prepare(s, approval, ['promoter-a', 'promoter-b', 'promoter-c']);
    s.out.failSend.set('promoter-b', 1);

    // 발송 실패는 만료 실패로 세지 않는다
    expect(await s.tick(DUE)).toEqual(ONE_EXPIRED);
    expect(s.out.sent).toEqual(noticesOf(batchId, ['promoter-a', 'promoter-c'], idOf(approvalId)));
    expect(s.out.opened).toEqual([alertOf(batchId, idOf(approvalId))]);

    s.out.clear();
    expect(await s.tick(DUE + TICK)).toEqual(NOTHING);
    expect(s.out.sent).toEqual(noticesOf(batchId, ['promoter-b'], idOf(approvalId)));
    expect(s.out.opened).toEqual([]);
    expect(s.payment.calls).toHaveLength(1);
    expect(await approvalNow()).toEqual(closed);

    s.out.clear();
    expect(await s.tick(DUE + 2 * TICK)).toEqual(NOTHING);
    expect(outOf(s.out)).toEqual(SILENT);
  });

  test('F-06-3 IR-02 J-T44 ③ U-08 발송 실패는 NOTIFY_FAILED로 남고 모두 보내면 열린 행이 없다', async () => {
    const s = stage();
    const batch = s.payment.add();
    s.out.failSend.set('promoter-a', 2);
    await s.tick(DUE);
    expect(await s.openRows()).toEqual([
      expect.objectContaining({ batchId: batch.batchId, status: 'CONFIRMED', lastError: 'NOTIFY_FAILED', deliveredPromoterIds: ['promoter-b'], alertedAtMs: DUE, notifiedAtMs: null }),
    ]);
    await s.tick(DUE + TICK);
    expect(await s.openRows()).toHaveLength(1);
    await s.tick(DUE + 2 * TICK);
    expect(await s.openRows()).toEqual([]);
    expect(s.out.sent).toEqual([...noticesOf(batch.batchId, ['promoter-b']), ...noticesOf(batch.batchId, ['promoter-a'])]);
  });

  test.each(branches)('F-06-3 IR-02 J-T44 ③ U-09 $branch: 경보가 실패하면 다음 바퀴는 경보만 다시 연다', async ({ approval }) => {
    const s = stage();
    const { batchId, approvalId, approvalNow, closed } = await prepare(s, approval, ['promoter-a', 'promoter-b']);
    s.out.failOpen = 1;

    expect(await s.tick(DUE)).toEqual(ONE_EXPIRED);
    expect(s.out.sent).toEqual(noticesOf(batchId, ['promoter-a', 'promoter-b'], idOf(approvalId)));
    expect(s.out.opened).toEqual([]);

    s.out.clear();
    expect(await s.tick(DUE + TICK)).toEqual(NOTHING);
    expect(s.out.sent).toEqual([]);
    expect(s.out.opened).toEqual([alertOf(batchId, idOf(approvalId))]);
    expect(s.payment.calls).toHaveLength(1);
    expect(await approvalNow()).toEqual(closed);

    s.out.clear();
    expect(await s.tick(DUE + 2 * TICK)).toEqual(NOTHING);
    expect(outOf(s.out)).toEqual(SILENT);
    expect(await s.openRows()).toEqual([]);
  });

  test('F-06-3 IR-02 J-T44 ③ U-10 답을 모르던 묶음을 두 파드가 함께 다시 물어도 판매자마다 한 번·경보 한 번이다 [ASVS v5.0.0-2.3.4]', async () => {
    const s = stage();
    const batch = s.payment.add();
    s.payment.failAfter.set(batch.batchId, [timedOut()]);
    await s.tick(DUE);
    expect(await s.openRows()).toHaveLength(1);
    // 두 파드가 모두 payment에 들어온 뒤에 답을 준다
    s.payment.onExpire = barrierOf(2);
    const [podA, podB] = [s.pod(), s.pod()];

    await overlap(
      (hold) => s.tick(DUE + TICK, s.out.ports(hold), podA),
      (hold) => s.tick(DUE + TICK, s.out.ports(hold), podB),
    );
    expect(s.payment.calls).toHaveLength(3);
    expect(s.out.sent).toEqual(noticesOf(batch.batchId, ['promoter-a', 'promoter-b']));
    expect(s.out.opened).toEqual([alertOf(batch.batchId)]);
  });

  test('F-06-3 IR-02 J-T44 ③ U-10 처음 만료를 두 파드가 함께 해도 판매자마다 한 번·경보 한 번이다 [ASVS v5.0.0-2.3.4]', async () => {
    const s = stage();
    const batch = s.payment.add();
    s.payment.onExpire = barrierOf(2);
    const [podA, podB] = [s.pod(), s.pod()];
    await overlap(
      (hold) => s.tick(DUE, s.out.ports(hold), podA),
      (hold) => s.tick(DUE, s.out.ports(hold), podB),
    );
    expect(s.payment.calls).toHaveLength(2);
    expect(s.payment.transitions).toBe(1);
    expect(s.out.sent).toEqual(noticesOf(batch.batchId, ['promoter-a', 'promoter-b']));
    expect(s.out.opened).toEqual([alertOf(batch.batchId)]);
  });

  test('F-06-3 IR-02 J-T44 ③ U-10 덜 보낸 묶음을 두 파드가 함께 이어 보내도 남은 것만 한 번 나간다 [ASVS v5.0.0-2.3.4]', async () => {
    const s = stage();
    const batch = s.payment.add();
    s.out.failSend.set('promoter-b', 1);
    s.out.failOpen = 1;
    await s.tick(DUE);
    s.out.clear();
    const [podA, podB] = [s.pod(), s.pod()];
    await overlap(
      (hold) => s.tick(DUE + TICK, s.out.ports(hold), podA),
      (hold) => s.tick(DUE + TICK, s.out.ports(hold), podB),
    );
    expect(s.out.sent).toEqual(noticesOf(batch.batchId, ['promoter-b']));
    expect(s.out.opened).toEqual([alertOf(batch.batchId)]);
    expect(s.payment.calls).toHaveLength(1);
  });

  test('F-06-3 IR-02 J-T44 ③ U-11 잡은 시간이 2분에서 1ms 모자라면 다른 파드가 보내지 않고 정각이면 이어 보낸다', async () => {
    const s = stage();
    const batch = s.payment.add();
    await s.payment.expireBatch(batch.batchId, { approvalId: 'system', postponedPayoutDate: POSTPONED });
    s.payment.calls.length = 0;
    // 다른 파드가 확인하고 보내기를 잡은 채 멈췄다
    const ledger = ledgerOf(s.store);
    await ledger.open({ batchId: batch.batchId, approvalId: null, pg: 'TOSS', payoutDate: PAYOUT_DATE }, DUE);
    await ledger.confirm(batch.batchId, { postponedPayoutDate: POSTPONED, promoterIds: ['promoter-a', 'promoter-b'], notifyRequired: true }, DUE);
    expect(await ledger.claimDelivery(batch.batchId, DUE)).toMatchObject({ batchId: batch.batchId });

    expect(await s.tick(DUE + CLAIM - 1)).toEqual(NOTHING);
    expect(outOf(s.out)).toEqual(SILENT);
    expect(await s.tick(DUE + CLAIM)).toEqual(NOTHING);
    expect(s.out.sent).toEqual(noticesOf(batch.batchId, ['promoter-a', 'promoter-b']));
    expect(s.out.opened).toEqual([alertOf(batch.batchId)]);
    expect(s.payment.calls).toEqual([]);
  });

  test('F-06-3 IR-02 J-T44 ③ U-11 잡은 시간은 바퀴를 시작한 때가 아니라 잡는 순간부터 2분이다', async () => {
    const s = stage();
    s.payment.add({ promoterIds: ['promoter-a'] });
    // 만료 호출이 시간 초과를 거듭해 바퀴가 2분을 넘긴 모습
    s.payment.onExpire = async () => s.elapse(CLAIM);
    const during: (number | null)[] = [];
    await s.tick(DUE, s.out.ports(async () => {
      during.push(...(await s.openRows()).map((r) => r.notifyClaimedUntilMs));
    }));
    // 알림 하나와 경보 하나를 보내는 동안
    expect(during).toEqual([DUE + CLAIM + CLAIM, DUE + CLAIM + CLAIM]);
  });

  test('F-06-3 IR-02 J-T44 ③ F8 보낸 뒤 기록하지 못하면 그 판매자에게만 같은 중복 열쇠로 한 번 더 간다', async () => {
    const s = stage();
    const batch = s.payment.add();
    const ledger = ledgerOf(s.store);
    const real = ledger.recordDelivered.bind(ledger);
    let lost = 0;
    vi.spyOn(ledger, 'recordDelivered').mockImplementation(async (batchId, promoterId) => {
      if (promoterId === 'promoter-a' && lost === 0) {
        lost += 1;
        throw new Error('원장에 쓰지 못했다(시험 주입)');
      }
      return real(batchId, promoterId);
    });

    expect(await s.tick(DUE)).toEqual(ONE_EXPIRED);
    expect(lost).toBe(1);
    expect(await s.tick(DUE + TICK)).toEqual(NOTHING);
    expect(await s.tick(DUE + 2 * TICK)).toEqual(NOTHING);
    const [a, b] = noticesOf(batch.batchId, ['promoter-a', 'promoter-b']);
    expect(s.out.sent.filter((n) => n.dedupeKey === a!.dedupeKey)).toEqual([a, a]);
    expect(s.out.sent.filter((n) => n.dedupeKey === b!.dedupeKey)).toEqual([b]);
    expect(s.out.opened).toEqual([alertOf(batch.batchId)]);
    expect(await s.openRows()).toEqual([]);
  });

  test('F-06-3 IR-02 J-T44 ③ F8 경보를 연 뒤 기록하지 못하면 다음 바퀴에 경보만 한 번 더 열리고 닫힌다', async () => {
    const s = stage();
    const batch = s.payment.add();
    vi.spyOn(ledgerOf(s.store), 'recordAlerted').mockImplementationOnce(async () => {
      throw new Error('원장에 쓰지 못했다(시험 주입)');
    });

    expect(await s.tick(DUE)).toEqual(ONE_EXPIRED);
    expect(outOf(s.out)).toEqual({ sent: noticesOf(batch.batchId, ['promoter-a', 'promoter-b']), opened: [alertOf(batch.batchId)] });
    expect(await s.openRows()).toEqual([expect.objectContaining({ status: 'CONFIRMED', alertedAtMs: null, notifiedAtMs: null })]);

    s.out.clear();
    expect(await s.tick(DUE + TICK)).toEqual(NOTHING);
    expect(outOf(s.out)).toEqual({ sent: [], opened: [alertOf(batch.batchId)] });
    expect(await s.openRows()).toEqual([]);
  });

  test('F-06-3 IR-02 J-T44 ③ F10 다 보낸 뒤 끝을 적지 못해도 같은 바퀴의 다음 묶음을 만료·알림하고, 다음 바퀴는 보낼 것 없이 닫는다', async () => {
    const s = stage();
    const batches = [s.payment.add({ promoterIds: ['promoter-a'] }), s.payment.add({ promoterIds: ['promoter-b'] })];
    // 먼저 처리되는 묶음의 끝 쓰기만 실패한다
    vi.spyOn(ledgerOf(s.store), 'finishDelivery').mockImplementationOnce(async () => {
      throw new Error('원장에 쓰지 못했다(시험 주입)');
    });
    expect(await s.tick(DUE)).toEqual({ expired: 2, failed: 0 });
    expect(batches.map((b) => s.payment.statusOf(b.batchId))).toEqual(['EXPIRED', 'EXPIRED']);
    expect(s.out.sent.map((n) => n.dedupeKey).sort()).toEqual([`payout-postponed:${batches[0]!.batchId}:promoter-a`, `payout-postponed:${batches[1]!.batchId}:promoter-b`].sort());
    expect(s.out.opened).toEqual(batches.map((b) => alertOf(b.batchId)));
    expect(await s.openRows()).toEqual([expect.objectContaining({ status: 'CONFIRMED', notifiedAtMs: null })]);
    s.out.clear();
    expect(await s.tick(DUE + TICK)).toEqual(NOTHING);
    expect(outOf(s.out)).toEqual(SILENT);
    expect(await s.openRows()).toEqual([]);
  });

  test.each([
    { name: '둘 다', first: (): Parameters<PayoutApprovals['expireDue']>[1] => ({}), sentFirst: false, openedFirst: false },
    { name: '알림 포트가', first: (o: Outbound) => ({ alerts: o.ports().alerts }), sentFirst: false, openedFirst: true },
    { name: '경보 포트가', first: (o: Outbound) => ({ notifier: o.ports().notifier }), sentFirst: true, openedFirst: false },
  ])('F-06-3 IR-02 J-T44 ③ U-17 $name 없으면 보낸 것으로 적지 않고, 포트가 생기면 남은 것이 한 번 나간다', async ({ first, sentFirst, openedFirst }) => {
    const s = stage();
    const batch = s.payment.add();
    const notices = noticesOf(batch.batchId, ['promoter-a', 'promoter-b']);

    expect(await s.tick(DUE, first(s.out))).toEqual(ONE_EXPIRED);
    expect(outOf(s.out)).toEqual({ sent: sentFirst ? notices : [], opened: openedFirst ? [alertOf(batch.batchId)] : [] });

    expect(await s.tick(DUE + TICK)).toEqual(NOTHING);
    expect(outOf(s.out)).toEqual({ sent: notices, opened: [alertOf(batch.batchId)] });
    expect(await s.tick(DUE + 2 * TICK)).toEqual(NOTHING);
    expect(outOf(s.out)).toEqual({ sent: notices, opened: [alertOf(batch.batchId)] });
  });
});

describe('F-06-3 IR-02 ④ 승인 행이 있는 묶음', () => {
  test('F-06-3 IR-02 J-T44 ④ U-12 승인이 EXPIRED로 저장되기 전에는 알리지 않고 저장된 바퀴에 한 번 알린다', async () => {
    const s = stage();
    const { batch, row } = await s.withApproval();
    s.store.loseNextSave = true;

    expect(await s.tick(DUE)).toEqual(ONE_FAILED);
    expect(await s.store.find(row.approvalId)).toMatchObject({ status: 'PENDING_APPROVAL' });
    expect(outOf(s.out)).toEqual(SILENT);
    // F6: 확인은 원장에 남고 보내기만 남았다
    expect(await s.openRows()).toEqual([expect.objectContaining({ batchId: batch.batchId, status: 'CONFIRMED', notifyRequired: true, notifiedAtMs: null })]);

    expect(await s.tick(DUE + TICK)).toEqual(ONE_EXPIRED);
    expect(await s.store.find(row.approvalId)).toMatchObject({ status: 'EXPIRED', version: 2 });
    expect(s.out.sent).toEqual(noticesOf(batch.batchId, ['promoter-a', 'promoter-b'], { approvalId: row.approvalId }));
    expect(s.out.opened).toEqual([alertOf(batch.batchId, { approvalId: row.approvalId })]);
    expect(await s.tick(DUE + 2 * TICK)).toEqual(NOTHING);
    expect(s.out.sent).toHaveLength(2);
    expect(s.out.opened).toHaveLength(1);
  });

  test('F-06-3 IR-02 J-T44 ④ U-13 승인 저장 뒤 보내지 못하고 멈춘 묶음을 다음 바퀴가 payment를 부르지 않고 알린다', async () => {
    const s = stage();
    const { batch, row } = await s.withApproval();
    vi.spyOn(ledgerOf(s.store), 'claimDelivery').mockImplementationOnce(async () => {
      throw new Error('보내기를 잡기 전에 멈췄다(시험 주입)');
    });

    expect(await s.tick(DUE)).toEqual(ONE_EXPIRED);
    expect(await s.store.find(row.approvalId)).toMatchObject({ status: 'EXPIRED', version: 2 });
    expect(s.expiredAudits()).toBe(1);
    expect(outOf(s.out)).toEqual(SILENT);

    expect(await s.tick(DUE + TICK)).toEqual(NOTHING);
    expect(s.payment.calls).toHaveLength(1);
    expect(s.out.sent).toEqual(noticesOf(batch.batchId, ['promoter-a', 'promoter-b'], { approvalId: row.approvalId }));
    expect(s.out.opened).toEqual([alertOf(batch.batchId, { approvalId: row.approvalId })]);
    expect(s.expiredAudits()).toBe(1);
    expect(await s.store.find(row.approvalId)).toMatchObject({ status: 'EXPIRED', version: 2 });
  });

  test('F-06-3 IR-02 J-T44 ④ U-12 만료를 확인한 뒤 답이 오기 전에 시계가 늦은 파드의 승인이 들어와 져도, 다음 바퀴가 한 번 알린다 [ASVS v5.0.0-2.3.4]', async () => {
    const s = stage();
    const { batch, row } = await s.withApproval();
    let late: unknown;
    s.payment.onCommitted = async () => {
      s.payment.onCommitted = undefined;
      late = await s.pod(DUE - 1).approve(row.approvalId, COMMANDER, 'reauth-token').catch((e: unknown) => e);
    };

    expect(await s.tick(DUE)).toEqual(ONE_FAILED);
    expect(late).toMatchObject({ slug: 'payout-batch-not-approved', status: 409 });
    expect(s.payment.executed).toEqual([]);
    expect(s.payment.statusOf(batch.batchId)).toBe('EXPIRED');
    const failed = await s.store.find(row.approvalId);
    expect(failed).toMatchObject({ status: 'FAILED', approverId: COMMANDER.accountId, version: 3 });
    expect(outOf(s.out)).toEqual(SILENT);

    expect(await s.tick(DUE + TICK)).toEqual(NOTHING);
    expect(s.out.sent).toEqual(noticesOf(batch.batchId, ['promoter-a', 'promoter-b'], { approvalId: row.approvalId }));
    expect(s.out.opened).toEqual([alertOf(batch.batchId, { approvalId: row.approvalId })]);
    expect(s.payment.calls).toHaveLength(1);
    expect(await s.store.find(row.approvalId)).toEqual(failed);
    expect(s.expiredAudits()).toBe(0);

    s.out.clear();
    expect(await s.tick(DUE + 2 * TICK)).toEqual(NOTHING);
    expect(outOf(s.out)).toEqual(SILENT);
  });

  test('F-06-3 IR-02 J-T44 ④ U-12 한 승인의 저장이 계속 던져도 나머지 묶음을 모두 처리하고, 저장이 살아난 바퀴에 한 번 알린다 [ASVS v5.0.0-16.5.3]', async () => {
    const s = stage();
    const unknown = s.payment.add({ promoterIds: ['promoter-unknown'] });
    s.payment.failAfter.set(unknown.batchId, [timedOut()]);
    expect(await s.tick(DUE)).toEqual(ONE_FAILED);

    const pendingOf = async (promoterId: string, createdAt: Date) => {
      const batch = s.payment.add({ status: 'PENDING_APPROVAL', promoterIds: [promoterId] });
      const row = approvalRow({ batchId: batch.batchId, createdAt });
      await s.store.insert(row);
      return { batch, row };
    };
    const other = await pendingOf('promoter-other', new Date(DUE - 7_200_000));
    // 저장소는 나중에 만든 승인부터 준다. 막힌 승인이 먼저 처리되어야 뒤의 셋이 멈추는지 드러난다
    const blocked = await pendingOf('promoter-blocked', new Date(DUE - 3_600_000));
    const prepared = s.payment.add({ promoterIds: ['promoter-prepared'] });
    s.store.brokenSaveOf = blocked.row.approvalId;

    expect(await s.tick(DUE + TICK)).toEqual({ expired: 3, failed: 1 });
    const keyOf = (batchId: string, promoterId: string) => `payout-postponed:${batchId}:${promoterId}`;
    expect(s.out.sent.map((n) => n.dedupeKey).sort()).toEqual([keyOf(unknown.batchId, 'promoter-unknown'), keyOf(other.batch.batchId, 'promoter-other'), keyOf(prepared.batchId, 'promoter-prepared')].sort());
    expect(s.out.opened).toHaveLength(3);
    expect(await s.store.find(other.row.approvalId)).toMatchObject({ status: 'EXPIRED', version: 2 });
    expect(await s.store.find(blocked.row.approvalId)).toEqual(blocked.row);
    const held = { batchId: blocked.batch.batchId, status: 'CONFIRMED', notifyRequired: true, deliveredPromoterIds: [], alertedAtMs: null, notifiedAtMs: null };
    expect(await s.openRows()).toEqual([expect.objectContaining(held)]);

    s.out.clear();
    expect(await s.tick(DUE + 2 * TICK)).toEqual(ONE_FAILED);
    expect(outOf(s.out)).toEqual(SILENT);

    s.store.brokenSaveOf = undefined;
    expect(await s.tick(DUE + 3 * TICK)).toEqual(ONE_EXPIRED);
    const want = { sent: noticesOf(blocked.batch.batchId, ['promoter-blocked'], { approvalId: blocked.row.approvalId }), opened: [alertOf(blocked.batch.batchId, { approvalId: blocked.row.approvalId })] };
    expect(outOf(s.out)).toEqual(want);
    expect(await s.store.find(blocked.row.approvalId)).toMatchObject({ status: 'EXPIRED', version: 2 });
    expect(await s.tick(DUE + 4 * TICK)).toEqual(NOTHING);
    expect(outOf(s.out)).toEqual(want);
  });

  test('F-06-3 IR-02 J-T44 ④ U-14 답을 모르는 동안 승인 행이 생긴 묶음도 그 승인 ID로 한 번만 알린다', async () => {
    const s = stage();
    const batch = s.payment.add();
    s.payment.failBefore.set(batch.batchId, [timedOut()]);
    expect(await s.tick(DUE)).toEqual(ONE_FAILED);
    // 운영자의 승인 요청이 09시 묶음을 이어받았다(ADR-0369 결정 13)
    s.payment.batches.get(batch.batchId)!.view.status = 'PENDING_APPROVAL';
    const row = approvalRow({ batchId: batch.batchId });
    await s.store.insert(row);

    expect(await s.tick(DUE + TICK)).toEqual(ONE_EXPIRED);
    expect(s.payment.calls.map((c) => c.input.approvalId)).toEqual([`system:${batch.batchId}`, row.approvalId]);
    expect(await s.store.find(row.approvalId)).toMatchObject({ status: 'EXPIRED' });
    expect(s.out.sent).toEqual(noticesOf(batch.batchId, ['promoter-a', 'promoter-b'], { approvalId: row.approvalId }));
    expect(s.out.opened).toEqual([alertOf(batch.batchId, { approvalId: row.approvalId })]);

    s.out.clear();
    expect(await s.tick(DUE + 2 * TICK)).toEqual(NOTHING);
    expect(outOf(s.out)).toEqual(SILENT);
    expect(await s.openRows()).toEqual([]);
  });

  test('F-06-3 IR-02 J-T44 ④ U-15 첫 만료가 아니라는 답은 앞에 모르는 시도가 없으면 알리지 않고, 있으면 알린다', async () => {
    const s = stage();
    /** 목록을 읽은 뒤 다른 ops가 먼저 만료한다 */
    const raced = async (batchId: string) => {
      s.payment.onExpire = undefined;
      await s.payment.expireBatch(batchId, { approvalId: 'system', postponedPayoutDate: POSTPONED });
    };
    const others = s.payment.add();
    s.payment.onExpire = raced;
    expect(await s.tick(DUE)).toEqual(ONE_EXPIRED);
    expect(outOf(s.out)).toEqual(SILENT);
    expect(s.payment.statusOf(others.batchId)).toBe('EXPIRED');

    // 이번에는 앞 바퀴의 답을 모른다. 누가 만료했는지 가릴 수 없으므로 이 ops가 알린다(적어도 한 번)
    const mine = s.payment.add();
    s.payment.failBefore.set(mine.batchId, [timedOut()]);
    expect(await s.tick(DUE + TICK)).toEqual(ONE_FAILED);
    s.payment.onExpire = raced;
    expect(await s.tick(DUE + 2 * TICK)).toEqual(ONE_EXPIRED);
    expect(s.out.sent).toEqual(noticesOf(mine.batchId, ['promoter-a', 'promoter-b']));
    expect(s.out.opened).toEqual([alertOf(mine.batchId)]);
  });
});

describe('F-06-3 IR-02 ⑤ 적지 못하면 부르지 않는다', () => {
  test.each(branches)('F-06-3 IR-02 J-T44 ⑤ U-16 $branch: 시도를 적지 못하면 payment를 부르지 않고 다른 묶음은 처리한다 [ASVS v5.0.0-16.5.3]', async ({ approval }) => {
    const s = stage();
    const blocked = await prepare(s, approval, ['promoter-a']);
    const other = await prepare(s, approval, ['promoter-b']);
    const ledger = ledgerOf(s.store);
    const real = ledger.open.bind(ledger);
    const spy = vi.spyOn(ledger, 'open').mockImplementation(async (i, nowMs) => {
      if (i.batchId === blocked.batchId) throw new Error('원장에 쓰지 못했다(시험 주입)');
      return real(i, nowMs);
    });

    expect(await s.tick(DUE)).toEqual({ expired: 1, failed: 1 });
    expect(s.payment.callsOf(blocked.batchId)).toEqual([]);
    expect(s.payment.statusOf(blocked.batchId)).toBe(approval ? 'PENDING_APPROVAL' : 'PREPARED');
    expect(s.expiredAudits()).toBe(approval?.status === 'PENDING_APPROVAL' ? 1 : 0);
    expect(s.out.sent).toEqual(noticesOf(other.batchId, ['promoter-b'], idOf(other.approvalId)));

    // F1: 원장이 살아나면 목록에서 다시 찾아 만료하고 알린다
    spy.mockRestore();
    s.out.clear();
    expect(await s.tick(DUE + TICK)).toEqual(ONE_EXPIRED);
    expect(s.out.sent).toEqual(noticesOf(blocked.batchId, ['promoter-a'], idOf(blocked.approvalId)));
    expect(s.out.opened).toEqual([alertOf(blocked.batchId, idOf(blocked.approvalId))]);
  });

  test('F-06-3 IR-02 J-T44 ⑤ U-16 만료 포트가 없으면 원장에 쓰지 않고 실패로만 센다', async () => {
    const s = stage();
    s.payment.add();
    Object.defineProperty(s.payment, 'expireBatch', { value: undefined });
    expect(await s.tick(DUE)).toEqual(ONE_FAILED);
    expect(await s.openRows()).toEqual([]);
  });
});

describe('F-06-3 IR-02 열린 시도나 반려 여부를 읽지 못한 바퀴', () => {
  /** 원장이나 저장소의 다음 읽기 한 번을 실패시킨다 */
  const brokenOnce = async (): Promise<never> => {
    throw new Error('DB를 읽지 못했다(시험 주입)');
  };

  test('F-06-3 IR-02 J-T44 ① U-23 열린 시도를 읽지 못한 바퀴도 PREPARED 묶음은 만료하고, 남은 시도는 다음 바퀴가 한 번 알린다 [ASVS v5.0.0-16.5.3]', async () => {
    const s = stage();
    // X는 커밋 뒤 답을 잃었고, Y는 첫 요청이 아직 payment에 닿지 않았다
    const x = s.payment.add({ promoterIds: ['promoter-x'], firstDate: '2026-12-03' });
    const y = s.payment.add({ promoterIds: ['promoter-y'] });
    s.payment.failAfter.set(x.batchId, [timedOut()]);
    s.payment.failBefore.set(y.batchId, [timedOut()]);
    expect(await s.tick(DUE)).toEqual({ expired: 0, failed: 2 });

    const z = s.payment.add({ promoterIds: ['promoter-z'] });
    vi.spyOn(ledgerOf(s.store), 'listOpen').mockImplementationOnce(brokenOnce);
    // Y를 다시 부르는 사이 늦은 첫 요청이 먼저 커밋된다. 그래서 다시 부른 쪽은 firstExpiry: false를 받는다
    s.payment.onExpire = async (batchId) => {
      if (batchId !== y.batchId) return;
      s.payment.onExpire = undefined;
      await s.payment.expireBatch(batchId, { approvalId: 'late', postponedPayoutDate: POSTPONED });
    };
    s.payment.calls.length = 0;
    // 읽기 실패 1은 조용히 넘기지 않고 센다
    expect(await s.tick(DUE + TICK)).toEqual({ expired: 2, failed: 1 });
    expect(s.payment.callsOf(x.batchId)).toEqual([]);
    expect(await s.openRows()).toEqual([expect.objectContaining({ batchId: x.batchId, status: 'REQUESTED', attempts: 1 })]);
    const of = (batchId: string) => s.out.sent.filter((n) => n.dedupeKey?.includes(batchId));
    expect(of(x.batchId)).toEqual([]);
    expect(of(y.batchId)).toEqual(noticesOf(y.batchId, ['promoter-y']));
    expect(of(z.batchId)).toEqual(noticesOf(z.batchId, ['promoter-z']));
    expect(s.out.opened).toEqual([alertOf(y.batchId), alertOf(z.batchId)]);

    s.out.clear();
    expect(await s.tick(DUE + 2 * TICK)).toEqual(ONE_EXPIRED);
    expect(s.out.sent).toEqual(noticesOf(x.batchId, ['promoter-x'], { payoutDate: '2026-12-03' }));
    expect(s.out.opened).toEqual([alertOf(x.batchId, { postponedPayoutDate: '2026-12-03' })]);

    s.out.clear();
    s.payment.calls.length = 0;
    expect(await s.tick(DUE + 3 * TICK)).toEqual(NOTHING);
    expect(s.payment.calls).toEqual([]);
    expect(outOf(s.out)).toEqual(SILENT);
  });

  test('F-06-3 IR-02 J-T44 ⑤ U-24 원장을 통째로 읽고 쓰지 못하면 payment를 한 번도 부르지 않고, 살아나면 한 번씩 알린다 [ASVS v5.0.0-16.5.3]', async () => {
    const s = stage();
    const batches = [s.payment.add({ promoterIds: ['promoter-a'] }), s.payment.add({ promoterIds: ['promoter-b'] })];
    const ledger = ledgerOf(s.store);
    const spies = [vi.spyOn(ledger, 'listOpen').mockImplementation(brokenOnce), vi.spyOn(ledger, 'open').mockImplementation(brokenOnce)];

    // 읽기 실패 1 + 묶음 둘
    expect(await s.tick(DUE)).toEqual({ expired: 0, failed: 3 });
    expect(s.payment.calls).toEqual([]);
    expect(batches.map((b) => s.payment.statusOf(b.batchId))).toEqual(['PREPARED', 'PREPARED']);
    expect(outOf(s.out)).toEqual(SILENT);

    for (const spy of spies) spy.mockRestore();
    expect(await s.tick(DUE + TICK)).toEqual({ expired: 2, failed: 0 });
    expect(s.payment.calls).toHaveLength(2);
    expect(s.out.sent).toEqual([...noticesOf(batches[0]!.batchId, ['promoter-a']), ...noticesOf(batches[1]!.batchId, ['promoter-b'])]);
    expect(s.out.opened).toEqual(batches.map((b) => alertOf(b.batchId)));
  });

  test('F-06-3 IR-02 J-T44 ④ U-25 만료에 진 반려는 승인을 대기로 두고, 다음 바퀴가 그 승인 ID로 한 번 알린다 [ASVS v5.0.0-2.3.3]', async () => {
    const s = stage();
    const { batch, row } = await s.withApproval();
    s.payment.failAfter.set(batch.batchId, [timedOut()]);
    expect(await s.tick(DUE)).toEqual(ONE_FAILED);

    await expect(s.app.reject(row.approvalId, COMMANDER, '대상이 틀렸다')).rejects.toMatchObject({ status: 409, type: expect.stringMatching(/\/payout-batch-not-releasable$/) });
    expect(await s.store.find(row.approvalId)).toEqual(row);

    expect(await s.tick(DUE + TICK)).toEqual(ONE_EXPIRED);
    expect(await s.store.find(row.approvalId)).toMatchObject({ status: 'EXPIRED', version: 2 });
    expect(s.out.sent).toEqual(noticesOf(batch.batchId, ['promoter-a', 'promoter-b'], { approvalId: row.approvalId }));
    expect(s.out.opened).toEqual([alertOf(batch.batchId, { approvalId: row.approvalId })]);
    expect(s.audit.entries.map((e) => e.recordType)).toEqual(['PAYOUT_APPROVAL_EXPIRED']);
  });

  test('F-06-3 IR-02 J-T44 ② U-26 반려 여부를 읽지 못하면 404는 모름으로 남고, 읽히면 거절로 닫힌다 [ASVS v5.0.0-16.5.3]', async () => {
    const s = stage();
    const batch = s.payment.add();
    s.payment.failBefore.set(batch.batchId, [timedOut()]);
    await s.tick(DUE);
    s.payment.batches.delete(batch.batchId);
    await s.store.insert(approvalRow({ batchId: batch.batchId, status: 'REJECTED' }));
    vi.spyOn(plannedStore(s.store), 'wasReleased').mockImplementationOnce(brokenOnce);

    expect(await s.tick(DUE + TICK)).toEqual(ONE_FAILED);
    expect(await s.openRows()).toEqual([expect.objectContaining({ batchId: batch.batchId, status: 'REQUESTED', attempts: 2 })]);
    expect(await s.tick(DUE + 2 * TICK)).toEqual(ONE_FAILED);
    expect(await s.openRows()).toEqual([]);
    expect(await s.tick(DUE + 3 * TICK)).toEqual(NOTHING);
    expect(outOf(s.out)).toEqual(SILENT);
  });
});

describe('F-06-3 IR-02 ⑨ payment만 승인 대기로 남은 묶음을 승인 상태로 가른다', () => {
  /** payment 묶음은 승인 대기인 채, ops 승인은 주어진 상태로 둔다 */
  const mismatched = async (s: ReturnType<typeof stage>, over: Partial<PayoutApprovalRecord>, o: Parameters<FakePayment['add']>[0] = {}) => {
    const batch = s.payment.add({ ...o, status: 'PENDING_APPROVAL' });
    const row = approvalRow({ batchId: batch.batchId, ...over });
    await s.store.insert(row);
    return { batch, row };
  };

  test('F-06-3 IR-02 J-T44 ⑨ U-29 승인 행이 없는 승인 대기 묶음은 15:00 정각에 한 번 만료하고 알린다', async () => {
    const s = stage();
    const batch = s.payment.add({ status: 'PENDING_APPROVAL' });
    expect(await s.tick(DUE - 1)).toEqual(NOTHING);
    expect(s.payment.calls).toEqual([]);

    expect(await s.tick(DUE)).toEqual(ONE_EXPIRED);
    expect(s.payment.calls).toEqual([{ batchId: batch.batchId, input: { approvalId: `system:${batch.batchId}`, postponedPayoutDate: POSTPONED } }]);
    expect(s.payment.statusOf(batch.batchId)).toBe('EXPIRED');
    // 승인 행이 없으면 알림의 approvalId는 묶음 ID이고 경보에는 없다
    expect(s.out.sent).toEqual(noticesOf(batch.batchId, ['promoter-a', 'promoter-b']));
    expect(s.out.opened).toEqual([alertOf(batch.batchId)]);
    expect(s.audit.entries).toEqual([]);

    expect(await s.tick(DUE + TICK)).toEqual(NOTHING);
    expect(s.payment.calls).toHaveLength(1);
    expect(s.out.sent).toHaveLength(2);
  });

  test.each([
    { name: '답을 받음', lost: false },
    { name: '커밋 뒤 답을 잃음', lost: true },
  ])('F-06-3 IR-02 J-T44 ⑨ U-30 승인이 FAILED인 승인 대기 묶음은 만료해 한 번 알리고 승인은 FAILED로 둔다($name)', async ({ lost }) => {
    const s = stage();
    const { batch, row } = await mismatched(s, { status: 'FAILED', failure: '지급을 시작하지 못했다', version: 3, approverId: COMMANDER.accountId });
    if (lost) {
      s.payment.failAfter.set(batch.batchId, [timedOut()]);
      expect(await s.tick(DUE - 1)).toEqual(NOTHING);
      expect(await s.tick(DUE)).toEqual(ONE_FAILED);
      expect(outOf(s.out)).toEqual(SILENT);
    }
    expect(await s.tick(DUE + TICK)).toEqual(ONE_EXPIRED);
    const call = { batchId: batch.batchId, input: { approvalId: row.approvalId, postponedPayoutDate: POSTPONED } };
    expect(s.payment.calls).toEqual(lost ? [call, call] : [call]);
    expect(s.out.sent).toEqual(noticesOf(batch.batchId, ['promoter-a', 'promoter-b'], { approvalId: row.approvalId }));
    expect(s.out.opened).toEqual([alertOf(batch.batchId, { approvalId: row.approvalId })]);
    expect(await s.store.find(row.approvalId)).toEqual(row);
    expect(s.audit.entries).toEqual([]);

    s.out.clear();
    expect(await s.tick(DUE + 2 * TICK)).toEqual(NOTHING);
    expect(outOf(s.out)).toEqual(SILENT);
  });

  test('F-06-3 IR-02 J-T44 ⑨ U-31 ⓐ 대기 승인의 묶음은 승인 갈래가 실패한 바퀴에도 한 번만 부르고 한 번만 센다', async () => {
    const s = stage();
    const { batch, row } = await s.withApproval();
    s.payment.failBefore.set(batch.batchId, [timedOut()]);
    expect(await s.tick(DUE)).toEqual(ONE_FAILED);
    expect(s.payment.statusOf(batch.batchId)).toBe('PENDING_APPROVAL');
    expect(s.payment.calls).toEqual([{ batchId: batch.batchId, input: { approvalId: row.approvalId, postponedPayoutDate: POSTPONED } }]);
  });

  test('F-06-3 IR-02 J-T44 ⑨ U-31 ⓑ 승인 갈래가 목록을 읽은 뒤 생긴 대기 승인은 이 바퀴에 건드리지 않고 다음 바퀴가 그 승인으로 한 번 처리한다', async () => {
    const s = stage();
    const batch = s.payment.add({ status: 'PENDING_APPROVAL' });
    const row = approvalRow({ batchId: batch.batchId });
    let lists = 0;
    s.payment.onList = async () => {
      lists += 1;
      s.payment.onList = undefined;
      await s.store.insert(row);
    };

    expect(await s.tick(DUE)).toEqual(NOTHING);
    expect(lists).toBe(1);
    expect(s.payment.calls).toEqual([]);

    expect(await s.tick(DUE + TICK)).toEqual(ONE_EXPIRED);
    expect(s.payment.calls.map((c) => c.input.approvalId)).toEqual([row.approvalId]);
    expect(await s.store.find(row.approvalId)).toMatchObject({ status: 'EXPIRED', version: 2 });
    expect(s.out.sent).toEqual(noticesOf(batch.batchId, ['promoter-a', 'promoter-b'], { approvalId: row.approvalId }));
    expect(s.out.opened).toEqual([alertOf(batch.batchId, { approvalId: row.approvalId })]);
  });

  test('F-06-3 IR-02 J-T44 ⑨ U-32 EXECUTING은 바뀐 지 15분에서 1ms 모자라면 만료하지 않고 정각이면 만료하며 승인은 그대로 둔다', async () => {
    const s = stage();
    // createdAt은 며칠 전이다. 실행을 시작한 시각(updatedAt)으로 재야 한다
    const { batch, row } = await mismatched(s, { status: 'EXECUTING', version: 2, approverId: COMMANDER.accountId, updatedAt: new Date(DUE - STALLED + 1) });
    expect(await s.tick(DUE)).toEqual(NOTHING);
    expect(s.payment.calls).toEqual([]);
    expect(s.payment.statusOf(batch.batchId)).toBe('PENDING_APPROVAL');
    expect(await s.openRows()).toEqual([]);

    expect(await s.tick(DUE + 1)).toEqual(ONE_EXPIRED);
    expect(s.payment.calls.map((c) => c.input.approvalId)).toEqual([row.approvalId]);
    expect(s.out.sent).toEqual(noticesOf(batch.batchId, ['promoter-a', 'promoter-b'], { approvalId: row.approvalId }));
    expect(s.out.opened).toEqual([alertOf(batch.batchId, { approvalId: row.approvalId })]);
    expect(await s.store.find(row.approvalId)).toEqual(row);
    expect(s.audit.entries).toEqual([]);
  });

  test('F-06-3 IR-02 J-T44 ⑨ U-32 15분 넘게 멈춘 EXECUTING도 지급 기한 전이면 만료하지 않는다', async () => {
    const s = stage();
    await mismatched(s, { status: 'EXECUTING', version: 2, updatedAt: new Date(DUE - 4 * STALLED) });
    expect(await s.tick(DUE - 1)).toEqual(NOTHING);
    expect(s.payment.calls).toEqual([]);
    expect(await s.tick(DUE)).toEqual(ONE_EXPIRED);
  });

  test.each(['APPROVED', 'DONE', 'REJECTED', 'EXPIRED'] as const)('F-06-3 IR-02 J-T44 ⑨ U-33 payment는 승인 대기인데 승인이 %s인 짝은 만료하지 않고 실패로 드러낸다', async (status) => {
    const s = stage();
    const { batch, row } = await mismatched(s, { status, version: 2 });
    expect(await s.tick(DUE)).toEqual(ONE_FAILED);
    expect(s.payment.calls).toEqual([]);
    expect(s.payment.statusOf(batch.batchId)).toBe('PENDING_APPROVAL');
    expect(await s.store.find(row.approvalId)).toEqual(row);
    expect(outOf(s.out)).toEqual(SILENT);
  });

  const running = { status: 'EXECUTING', updatedAt: new Date(DUE - 60_000) } as const;
  // 만료해도 되는 쪽(FAILED)을, 없으면 실패로 세는 쪽(DONE)을 더 최근에 만든 것으로 둔다. 가장 최근 하나만 보고 가르면 줄마다 틀린다
  const latest = { createdAt: new Date(DUE - 3_600_000) } as const;
  test.each([
    { name: 'FAILED와 막 시작한 EXECUTING', rows: [{ status: 'FAILED', ...latest }, running], out: NOTHING },
    { name: '막 시작한 EXECUTING과 FAILED', rows: [running, { status: 'FAILED', ...latest }], out: NOTHING },
    { name: 'FAILED와 DONE', rows: [{ status: 'FAILED', ...latest }, { status: 'DONE' }], out: ONE_FAILED },
    { name: 'DONE과 FAILED', rows: [{ status: 'DONE' }, { status: 'FAILED', ...latest }], out: ONE_FAILED },
    { name: 'DONE과 막 시작한 EXECUTING', rows: [{ status: 'DONE', ...latest }, running], out: NOTHING },
  ] as const)('F-06-3 IR-02 J-T44 ⑨ U-33 승인이 여럿이면 만료하지 않는 쪽이 이긴다($name)', async ({ rows, out }) => {
    const s = stage();
    const batch = s.payment.add({ status: 'PENDING_APPROVAL' });
    for (const over of rows) await s.store.insert(approvalRow({ batchId: batch.batchId, ...over }));
    expect(await s.tick(DUE)).toEqual(out);
    expect(s.payment.calls).toEqual([]);
    expect(s.payment.statusOf(batch.batchId)).toBe('PENDING_APPROVAL');
  });

  /** 글자 차례로 앞·뒤가 정해진 승인 ID 둘 */
  const [LOW, HIGH] = ['0a000000-0000-4000-8000-000000000001', 'f0000000-0000-4000-8000-000000000002'] as const;
  const at = (minutesBeforeDue: number): Date => new Date(DUE - minutesBeforeDue * 60_000);
  /** 고를 승인(want)과 나머지 하나. want는 저장소 차례나 updatedAt, ID로는 앞서지 않게 둔다 */
  const several: readonly { name: string; want: Partial<PayoutApprovalRecord>; rest: Partial<PayoutApprovalRecord> }[] = [
    { name: 'ⓐ FAILED 둘: 나중에 만든 쪽', want: { approvalId: LOW, status: 'FAILED', createdAt: at(120), updatedAt: at(110) }, rest: { approvalId: HIGH, status: 'FAILED', createdAt: at(180), updatedAt: at(20) } },
    { name: 'ⓑ 만든 시각이 같은 FAILED 둘: ID가 큰 쪽', want: { approvalId: HIGH, status: 'FAILED', createdAt: at(120), updatedAt: at(110) }, rest: { approvalId: LOW, status: 'FAILED', createdAt: at(120), updatedAt: at(20) } },
    { name: 'ⓒ FAILED와 멈춘 EXECUTING: 나중에 만든 쪽', want: { approvalId: LOW, status: 'EXECUTING', createdAt: at(120), updatedAt: at(15) }, rest: { approvalId: HIGH, status: 'FAILED', createdAt: at(180), updatedAt: at(5) } },
  ];
  const insertSeveral = async (s: ReturnType<typeof stage>, batchId: string, c: (typeof several)[number], wantFirst: boolean) => {
    const want = approvalRow({ batchId, version: 2, ...c.want });
    const rest = approvalRow({ batchId, version: 2, ...c.rest });
    for (const row of wantFirst ? [want, rest] : [rest, want]) await s.store.insert(row);
    return { want, rest };
  };

  test.each(several.flatMap((c) => [true, false].map((wantFirst) => ({ ...c, c, wantFirst, order: wantFirst ? '먼저 넣음' : '나중에 넣음' }))))(
    'F-06-3 IR-02 J-T44 ⑨ U-37 만료 대상 승인이 여럿이면 가장 최근에 만든 하나로 한 번만 부르고 알린다($name, $order)',
    async ({ c, wantFirst }) => {
      const s = stage();
      const batch = s.payment.add({ status: 'PENDING_APPROVAL' });
      const { want, rest } = await insertSeveral(s, batch.batchId, c, wantFirst);

      expect(await s.tick(DUE)).toEqual(ONE_EXPIRED);
      expect(s.payment.calls).toEqual([{ batchId: batch.batchId, input: { approvalId: want.approvalId, postponedPayoutDate: POSTPONED } }]);
      expect(s.out.sent).toEqual(noticesOf(batch.batchId, ['promoter-a', 'promoter-b'], { approvalId: want.approvalId }));
      expect(s.out.opened).toEqual([alertOf(batch.batchId, { approvalId: want.approvalId })]);
      for (const row of [want, rest]) expect(await s.store.find(row.approvalId)).toEqual(row);
      expect(s.audit.entries).toEqual([]);

      s.out.clear();
      expect(await s.tick(DUE + TICK)).toEqual(NOTHING);
      expect(s.payment.calls).toHaveLength(1);
      expect(outOf(s.out)).toEqual(SILENT);
    },
  );

  test.each([true, false])('F-06-3 IR-02 J-T44 ⑨ U-38 승인이 여럿인 묶음의 응답을 잃어도 같은 승인 ID로 이어 한 번 알린다(고를 승인을 먼저 넣음: %s)', async (wantFirst) => {
    const s = stage();
    const batch = s.payment.add({ status: 'PENDING_APPROVAL' });
    const { want } = await insertSeveral(s, batch.batchId, several[0]!, wantFirst);
    s.payment.failAfter.set(batch.batchId, [timedOut()]);

    expect(await s.tick(DUE)).toEqual(ONE_FAILED);
    expect(outOf(s.out)).toEqual(SILENT);
    expect(await s.openRows()).toEqual([expect.objectContaining({ batchId: batch.batchId, status: 'REQUESTED', approvalId: want.approvalId })]);

    expect(await s.tick(DUE + TICK)).toEqual(ONE_EXPIRED);
    expect(s.payment.calls.map((x) => x.input.approvalId)).toEqual([want.approvalId, want.approvalId]);
    expect(s.out.sent).toEqual(noticesOf(batch.batchId, ['promoter-a', 'promoter-b'], { approvalId: want.approvalId }));
    expect(s.out.opened).toEqual([alertOf(batch.batchId, { approvalId: want.approvalId })]);
  });

  test('F-06-3 IR-02 J-T44 ⑨ U-39 FAILED와 대기 승인이 함께 있으면 승인 갈래가 대기 승인의 ID로 한 번만 처리한다', async () => {
    const s = stage();
    const { batch, row: pending } = await s.withApproval();
    // 만든 시각만 보면 FAILED가 더 최근이다
    const failed = approvalRow({ batchId: batch.batchId, status: 'FAILED', version: 3, createdAt: at(10), updatedAt: at(5) });
    await s.store.insert(failed);

    expect(await s.tick(DUE)).toEqual(ONE_EXPIRED);
    expect(s.payment.calls.map((x) => x.input.approvalId)).toEqual([pending.approvalId]);
    expect(s.out.sent).toEqual(noticesOf(batch.batchId, ['promoter-a', 'promoter-b'], { approvalId: pending.approvalId }));
    expect(s.out.opened).toEqual([alertOf(batch.batchId, { approvalId: pending.approvalId })]);
    expect(await s.store.find(pending.approvalId)).toMatchObject({ status: 'EXPIRED', version: 2 });
    expect(s.expiredAudits()).toBe(1);
    expect(await s.store.find(failed.approvalId)).toEqual(failed);
    expect(await s.tick(DUE + TICK)).toEqual(NOTHING);
    expect(s.payment.calls).toHaveLength(1);
  });

  test('F-06-3 IR-02 J-T44 ⑨ U-33 목록에 다른 상태의 묶음이 섞여 와도 부르지 않는다', async () => {
    const s = stage();
    for (const status of ['SUBMITTED', 'EXPIRED', 'APPROVED', 'COMPLETED', 'PARTIAL_FAILED']) {
      const view = s.payment.add();
      s.payment.batches.delete(view.batchId);
      s.payment.leaked.push({ ...view, status });
    }
    expect(await s.tick(DUE)).toEqual(NOTHING);
    expect(s.payment.calls).toEqual([]);
    expect(await s.openRows()).toEqual([]);
  });

  test('F-06-3 IR-02 J-T44 ⑨ U-34 승인 상태를 읽지 못한 묶음은 부르지 않고 실패로 세며 다른 묶음은 처리한다 [ASVS v5.0.0-16.5.3]', async () => {
    const s = stage();
    const blocked = s.payment.add({ status: 'PENDING_APPROVAL', promoterIds: ['promoter-a'] });
    const other = s.payment.add({ status: 'PENDING_APPROVAL', promoterIds: ['promoter-b'] });
    const store = plannedStore(s.store);
    const real = store.listByBatch.bind(store);
    const spy = vi.spyOn(store, 'listByBatch').mockImplementation(async (batchId) => {
      if (batchId === blocked.batchId) throw new Error('승인 표를 읽지 못했다(시험 주입)');
      return real(batchId);
    });

    expect(await s.tick(DUE)).toEqual({ expired: 1, failed: 1 });
    expect(s.payment.callsOf(blocked.batchId)).toEqual([]);
    expect(await s.openRows()).toEqual([]);
    expect(s.out.sent).toEqual(noticesOf(other.batchId, ['promoter-b']));

    spy.mockRestore();
    s.out.clear();
    expect(await s.tick(DUE + TICK)).toEqual(ONE_EXPIRED);
    expect(s.payment.callsOf(blocked.batchId)).toHaveLength(1);
    expect(s.out.sent).toEqual(noticesOf(blocked.batchId, ['promoter-a']));
  });

  test('F-06-3 IR-02 J-T44 ⑨ U-35 승인 행을 쓰기 전에 만료된 묶음은 뒤늦은 승인을 닫되 다시 알리지 않는다', async () => {
    const s = stage();
    const batch = s.payment.add({ status: 'PENDING_APPROVAL' });
    expect(await s.tick(DUE)).toEqual(ONE_EXPIRED);
    const first = { sent: noticesOf(batch.batchId, ['promoter-a', 'promoter-b']), opened: [alertOf(batch.batchId)] };
    expect(outOf(s.out)).toEqual(first);

    const row = approvalRow({ batchId: batch.batchId, createdAt: new Date(DUE + 1), updatedAt: new Date(DUE + 1) });
    await s.store.insert(row);
    expect(await s.tick(DUE + TICK)).toEqual(ONE_EXPIRED);
    expect(await s.store.find(row.approvalId)).toMatchObject({ status: 'EXPIRED', version: 2 });
    expect(s.expiredAudits()).toBe(1);
    expect(outOf(s.out)).toEqual(first);
    expect(await s.tick(DUE + 2 * TICK)).toEqual(NOTHING);
    expect(outOf(s.out)).toEqual(first);
  });

  test.each([
    { later: 99, out: { expired: 1, failed: 1 } },
    { later: 98, out: ONE_EXPIRED },
  ])('F-06-3 IR-02 J-T44 ⑨ U-36 지난 묶음 1건과 기한 전 묶음 $later 건: 목록이 100건으로 꽉 찼을 때만 실패 1로 드러내고 받은 것은 처리한다', async ({ later, out }) => {
    const s = stage();
    const due = s.payment.add();
    for (let i = 0; i < later; i += 1) s.payment.add({ payoutDate: '2026-12-08' });
    expect(await s.tick(DUE)).toEqual(out);
    expect(s.payment.calls.map((c) => c.batchId)).toEqual([due.batchId]);
    expect(s.out.sent).toEqual(noticesOf(due.batchId, ['promoter-a', 'promoter-b']));
  });
});
