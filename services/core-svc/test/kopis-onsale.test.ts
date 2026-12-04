// 공연예술통합전산망 재전송의 온세일 미루기(R-T16 ⑦, AC-07, docs/features/transfer-refund.md §2.4 '온세일 때 미루기', ADR-0069 결정 10, ADR-0433 결정 7,
// docs/devops.md §8.2 '배경 작업 미루기', POL-028, 계획 docs/review/plans/F-07-16.md §5).
// - 대형·중형 온세일 윈도우 [오픈 − 10분, 오픈 + 60분) 안에서는 시도한 적 있는 날의 재전송 묶음(날짜 하나)을 시작하지 않는다.
//   첫 전송·소형·규모 없음은 미루지 않는다. 이미 시작한 묶음은 끝낸다. 미룸은 날짜마다 이어서 최대 70분이다.
//   일정을 읽지 못하면 마지막으로 읽은 목록을 쓰고 SEV3 로그다.
// - 규칙 값은 purchase-svc onsale-deferral.ts(ADR-0404)와 같다. 기대값은 정본 수치(10분·60분·70분)로 적는다.
// - 오픈 O = 2026-12-02 20:00 KST. 보고 날짜 D = 2026-12-01. '시도한 적 있는 날'은 10:00 KST에 실패시켜 만든다.
import { describe, expect, test } from 'vitest';
import { kopisDeferralOf, kopisOnsaleWindowAt } from '../src/modules/kopis/index.js';
import { EVENT_A, EVENT_B, EVENT_C, harness, kst, ONSALE_EVENT, ONSALE_EVENT_2, totals, type KopisHarness } from './kopis-doubles.js';

const D = '2026-12-01';
const D0 = '2026-11-30';
const O = kst('2026-12-02T20:00');
const MIN = 60_000;

/** D의 회차 A를 10:00 KST에 한 번 실패시켜 '시도한 적 있는 날'로 만든다. 끝나면 전산망은 다시 성공한다 */
async function retrying(h: KopisHarness): Promise<void> {
  await h.ledger.reconcile(D, [totals(EVENT_A)]);
  h.gateway.fail.set(EVENT_A, 'UNAVAILABLE');
  await h.runAt('2026-12-02T10:00');
  expect((await h.store.rows()).map((r) => r.status)).toEqual(['RETRYING']);
  h.gateway.fail.clear();
  h.gateway.sent.length = 0;
}

const rowA = async (h: KopisHarness) => (await h.store.rows()).find((r) => r.eventId === EVENT_A);

describe('R-T16 ⑦ 온세일 윈도우 순수 함수(purchase-svc onsale-deferral과 같은 값)', () => {
  test('R-T16 ⑦ 창은 대형·중형 오픈의 [오픈 − 10분, 오픈 + 60분)이고 소형·규모 없음은 창이 없다', () => {
    const large = [{ eventId: ONSALE_EVENT, opensAtMs: O, scale: 'LARGE' as const }];
    expect(kopisOnsaleWindowAt(large, O - 10 * MIN - 1)).toBeUndefined();
    expect(kopisOnsaleWindowAt(large, O - 10 * MIN)).toEqual({ startMs: O - 10 * MIN, endMs: O + 60 * MIN });
    expect(kopisOnsaleWindowAt(large, O + 60 * MIN - 1)).toEqual({ startMs: O - 10 * MIN, endMs: O + 60 * MIN });
    expect(kopisOnsaleWindowAt(large, O + 60 * MIN)).toBeUndefined();
    expect(kopisOnsaleWindowAt([{ eventId: ONSALE_EVENT, opensAtMs: O, scale: 'MEDIUM' }], O)).toEqual({ startMs: O - 10 * MIN, endMs: O + 60 * MIN });
    expect(kopisOnsaleWindowAt([{ eventId: ONSALE_EVENT, opensAtMs: O, scale: 'SMALL' }], O)).toBeUndefined();
    expect(kopisOnsaleWindowAt([{ eventId: ONSALE_EVENT, opensAtMs: O, scale: null }], O)).toBeUndefined();
    // 겹친 창은 하나로 잇는다
    const merged = [
      { eventId: ONSALE_EVENT, opensAtMs: O, scale: 'LARGE' as const },
      { eventId: ONSALE_EVENT_2, opensAtMs: O + 50 * MIN, scale: 'MEDIUM' as const },
    ];
    expect(kopisOnsaleWindowAt(merged, O + 70 * MIN)).toEqual({ startMs: O - 10 * MIN, endMs: O + 110 * MIN });
  });

  test('R-T16 ⑦ 미룸은 이어서 최대 70분이고, 상한에 닿으면 미루지 않는다(capped)', () => {
    const window = { startMs: O - 10 * MIN, endMs: O + 110 * MIN };
    const first = kopisDeferralOf(undefined, window, O - 10 * MIN);
    expect(first).toEqual({ defer: true, deferral: { sinceMs: O - 10 * MIN, untilMs: O + 60 * MIN } });
    const prev = { sinceMs: O - 10 * MIN, untilMs: O + 60 * MIN };
    expect(kopisDeferralOf(prev, window, O + 60 * MIN - 1)).toEqual({ defer: true, deferral: prev });
    expect(kopisDeferralOf(prev, window, O + 60 * MIN)).toEqual({ defer: false, capped: true });
    expect(kopisDeferralOf(undefined, undefined, O)).toEqual({ defer: false, capped: false });
  });

  test('R-T16 ⑦ 70분은 창 시작이 아니라 첫 미룸 시작부터 센다(창 한가운데에서 시작하면 그 시각 + 70분)', () => {
    const window = { startMs: O - 10 * MIN, endMs: O + 110 * MIN };
    const first = kopisDeferralOf(undefined, window, O + 20 * MIN);
    expect(first).toEqual({ defer: true, deferral: { sinceMs: O + 20 * MIN, untilMs: O + 90 * MIN } });
    const prev = { sinceMs: O + 20 * MIN, untilMs: O + 90 * MIN };
    expect(kopisDeferralOf(prev, window, O + 90 * MIN - 1)).toEqual({ defer: true, deferral: prev });
    expect(kopisDeferralOf(prev, window, O + 90 * MIN)).toEqual({ defer: false, capped: true });
  });

  test('R-T16 ⑦ 지난 미룸이 새 창에 이어지지 않으면(다음 날 창) 시작을 새로 잡는다', () => {
    const DAY_MS = 24 * 60 * MIN;
    const prev = { sinceMs: O - 10 * MIN, untilMs: O + 60 * MIN };
    const nextWindow = { startMs: O + DAY_MS - 10 * MIN, endMs: O + DAY_MS + 60 * MIN };
    expect(kopisDeferralOf(prev, nextWindow, O + DAY_MS - 5 * MIN)).toEqual({ defer: true, deferral: { sinceMs: O + DAY_MS - 5 * MIN, untilMs: O + DAY_MS + 60 * MIN } });
  });
});

describe('R-T16 ⑦ 재전송의 온세일 미루기', () => {
  test('R-T16 ⑦ 대형 창 안에서는 시도한 적 있는 날의 재전송을 시작하지 않고 미룸 시작 시각을 남긴다', async () => {
    const h = harness();
    await retrying(h);
    h.onsale.opens = [{ eventId: ONSALE_EVENT, opensAtMs: O, scale: 'LARGE' }];
    const result = await h.runAt('2026-12-02T20:10');
    expect(result).toEqual({ deferred: true, sent: 0, failed: 0 });
    expect(h.gateway.sent).toEqual([]);
    expect(await rowA(h)).toMatchObject({ status: 'RETRYING', attempts: 1, onsaleDeferredSince: new Date(kst('2026-12-02T20:10')) });
  });

  test('R-T16 ⑦ 중형 창도 미룬다', async () => {
    const h = harness();
    await retrying(h);
    h.onsale.opens = [{ eventId: ONSALE_EVENT, opensAtMs: O, scale: 'MEDIUM' }];
    expect(await h.runAt('2026-12-02T20:00')).toMatchObject({ deferred: true, sent: 0 });
    expect(h.gateway.sent).toEqual([]);
  });

  test('R-T16 ⑦ 창 경계 양쪽: 오픈 −10분 −1ms와 +60분에는 보내고, −10분과 +60분 −1ms에는 미룬다', async () => {
    const cases = [
      ['2026-12-02T19:49:59.999', true],
      ['2026-12-02T19:50', false],
      ['2026-12-02T20:59:59.999', false],
      ['2026-12-02T21:00', true],
    ] as const;
    for (const [at, sends] of cases) {
      const h = harness();
      await retrying(h);
      h.onsale.opens = [{ eventId: ONSALE_EVENT, opensAtMs: O, scale: 'LARGE' }];
      await h.runAt(at);
      expect(h.gateway.keys(), at).toEqual(sends ? [`${D}/${EVENT_A}`] : []);
      expect((await rowA(h))?.status, at).toBe(sends ? 'SENT' : 'RETRYING');
    }
  });

  test('R-T16 ⑦ 첫 전송은 대형 창 안이라도 미루지 않는다', async () => {
    const h = harness();
    await h.ledger.reconcile(D, [totals(EVENT_A)]);
    h.onsale.opens = [{ eventId: ONSALE_EVENT, opensAtMs: O, scale: 'LARGE' }];
    expect(await h.runAt('2026-12-02T20:00')).toMatchObject({ sent: 1, failed: 0 });
    expect(h.gateway.keys()).toEqual([`${D}/${EVENT_A}`]);
    expect(await rowA(h)).toMatchObject({ status: 'SENT', onsaleDeferredSince: null });
  });

  test('R-T16 ⑦ 소형·규모 없는 오픈의 창에서는 재전송을 미루지 않는다', async () => {
    const h = harness();
    await retrying(h);
    h.onsale.opens = [
      { eventId: ONSALE_EVENT, opensAtMs: O, scale: 'SMALL' },
      { eventId: ONSALE_EVENT_2, opensAtMs: O, scale: null },
    ];
    await h.runAt('2026-12-02T20:00');
    expect(h.gateway.keys()).toEqual([`${D}/${EVENT_A}`]);
    expect(await rowA(h)).toMatchObject({ status: 'SENT' });
  });

  test('R-T16 ⑦ 미룸은 날짜마다 이어서 최대 70분이다(창이 이어져도 그 뒤에는 보낸다)', async () => {
    const h = harness();
    await retrying(h);
    // 겹친 두 창 → [19:50, 21:50) 120분
    h.onsale.opens = [
      { eventId: ONSALE_EVENT, opensAtMs: O, scale: 'LARGE' },
      { eventId: ONSALE_EVENT_2, opensAtMs: O + 50 * MIN, scale: 'LARGE' },
    ];
    for (const at of ['2026-12-02T19:50', '2026-12-02T20:30', '2026-12-02T20:59:59.999']) {
      expect(await h.runAt(at), at).toMatchObject({ deferred: true, sent: 0 });
      expect(await rowA(h), at).toMatchObject({ status: 'RETRYING', onsaleDeferredSince: new Date(kst('2026-12-02T19:50')) });
    }
    expect(h.gateway.sent).toEqual([]);
    // 미룸 시작 + 70분 = 21:00. 창(21:50까지) 안이지만 보낸다
    expect(await h.runAt('2026-12-02T21:00')).toMatchObject({ sent: 1, failed: 0 });
    expect(h.gateway.keys()).toEqual([`${D}/${EVENT_A}`]);
    expect(await rowA(h)).toMatchObject({ status: 'SENT', sentAt: new Date(kst('2026-12-02T21:00')) });
  });

  test('R-T16 ⑦ 창 한가운데에서 처음 미루면 그 시각 + 70분까지만 미룬다(시험 리뷰 RV-04)', async () => {
    const h = harness();
    await retrying(h);
    // 겹친 두 창 → [19:50, 21:50). 첫 미룸 20:20 → 21:30까지
    h.onsale.opens = [
      { eventId: ONSALE_EVENT, opensAtMs: O, scale: 'LARGE' },
      { eventId: ONSALE_EVENT_2, opensAtMs: O + 50 * MIN, scale: 'LARGE' },
    ];
    expect(await h.runAt('2026-12-02T20:20')).toMatchObject({ deferred: true, sent: 0 });
    expect(await rowA(h)).toMatchObject({ onsaleDeferredSince: new Date(kst('2026-12-02T20:20')) });
    // 창 시작 + 70분(21:00)은 아직 미룬다
    expect(await h.runAt('2026-12-02T21:00')).toMatchObject({ deferred: true, sent: 0 });
    expect(await h.runAt('2026-12-02T21:29:59.999')).toMatchObject({ deferred: true, sent: 0 });
    expect(h.gateway.sent).toEqual([]);
    expect(await h.runAt('2026-12-02T21:30')).toMatchObject({ sent: 1 });
    expect(await rowA(h)).toMatchObject({ status: 'SENT', sentAt: new Date(kst('2026-12-02T21:30')) });
  });

  test('R-T16 ⑦ 상한에 닿아 보낸 뒤에도 실패로 남은 날은 다음 날 새 창에서 다시 미룬다(시작을 새로 잡는다)', async () => {
    const h = harness();
    await retrying(h);
    h.gateway.fail.set(EVENT_A, 'UNAVAILABLE');
    const O2 = kst('2026-12-03T20:00');
    h.onsale.opens = [
      { eventId: ONSALE_EVENT, opensAtMs: O, scale: 'LARGE' },
      { eventId: ONSALE_EVENT_2, opensAtMs: O2, scale: 'LARGE' },
    ];
    await h.runAt('2026-12-02T19:50');
    expect(h.gateway.sent).toEqual([]);
    // 21:00 상한 → 보내지만 실패
    await h.runAt('2026-12-02T21:00');
    expect(h.gateway.keys()).toEqual([`${D}/${EVENT_A}`]);
    expect(await rowA(h)).toMatchObject({ status: 'RETRYING', attempts: 2 });
    // 다음 날 새 창(12-03 19:50~21:00) 안: 다시 미루고 시작은 새 시각
    h.gateway.sent.length = 0;
    expect(await h.runAt('2026-12-03T19:55')).toMatchObject({ deferred: true, sent: 0 });
    expect(h.gateway.sent).toEqual([]);
    // (12-03 00:00에 하루 넘김이 지나 상태는 FAILED일 수 있다. 여기서는 미룸만 본다)
    expect(await rowA(h)).toMatchObject({ attempts: 2, onsaleDeferredSince: new Date(kst('2026-12-03T19:55')) });
  });

  test('R-T16 ⑦ 창이 열리기 전에 시작한 묶음(날짜 하나)은 끝내고, 창이 열린 뒤의 다음 날짜 묶음은 시작하지 않는다', async () => {
    const h = harness();
    await h.ledger.reconcile(D0, [totals(EVENT_A), totals(EVENT_B)]);
    await h.ledger.reconcile(D, [totals(EVENT_C)]);
    h.gateway.down = true;
    await h.runAt('2026-12-02T10:00');
    // 같은 날 다시 보낼 날짜가 둘이면 오래된 쪽(D0 = N−2)은 하루 넘김 경계(D0+2 00:00 KST = 12-02 00:00)가 이미 지나 FAILED다(⑤ 규칙, ADR-0433 결정 5).
    // FAILED도 다시 보내는 '시도한 적 있는 날'이라 미루기 대상인 것은 같다(시험 이의, 구현 담당)
    const statuses = async () => (await h.store.rows()).map((r) => `${r.reportDate}/${r.eventId}/${r.status}`).sort();
    expect(await statuses()).toEqual([`${D0}/${EVENT_A}/FAILED`, `${D0}/${EVENT_B}/FAILED`, `${D}/${EVENT_C}/RETRYING`]);
    h.gateway.down = false;
    h.gateway.sent.length = 0;
    h.onsale.opens = [{ eventId: ONSALE_EVENT, opensAtMs: O, scale: 'LARGE' }];

    // 19:49:59.999에 D0 묶음을 시작한다. 첫 보내기 동안 1ms가 흘러 창(19:50)이 열린다
    let advanced = false;
    h.gateway.onSend = () => {
      if (advanced) return;
      advanced = true;
      h.clock.advance(1);
    };
    const result = await h.runAt('2026-12-02T19:49:59.999');
    expect(h.gateway.keys().sort()).toEqual([`${D0}/${EVENT_A}`, `${D0}/${EVENT_B}`]);
    expect(result).toMatchObject({ deferred: true, sent: 2, failed: 0 });
    const rows = await h.store.rows();
    expect(rows.find((r) => r.eventId === EVENT_C)).toMatchObject({ reportDate: D, status: 'RETRYING', onsaleDeferredSince: new Date(kst('2026-12-02T19:50')) });
    // 시작한 D0 묶음은 두 회차 모두 끝냈고(FAILED → SENT), 다음 날짜 D 묶음은 시작하지 않았다
    expect(await statuses()).toEqual([`${D0}/${EVENT_A}/SENT`, `${D0}/${EVENT_B}/SENT`, `${D}/${EVENT_C}/RETRYING`]);
  });

  test('R-T16 ⑦ 일정을 읽지 못하면 마지막으로 읽은 목록으로 미루고 SEV3 로그를 남긴다', async () => {
    const h = harness();
    await retrying(h);
    h.onsale.opens = [{ eventId: ONSALE_EVENT, opensAtMs: O, scale: 'LARGE' }];
    expect(await h.runAt('2026-12-02T19:55')).toMatchObject({ deferred: true, sent: 0 });
    expect(h.log.severity('SEV3')).toEqual([]);

    h.onsale.failing = true;
    expect(await h.runAt('2026-12-02T20:05')).toMatchObject({ deferred: true, sent: 0 });
    expect(h.gateway.sent).toEqual([]);
    expect(h.log.severity('SEV3')).toHaveLength(1);
    expect(h.onsale.calls).toBeGreaterThanOrEqual(2);
  });
});
