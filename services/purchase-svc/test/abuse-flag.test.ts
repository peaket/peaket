// 고객 취소 남용 표시(purchase-svc 쪽) 시험(F-06-4 남은 몫 2026-12-04, GAT-310, R-T13 ①, ADR-0422 결정 4).
// 정본: FR-061, POL-038 ⑤, ADR-0046 결정 9, docs/features/transfer-refund.md §7.1 '남용 표시' 행, ADR-0422 결정 4:
// 고객 취소(order_cancellation.reason USER)를 커밋한 뒤 그 결제자의 지난 30일 [가정, '최근 1개월'] 고객 취소 표 수를 센다(취소 시각이 지금 − 30 × 24시간보다 뒤인 것.
// 정확히 30일 전 취소는 세지 않는다). 이번 취소로 49 이하에서 50 이상이 되면 한 번 ops-svc 내부 POST /internal/v1/cs-cases로
// ABUSE_FLAG(sourceId 계정 ID, category CANCEL_COUNT, eventKey는 `abuse-flag:{그 취소 ID}`의 SHA-256 앞 16바이트로 만든 UUID)를 보낸다.
// 다른 purchase-svc 건 요청과 같은 길·다시 보내기다(어댑터가 던지면 부른 쪽이 같은 eventKey로 다시 보낸다).
// 30일 창·사유·결제자로 세는 SQL은 실제 PostgreSQL의 test-int/abuse-flag.int.test.ts가 본다. 여기서는 세기 포트(UserCancellationCounts)를 그 포트를 구현한
// 대역으로 두고(답은 '30일 창 안 USER 취소 수'), 판정(49 → 50 한 번)과 그 포트에 묻는 창(지금 − 30 × 24시간 초과 ~ 지금 이하), 보내는 본문을 본다.
// ops 대역은 받은 요청을 적고 정한 답을 주는 HTTP 대역이다(cs-case-adapters-contract.test.ts와 같은 꼴).
import { createHash, randomUUID } from 'node:crypto';
import type { ExternalRequest } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { CancelAbuseFlags, CsCaseRejected, HttpAbuseFlagNotice, type AbuseFlagNotice, type UserCancellationCounts } from '../src/modules/refund/index.js';

const kst = (s: string): number => Date.parse(`${s}+09:00`);
/** 30일 [가정] = 30 × 24시간 */
const WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
const NOW = kst('2026-12-04T10:00:00');
const PAYER = '0194b242-0000-7000-8000-000000000001';
const OTHER = '0194b242-0000-7000-8000-000000000002';

/** ADR-0422 결정 4의 eventKey: `abuse-flag:{취소 ID}`의 SHA-256 앞 16바이트를 8-4-4-4-12 UUID 꼴로 */
const expectedEventKey = (cancellationId: string) => {
  const h = createHash('sha256').update(`abuse-flag:${cancellationId}`).digest('hex').slice(0, 32);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
};

type Row = { payerAccountId: string; reason: 'USER' | 'EVENT_CANCELLED' | 'FRAUD'; atMs: number };

/** 세기 포트 대역: order_cancellation 행 목록에서 (afterMs, uptoMs] 창 안의 그 결제자 USER 취소를 센다. 받은 질의를 적는다 */
class Counts implements UserCancellationCounts {
  readonly rows: Row[] = [];
  readonly asked: Array<{ payerAccountId: string; afterMs: number; uptoMs: number }> = [];
  async countSince(i: { payerAccountId: string; afterMs: number; uptoMs: number }): Promise<number> {
    this.asked.push(i);
    return this.rows.filter((r) => r.payerAccountId === i.payerAccountId && r.reason === 'USER' && r.atMs > i.afterMs && r.atMs <= i.uptoMs).length;
  }
}

class Notices implements AbuseFlagNotice {
  readonly sent: Array<{ accountId: string; cancellationId: string; atMs: number }> = [];
  failNext = false;
  async flag(i: { accountId: string; cancellationId: string; atMs: number }): Promise<void> {
    if (this.failNext) {
      this.failNext = false;
      throw new CsCaseRejected('ABUSE_FLAG', 503);
    }
    this.sent.push(i);
  }
}

/** 받은 요청을 적고 정한 답을 주는 ops 대역 */
function opsDouble(answer: { status: number; body: string }) {
  const sent: ExternalRequest[] = [];
  const client = { request: async (r: ExternalRequest) => (sent.push(r), new Response(answer.body, { status: answer.status })) };
  return { sent, client };
}

const harness = () => {
  const counts = new Counts();
  const notices = new Notices();
  const flags = new CancelAbuseFlags({ counts, notice: notices });
  /** 고객 취소 하나를 커밋한 것으로 적고(행), 커밋 뒤 표시 판정을 부른다 */
  const cancel = async (atMs: number, payerAccountId = PAYER) => {
    const cancellationId = randomUUID();
    counts.rows.push({ payerAccountId, reason: 'USER', atMs });
    await flags.afterUserCancellation({ accountId: payerAccountId, cancellationId, atMs });
    return cancellationId;
  };
  const seed = (n: number, o: Partial<Row> & { atMs: number }) => {
    for (let k = 0; k < n; k++) counts.rows.push({ payerAccountId: PAYER, reason: 'USER', ...o });
  };
  return { counts, notices, flags, cancel, seed };
};

describe('R-T13 ① 지난 30일 고객 취소 49 → 50에 남용 표시를 한 번 보낸다(ADR-0422 결정 4)', () => {
  test('R-T13 ① 30일 안 고객 취소 49장째는 표시가 없고, 50장째에 표시 하나(그 취소 ID·계정·시각), 51장째는 다시 보내지 않는다', async () => {
    const h = harness();
    h.seed(48, { atMs: NOW - 10 * 24 * 60 * 60 * 1000 });
    await h.cancel(NOW - 60_000);
    expect(h.notices.sent).toEqual([]);
    const fiftieth = await h.cancel(NOW);
    expect(h.notices.sent).toEqual([{ accountId: PAYER, cancellationId: fiftieth, atMs: NOW }]);
    await h.cancel(NOW + 60_000);
    expect(h.notices.sent).toHaveLength(1);
    // 셀 때 묻는 창은 (그 취소 시각 − 30 × 24시간, 그 취소 시각]이고 그 결제자다
    expect(h.counts.asked.at(1)).toEqual({ payerAccountId: PAYER, afterMs: NOW - WINDOW_MS, uptoMs: NOW });
  });

  test('R-T13 ① 30일 창 양쪽: 정확히 30일 전 취소는 세지 않고 30일 − 1ms 전 취소는 센다', async () => {
    const outside = harness();
    outside.seed(1, { atMs: NOW - WINDOW_MS });
    outside.seed(48, { atMs: NOW - 24 * 60 * 60 * 1000 });
    await outside.cancel(NOW);
    expect(outside.notices.sent).toEqual([]);

    const inside = harness();
    inside.seed(1, { atMs: NOW - WINDOW_MS + 1 });
    inside.seed(48, { atMs: NOW - 24 * 60 * 60 * 1000 });
    const id = await inside.cancel(NOW);
    expect(inside.notices.sent).toEqual([{ accountId: PAYER, cancellationId: id, atMs: NOW }]);
  });

  // 사유(USER만)로 거르는 것은 세기 SQL의 몫이라 test-int/abuse-flag.int.test.ts가 본다. 여기서는 그 취소의 결제자로 묻는지만 본다
  test('R-T13 ① 다른 결제자의 취소는 세지 않는다(그 취소의 결제자로 센다)', async () => {
    const h = harness();
    h.seed(40, { atMs: NOW - 60_000 });
    h.seed(9, { atMs: NOW - 60_000, payerAccountId: OTHER });
    await h.cancel(NOW);
    expect(h.notices.sent).toEqual([]);
    expect(h.counts.asked.map((q) => q.payerAccountId)).toEqual([PAYER]);
    // 다른 결제자가 50장이 되어도 이 결제자 표시는 없다
    for (let k = 0; k < 40; k++) h.counts.rows.push({ payerAccountId: OTHER, reason: 'USER', atMs: NOW - 60_000 });
    const otherFiftieth = await h.cancel(NOW + 1, OTHER);
    expect(h.notices.sent).toEqual([{ accountId: OTHER, cancellationId: otherFiftieth, atMs: NOW + 1 }]);
  });

  test('R-T13 ① 보내기가 실패하면 판정은 던지고(부른 쪽이 다시 보낸다), 같은 취소로 다시 부르면 같은 표시를 한 번 보낸다', async () => {
    const h = harness();
    h.seed(49, { atMs: NOW - 60_000 });
    const cancellationId = randomUUID();
    h.counts.rows.push({ payerAccountId: PAYER, reason: 'USER', atMs: NOW });
    h.notices.failNext = true;
    await expect(h.flags.afterUserCancellation({ accountId: PAYER, cancellationId, atMs: NOW })).rejects.toBeInstanceOf(CsCaseRejected);
    expect(h.notices.sent).toEqual([]);
    await h.flags.afterUserCancellation({ accountId: PAYER, cancellationId, atMs: NOW });
    expect(h.notices.sent).toEqual([{ accountId: PAYER, cancellationId, atMs: NOW }]);
  });
});

describe('R-T13 ① 남용 표시 건 요청의 본문(asyncapi CaseRequested, ADR-0422 결정 4)', () => {
  test('R-T13 ① HttpAbuseFlagNotice는 POST /internal/v1/cs-cases에 kind ABUSE_FLAG·sourceId 계정·category CANCEL_COUNT·취소 ID로 정한 eventKey를 내부 토큰과 5초 상한으로 보낸다', async () => {
    const ops = opsDouble({ status: 200, body: '{"accepted":true,"caseId":"0193a000-0000-7000-8000-0000000aaaaa"}' });
    const cancellationId = '0194b242-0000-4000-8000-0000000000c1';
    await expect(new HttpAbuseFlagNotice(ops.client, 'it-token').flag({ accountId: PAYER, cancellationId, atMs: NOW })).resolves.toBeUndefined();
    expect(ops.sent).toHaveLength(1);
    expect(ops.sent[0]).toMatchObject({ method: 'POST', path: '/internal/v1/cs-cases', timeoutCapMs: 5_000, headers: expect.objectContaining({ 'x-peaket-internal-token': 'it-token' }) });
    expect(JSON.parse(String(ops.sent[0]!.body))).toEqual({
      eventKey: expectedEventKey(cancellationId),
      kind: 'ABUSE_FLAG',
      sourceId: PAYER,
      category: 'CANCEL_COUNT',
      createdAt: new Date(NOW).toISOString(),
    });
    // 같은 취소는 늘 같은 eventKey(ops가 한 건으로 모은다), 다른 취소는 다른 eventKey
    const again = opsDouble({ status: 200, body: '{"accepted":true}' });
    await new HttpAbuseFlagNotice(again.client, 'it-token').flag({ accountId: PAYER, cancellationId, atMs: NOW + 1_000 });
    expect(JSON.parse(String(again.sent[0]!.body)).eventKey).toBe(expectedEventKey(cancellationId));
    expect(expectedEventKey(cancellationId)).not.toBe(expectedEventKey(randomUUID()));
  });

  test('R-T13 ① ops가 2xx·accepted: true로 답하지 않으면(accepted: false, 5xx, 401) CsCaseRejected로 던진다', async () => {
    for (const answer of [
      { status: 200, body: '{"accepted":false}' },
      { status: 503, body: '{}' },
      { status: 401, body: '{}' },
    ]) {
      const err = await new HttpAbuseFlagNotice(opsDouble(answer).client, 'it-token').flag({ accountId: PAYER, cancellationId: randomUUID(), atMs: NOW }).then(
        () => undefined,
        (e: unknown) => e,
      );
      expect(err, `${answer.status} ${answer.body}`).toBeInstanceOf(CsCaseRejected);
    }
  });
});
