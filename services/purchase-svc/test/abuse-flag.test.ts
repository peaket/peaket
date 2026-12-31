// 고객 취소 남용 표시(purchase-svc 쪽) 시험(F-06-4 남은 몫 2026-12-04, GAT-310, R-T13 ①, ADR-0422 결정 4, 시험 리뷰 TR-01 뒤 고침).
// 정본: FR-061, POL-038 ⑤, ADR-0046 결정 9, docs/features/transfer-refund.md §7.1 '남용 표시' 행, ADR-0422 결정 4 '표시(시스템)'·'보내는 길'(계획 3086bc44e):
// - 셈: 한 취소 C에 대해 같은 결제자의 고객 취소(USER, VOIDED 아님) 수를 창 (C 시각 − 30 × 24시간, C 시각]에서 센 값이 50 이상이고, 같은 창에서 C 시각보다 앞선 것만 센 값이
//   50 미만이면 C가 '넘음'이다(49 → 50. 같은 시각 두 장이면 49 → 51이라 둘 다 넘음). 정확히 30일 전 취소는 세지 않는다.
// - 보내는 길: 고객 취소 경로(CancelTicket)는 부르지 않는다. 릴레이 리더가 10분 [가정]마다 훑는다: 커서(마지막으로 본 (created_at, id))부터 오래된 차례로 500개 [가정],
//   created_at이 지금 − 1분 [가정]보다 앞선 것만. 넘음마다 ops-svc 내부 POST /internal/v1/cs-cases로 ABUSE_FLAG(eventKey `abuse-flag:{취소 ID}`의 SHA-256 앞 16바이트)를 보낸다.
//   못 보낸 넘음은 프로세스 안 다시 보낼 목록에 두고 다음 바퀴에 새 취소보다 먼저 같은 eventKey로 보내며, 취소 시각이 3일 [가정]을 넘기면 버리고 dropped로 센다.
//   한 바퀴 시간 예산 5초·잇따른 무응답 2번 멈춤은 CsCaseReopenBudget과 같다. 프로세스가 새로 뜨면 커서는 지금 − 3일 [가정]에서 시작한다.
// 30일 창·사유·VOIDED·결제자를 거르는 SQL과 listSince의 차례는 실제 PostgreSQL의 test-int/abuse-flag.int.test.ts가 본다. 여기서는 세기 포트(UserCancellationCounts)를
// 그 포트를 구현한 대역으로 두고(답은 위 규칙대로 거른 order_cancellation 행 목록), 판정·훑기·다시 보내기·버리기·예산을 본다.
// 시험이 정한 모양(계획 '공개 인터페이스' purchase 줄): listSince의 uptoMs는 countSince처럼 그 시각을 포함한다. CancelAbuseFlags는 예산 시계로 now를 받는다.
// ops 대역은 받은 요청을 적고 정한 답을 주는 HTTP 대역이다(cs-case-adapters-contract.test.ts와 같은 꼴).
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { ExternalRequest } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { CancelAbuseFlags, CsCaseRejected, HttpAbuseFlagNotice, type AbuseFlagNotice, type UserCancellationCounts } from '../src/modules/refund/index.js';

const kst = (s: string): number => Date.parse(`${s}+09:00`);
const SEC = 1_000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
/** 30일 [가정] = 30 × 24시간 */
const WINDOW_MS = 30 * DAY;
const NOW = kst('2026-12-04T10:00:00');
const PAYER = '0194b242-0000-7000-8000-000000000001';
const OTHER = '0194b242-0000-7000-8000-000000000002';
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

/** ADR-0422 결정 4의 eventKey: `abuse-flag:{취소 ID}`의 SHA-256 앞 16바이트를 8-4-4-4-12 UUID 꼴로 */
const expectedEventKey = (cancellationId: string) => {
  const h = createHash('sha256').update(`abuse-flag:${cancellationId}`).digest('hex').slice(0, 32);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-${'89ab'[Number.parseInt(h[16]!, 16) & 3]}${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

type Row = { cancellationId: string; payerAccountId: string; reason: 'USER' | 'EVENT_CANCELLED'; status: 'REFUNDED' | 'VOIDED'; atMs: number };
const counted = (r: Row) => r.reason === 'USER' && r.status !== 'VOIDED';
const byCursor = (a: { atMs: number; cancellationId: string }, b: { atMs: number; cancellationId: string }) =>
  a.atMs - b.atMs || (a.cancellationId < b.cancellationId ? -1 : a.cancellationId > b.cancellationId ? 1 : 0);

/** 세기 포트 대역: order_cancellation 행 목록을 위 규칙대로 거른다. 받은 질의를 적는다 */
class Counts implements UserCancellationCounts {
  readonly rows: Row[] = [];
  readonly asked: Array<{ payerAccountId: string; afterMs: number; uptoMs: number }> = [];
  readonly listed: Array<{ after: { atMs: number; cancellationId: string } | null; uptoMs: number; limit: number }> = [];
  async countSince(i: { payerAccountId: string; afterMs: number; uptoMs: number }): Promise<number> {
    this.asked.push(i);
    return this.rows.filter((r) => counted(r) && r.payerAccountId === i.payerAccountId && r.atMs > i.afterMs && r.atMs <= i.uptoMs).length;
  }
  async listSince(i: { after: { atMs: number; cancellationId: string } | null; uptoMs: number; limit: number }): Promise<{ cancellationId: string; accountId: string; atMs: number }[]> {
    this.listed.push(i);
    return this.rows
      .filter((r) => counted(r) && r.atMs <= i.uptoMs && (i.after === null || byCursor(r, i.after) > 0))
      .sort(byCursor)
      .slice(0, i.limit)
      .map((r) => ({ cancellationId: r.cancellationId, accountId: r.payerAccountId, atMs: r.atMs }));
  }
  add(payerAccountId: string, atMs: number, n = 1, o: Partial<Row> = {}): string[] {
    const ids: string[] = [];
    for (let k = 0; k < n; k++) {
      const cancellationId = o.cancellationId ?? randomUUID();
      this.rows.push({ cancellationId, payerAccountId, reason: 'USER', status: 'REFUNDED', atMs, ...o });
      ids.push(cancellationId);
    }
    return ids;
  }
}

type Answer = 'ok' | 'rejected' | 'unreachable';
/** ops-svc 건 요청 포트 대역: 부른 차례를 적고, 정한 답(받음·2xx 밖 답·무응답)을 준다. costMs만큼 예산 시계를 민다 */
class Notices implements AbuseFlagNotice {
  readonly attempts: string[] = [];
  readonly sent: Array<{ accountId: string; cancellationId: string; atMs: number }> = [];
  answer: Answer = 'ok';
  costMs = 0;
  constructor(private readonly advance: (ms: number) => void = () => undefined) {}
  async flag(i: { accountId: string; cancellationId: string; atMs: number }): Promise<void> {
    this.attempts.push(i.cancellationId);
    this.advance(this.costMs);
    if (this.answer === 'rejected') throw new CsCaseRejected('ABUSE_FLAG', 503);
    if (this.answer === 'unreachable') throw Object.assign(new Error('ops-svc 시간 초과'), { name: 'TimeoutError' });
    this.sent.push(i);
  }
}

/** 받은 요청을 적고 정한 답을 주는 ops 대역 */
function opsDouble(answer: { status: number; body: string }) {
  const sent: ExternalRequest[] = [];
  const client = { request: async (r: ExternalRequest) => (sent.push(r), new Response(answer.body, { status: answer.status })) };
  return { sent, client };
}

const harness = (counts = new Counts()) => {
  let t = NOW;
  const notices = new Notices((ms) => void (t += ms));
  const flags = () => new CancelAbuseFlags({ counts, notice: notices, now: () => t });
  const one = flags();
  return {
    counts,
    notices,
    flags,
    one,
    at: (ms: number) => void (t = ms),
    now: () => t,
    /** 고객 취소 하나를 커밋한 것으로 적고 그 한 취소의 판정을 부른다 */
    cancel: async (atMs: number, payerAccountId = PAYER) => {
      const [cancellationId] = counts.add(payerAccountId, atMs);
      await one.afterUserCancellation({ accountId: payerAccountId, cancellationId: cancellationId!, atMs });
      return cancellationId!;
    },
  };
};

describe('R-T13 ① 한 취소의 넘음 판정(앞선 셈 < 50 ≤ 이번 셈, ADR-0422 결정 4)', () => {
  test('R-T13 ① 30일 안 고객 취소 49장째는 표시가 없고, 50장째에 표시 하나(그 취소 ID·계정·시각), 51장째는 다시 보내지 않는다. 묻는 창은 그 취소 시각 기준 30 × 24시간이고 그 결제자다', async () => {
    const h = harness();
    h.counts.add(PAYER, NOW - 10 * DAY, 48);
    await h.cancel(NOW - MIN);
    expect(h.notices.sent).toEqual([]);
    const fiftieth = await h.cancel(NOW);
    expect(h.notices.sent).toEqual([{ accountId: PAYER, cancellationId: fiftieth, atMs: NOW }]);
    await h.cancel(NOW + MIN);
    expect(h.notices.sent).toHaveLength(1);
    expect(h.counts.asked.every((q) => q.payerAccountId === PAYER)).toBe(true);
    expect(h.counts.asked).toContainEqual({ payerAccountId: PAYER, afterMs: NOW - WINDOW_MS, uptoMs: NOW });
  });

  test('R-T13 ① 같은 시각에 두 장을 취소해 49 → 51이 되면 두 취소 모두 넘음이라 둘 다 보낸다(ops는 열린 건 하나로 묶는다)', async () => {
    const h = harness();
    h.counts.add(PAYER, NOW - DAY, 49);
    const [a, b] = h.counts.add(PAYER, NOW, 2);
    await h.one.afterUserCancellation({ accountId: PAYER, cancellationId: a!, atMs: NOW });
    await h.one.afterUserCancellation({ accountId: PAYER, cancellationId: b!, atMs: NOW });
    expect(h.notices.sent.map((x) => x.cancellationId).sort()).toEqual([a!, b!].sort());
  });

  test('R-T13 ① 30일 창 양쪽: 정확히 30일 전 취소는 세지 않고 30일 − 1ms 전 취소는 센다', async () => {
    const outside = harness();
    outside.counts.add(PAYER, NOW - WINDOW_MS);
    outside.counts.add(PAYER, NOW - DAY, 48);
    await outside.cancel(NOW);
    expect(outside.notices.sent).toEqual([]);

    const inside = harness();
    inside.counts.add(PAYER, NOW - WINDOW_MS + 1);
    inside.counts.add(PAYER, NOW - DAY, 48);
    const id = await inside.cancel(NOW);
    expect(inside.notices.sent).toEqual([{ accountId: PAYER, cancellationId: id, atMs: NOW }]);
  });

  test('R-T13 ① 다른 결제자의 취소는 세지 않는다(그 취소의 결제자로 센다)', async () => {
    const h = harness();
    h.counts.add(PAYER, NOW - MIN, 40);
    h.counts.add(OTHER, NOW - MIN, 9);
    await h.cancel(NOW);
    expect(h.notices.sent).toEqual([]);
    expect(h.counts.asked.every((q) => q.payerAccountId === PAYER)).toBe(true);
  });

  test('R-T13 ① 보내기가 실패하면 판정은 던지고, 같은 취소로 다시 부르면 같은 표시를 한 번 보낸다', async () => {
    const h = harness();
    h.counts.add(PAYER, NOW - MIN, 49);
    const [cancellationId] = h.counts.add(PAYER, NOW);
    h.notices.answer = 'rejected';
    await expect(h.one.afterUserCancellation({ accountId: PAYER, cancellationId: cancellationId!, atMs: NOW })).rejects.toBeInstanceOf(CsCaseRejected);
    expect(h.notices.sent).toEqual([]);
    h.notices.answer = 'ok';
    await h.one.afterUserCancellation({ accountId: PAYER, cancellationId: cancellationId!, atMs: NOW });
    expect(h.notices.sent).toEqual([{ accountId: PAYER, cancellationId: cancellationId!, atMs: NOW }]);
  });
});

describe('R-T13 ① 릴레이 리더의 훑기(ADR-0422 결정 4 보내는 길, 시험 리뷰 TR-01)', () => {
  const empty = { sent: 0, rejected: 0, unreachable: 0, dropped: 0 };

  test('R-T13 ① 넘음마다 한 번 보내고, 받은(2xx) 넘음은 다음 바퀴에 다시 보내지 않는다. 넘음이 아닌 취소는 보내지 않는다', async () => {
    const h = harness();
    h.counts.add(PAYER, NOW - 10 * DAY, 49);
    const [c] = h.counts.add(PAYER, NOW - 2 * HOUR);
    h.counts.add(OTHER, NOW - HOUR, 3);
    expect(await h.one.sweep({ nowMs: NOW })).toEqual({ ...empty, sent: 1 });
    expect(h.notices.sent).toEqual([{ accountId: PAYER, cancellationId: c!, atMs: NOW - 2 * HOUR }]);
    h.at(NOW + 10 * MIN);
    expect(await h.one.sweep({ nowMs: NOW + 10 * MIN })).toEqual(empty);
    expect(h.notices.attempts).toEqual([c!]);
  });

  test('R-T13 ① 훑기는 created_at이 지금 − 1분보다 앞선 것만 읽는다: 정확히 1분 전 넘음은 이번 바퀴에 보내지 않고 다음 바퀴에 보낸다. 1분 + 1ms 전 넘음은 이번 바퀴에 보낸다', async () => {
    const edge = harness();
    edge.counts.add(PAYER, NOW - 10 * DAY, 49);
    const [c] = edge.counts.add(PAYER, NOW - MIN);
    expect(await edge.one.sweep({ nowMs: NOW })).toEqual(empty);
    edge.at(NOW + 10 * MIN);
    expect(await edge.one.sweep({ nowMs: NOW + 10 * MIN })).toEqual({ ...empty, sent: 1 });
    expect(edge.notices.attempts).toEqual([c!]);

    const before = harness();
    before.counts.add(PAYER, NOW - 10 * DAY, 49);
    const [d] = before.counts.add(PAYER, NOW - MIN - 1);
    expect(await before.one.sweep({ nowMs: NOW })).toEqual({ ...empty, sent: 1 });
    expect(before.notices.attempts).toEqual([d!]);
  });

  test('R-T13 ① 한 바퀴는 커서 차례로 500개 [가정]만 읽고, 501번째(넘음)는 다음 바퀴에 보낸다', async () => {
    const h = harness();
    const x = '0194b242-0000-7000-8000-0000000000aa';
    h.counts.add(x, NOW - 10 * DAY, 49);
    for (let k = 0; k < 500; k++) h.counts.add(`0194b242-0000-7000-8000-${String(10_000 + k).padStart(12, '0')}`, NOW - 2 * DAY + k);
    const [c] = h.counts.add(x, NOW - DAY);
    expect(await h.one.sweep({ nowMs: NOW })).toEqual(empty);
    expect(h.counts.listed[0]).toMatchObject({ limit: 500 });
    h.at(NOW + 10 * MIN);
    expect(await h.one.sweep({ nowMs: NOW + 10 * MIN })).toEqual({ ...empty, sent: 1 });
    expect(h.notices.attempts).toEqual([c!]);
  });

  test('R-T13 ① 보내지 못한 넘음은 다음 바퀴에 새 취소보다 먼저 같은 취소 ID(같은 eventKey)로 한 번 보낸다', async () => {
    const h = harness();
    h.counts.add(PAYER, NOW - 10 * DAY, 49);
    const [a] = h.counts.add(PAYER, NOW - 2 * HOUR);
    h.notices.answer = 'rejected';
    expect(await h.one.sweep({ nowMs: NOW })).toEqual({ ...empty, rejected: 1 });
    // 다음 바퀴 전에 다른 결제자의 넘음이 새로 생긴다
    h.counts.add(OTHER, NOW - 10 * DAY, 49);
    const [b] = h.counts.add(OTHER, NOW + 5 * MIN);
    h.notices.answer = 'ok';
    h.at(NOW + 10 * MIN);
    expect(await h.one.sweep({ nowMs: NOW + 10 * MIN })).toEqual({ ...empty, sent: 2 });
    expect(h.notices.attempts).toEqual([a!, a!, b!]);
    h.at(NOW + 20 * MIN);
    expect(await h.one.sweep({ nowMs: NOW + 20 * MIN })).toEqual(empty);
    expect(h.notices.attempts).toHaveLength(3);
  });

  test('R-T13 ① 못 보낸 넘음은 취소 시각이 3일 [가정]을 넘기면 버리고 dropped로 센다. 3일 − 10분이면 아직 보낸다', async () => {
    const at = NOW - 2 * HOUR;
    const dropped = harness();
    dropped.counts.add(PAYER, NOW - 10 * DAY, 49);
    const [a] = dropped.counts.add(PAYER, at);
    dropped.notices.answer = 'unreachable';
    expect(await dropped.one.sweep({ nowMs: NOW })).toEqual({ ...empty, unreachable: 1 });
    dropped.notices.answer = 'ok';
    dropped.at(at + 3 * DAY + 10 * MIN);
    expect(await dropped.one.sweep({ nowMs: at + 3 * DAY + 10 * MIN })).toEqual({ ...empty, dropped: 1 });
    expect(dropped.notices.attempts).toEqual([a!]);

    const kept = harness();
    kept.counts.add(PAYER, NOW - 10 * DAY, 49);
    const [b] = kept.counts.add(PAYER, at);
    kept.notices.answer = 'unreachable';
    await kept.one.sweep({ nowMs: NOW });
    kept.notices.answer = 'ok';
    kept.at(at + 3 * DAY - 10 * MIN);
    expect(await kept.one.sweep({ nowMs: at + 3 * DAY - 10 * MIN })).toEqual({ ...empty, sent: 1 });
    expect(kept.notices.sent.map((x) => x.cancellationId)).toEqual([b!]);
  });

  test('R-T13 ① 무응답(시간 초과·연결 실패)이 두 번 잇따르면 그 바퀴를 멈추고, 남은 넘음은 다음 바퀴에 모두 보낸다', async () => {
    const h = harness();
    const payers = ['0194b242-0000-7000-8000-0000000000b1', '0194b242-0000-7000-8000-0000000000b2', '0194b242-0000-7000-8000-0000000000b3'];
    const crossings = payers.map((p, k) => {
      h.counts.add(p, NOW - 10 * DAY, 49);
      return h.counts.add(p, NOW - 3 * HOUR + k * MIN)[0]!;
    });
    h.notices.answer = 'unreachable';
    expect(await h.one.sweep({ nowMs: NOW })).toEqual({ ...empty, unreachable: 2 });
    expect(h.notices.attempts).toHaveLength(2);
    h.notices.answer = 'ok';
    h.at(NOW + 10 * MIN);
    expect(await h.one.sweep({ nowMs: NOW + 10 * MIN })).toEqual({ ...empty, sent: 3 });
    expect(h.notices.sent.map((x) => x.cancellationId).sort()).toEqual([...crossings].sort());
  });

  test('R-T13 ① 한 바퀴의 시간 예산 5초 [가정]를 다 쓰면 그 바퀴를 멈추고, 남은 넘음은 다음 바퀴에 보낸다', async () => {
    const h = harness();
    const payers = ['0194b242-0000-7000-8000-0000000000c1', '0194b242-0000-7000-8000-0000000000c2', '0194b242-0000-7000-8000-0000000000c3'];
    for (const [k, p] of payers.entries()) {
      h.counts.add(p, NOW - 10 * DAY, 49);
      h.counts.add(p, NOW - 3 * HOUR + k * MIN);
    }
    // 호출마다 3초가 걸린다: 0초·3초에 부르고 6초에는 예산(5초)을 넘겨 멈춘다
    h.notices.costMs = 3 * SEC;
    expect(await h.one.sweep({ nowMs: NOW })).toEqual({ ...empty, sent: 2 });
    h.notices.costMs = 0;
    h.at(NOW + 10 * MIN);
    expect(await h.one.sweep({ nowMs: NOW + 10 * MIN })).toEqual({ ...empty, sent: 1 });
    expect(h.notices.sent).toHaveLength(3);
  });

  test('R-T13 ① 새로 뜬 프로세스(리더 바뀜)는 지금 − 3일 [가정]부터 다시 훑어 그 안의 넘음을 한 번 더 보내고(ops는 eventKey로 한 건), 3일보다 앞선 넘음은 보지 않는다', async () => {
    const h = harness();
    h.counts.add(PAYER, NOW - 10 * DAY, 49);
    const [recent] = h.counts.add(PAYER, NOW - DAY);
    h.counts.add(OTHER, NOW - 20 * DAY, 49);
    const [old] = h.counts.add(OTHER, NOW - 3 * DAY - HOUR);
    expect(await h.one.sweep({ nowMs: NOW })).toEqual({ ...empty, sent: 1 });
    expect(h.notices.attempts).toEqual([recent!]);
    h.at(NOW + 10 * MIN);
    const fresh = h.flags();
    expect(await fresh.sweep({ nowMs: NOW + 10 * MIN })).toEqual({ ...empty, sent: 1 });
    expect(h.notices.attempts).toEqual([recent!, recent!]);
    expect(h.notices.attempts).not.toContain(old!);
  });
});

describe('R-T13 ① 조립: 고객 취소 경로는 표시를 부르지 않고 릴레이 리더가 훑는다(시험 리뷰 TR-01)', () => {
  test('R-T13 ① 고객 취소 Saga(cancel-ticket.ts)에는 표시 포트가 없다(ops 장애가 고객 취소 답을 바꾸지 않는다)', () => {
    const saga = read('../src/modules/refund/application/cancel-ticket.ts');
    expect(saga).not.toMatch(/AbuseFlag|abuseFlag|afterUserCancellation/);
  });

  test('R-T13 ① relay-app.ts는 ops 주소의 HttpAbuseFlagNotice(내부 토큰)와 DrizzleUserCancellationCounts로 CancelAbuseFlags를 만들고 리더 반복에서 sweep을 부른다', () => {
    const relay = read('../src/relay-app.ts');
    expect(relay).toMatch(/new HttpAbuseFlagNotice\(opsClient,\s*o\.env\?\.PEAKET_INTERNAL_TOKEN\)/);
    expect(relay).toMatch(/new DrizzleUserCancellationCounts\(/);
    expect(relay).toMatch(/new CancelAbuseFlags\(/);
    expect(relay).toMatch(/\.sweep\(/);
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
