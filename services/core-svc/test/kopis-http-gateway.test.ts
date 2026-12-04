// 공연예술통합전산망 HTTP 어댑터 ↔ 대역 서버(R-T16 ⑧, AC-08, ADR-0433 결정 8, 계획 docs/review/plans/F-07-16.md §3.3 [가정] 본문,
// ASVS v5.0.0-1.5.2·15.3.2·16.3.4·16.5.2). Docker 없이 127.0.0.1 임시 포트의 node:http 대역 서버(test/kopis-simulator.ts)로 본다.
// - 설정 주소에만 POST /v1/daily-reports, 머리 Idempotency-Key `<reportDate>:<eventId>:<ledgerHash>`, 본문은 JSON 직렬화 그대로.
// - 200 { receiptId } → ok(같은 키는 같은 receiptId). 503·5xx·연결 실패 → UNAVAILABLE, 시간 초과 → TIMEOUT, 3xx → REDIRECT(따르지 않음),
//   400 → REJECTED, 200인데 응답 모양이 다르면 BAD_RESPONSE(응답은 스키마 검증으로만 읽는다).
//
// 인터페이스 빈칸(계획 §3.1에 HTTP 어댑터 생성자 모양이 없어 이 시험이 고름): new HttpKopisGateway({ baseUrl: string; timeoutMs?: number })
// — 기본 시간 한도는 10초 [가정](계획 §3.3). 계획 '실패 확인' 절에 적었다.
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { buildDailyReport, HttpKopisGateway, type KopisDailyReport } from '../src/modules/kopis/index.js';
import { EVENT_A, EVENT_B, facts, totals } from './kopis-doubles.js';
import { type KopisSimulator, startKopisSimulator } from './kopis-simulator.js';

const DAY = '2026-12-01';
let sim: KopisSimulator;
let other: KopisSimulator | undefined;

beforeEach(async () => {
  sim = await startKopisSimulator();
});

afterEach(async () => {
  await sim.close();
  await other?.close();
  other = undefined;
});

/** 글 칸에 따옴표·줄바꿈·태그·한글이 든 보고(직렬화 함수로만 만들어야 그대로 닿는다, ASVS 1.2.3) */
const report = (eventId = EVENT_A): KopisDailyReport =>
  buildDailyReport(DAY, totals(eventId), facts(eventId, { title: '피켓 "첫눈"\n</script><b>앙코르</b>', notice: '줄\n바꿈 \\ 역슬래시' }));

const gateway = (baseUrl = sim.url, timeoutMs?: number) => new HttpKopisGateway(timeoutMs === undefined ? { baseUrl } : { baseUrl, timeoutMs });

describe('R-T16 ⑧ HttpKopisGateway ↔ 대역 서버', () => {
  test('R-T16 ⑧ 200: 설정 주소의 POST /v1/daily-reports에 멱등 키와 JSON 본문을 보내고 receiptId를 받는다. 같은 키는 같은 receiptId다', async () => {
    const r = report();
    const first = await gateway().send(r);
    expect(first).toEqual({ ok: true, receiptId: expect.stringMatching(/^kopis-[0-9a-f]{16}$/) });
    expect(sim.received).toHaveLength(1);
    expect(sim.received[0]).toMatchObject({ method: 'POST', path: '/v1/daily-reports', idempotencyKey: `${DAY}:${EVENT_A}:${r.ledgerHash}`, status: 200 });
    expect(sim.received[0]!.contentType).toMatch(/^application\/json/);
    // 본문은 보고를 JSON으로 직렬화한 그대로다(글 칸의 따옴표·줄바꿈·태그가 바뀌지 않는다)
    expect(sim.received[0]!.body).toEqual(JSON.parse(JSON.stringify(r)));
    expect(sim.accepted.map((a) => ({ reportDate: a.reportDate, eventId: a.eventId, ledgerHash: a.ledgerHash, recountedHash: a.recountedHash }))).toEqual([
      { reportDate: DAY, eventId: EVENT_A, ledgerHash: r.ledgerHash, recountedHash: r.ledgerHash },
    ]);

    const again = await gateway().send(r);
    expect(again).toEqual(first);
    const b = await gateway().send(report(EVENT_B));
    expect(b).toEqual({ ok: true, receiptId: expect.stringMatching(/^kopis-[0-9a-f]{16}$/) });
    expect(b).not.toEqual(first);
  });

  test('R-T16 ⑧ 멈춘 대역 서버(503)와 5xx는 다시 할 실패 UNAVAILABLE이다', async () => {
    sim.stop();
    expect(await gateway().send(report())).toEqual({ ok: false, code: 'UNAVAILABLE' });
    sim.mode = 'error';
    expect(await gateway().send(report())).toEqual({ ok: false, code: 'UNAVAILABLE' });
    sim.resume();
    expect(await gateway().send(report())).toEqual({ ok: true, receiptId: expect.any(String) });
  });

  test('R-T16 ⑧ 400은 REJECTED다(대역 서버가 다시 센 해시가 맞지 않는 본문도 400)', async () => {
    sim.mode = 'reject';
    expect(await gateway().send(report())).toEqual({ ok: false, code: 'REJECTED' });
    sim.resume();
    const r = report();
    const tampered: KopisDailyReport = { ...r, ledger: { ...r.ledger, approvedAmount: r.ledger.approvedAmount + 1 } };
    expect(await gateway().send(tampered)).toEqual({ ok: false, code: 'REJECTED' });
    expect(sim.accepted).toEqual([]);
  });

  test('R-T16 ⑧ 3xx는 따르지 않고 REDIRECT 실패다(옮겨 가라는 주소는 요청을 하나도 받지 않는다)', async () => {
    other = await startKopisSimulator();
    sim.mode = 'redirect';
    sim.redirectTo = `${other.url}/v1/daily-reports`;
    expect(await gateway().send(report())).toEqual({ ok: false, code: 'REDIRECT' });
    expect(sim.received).toHaveLength(1);
    expect(other.received).toEqual([]);
  });

  test('R-T16 ⑧ 200인데 응답 모양이 다르면 BAD_RESPONSE다', async () => {
    sim.mode = 'malformed';
    expect(await gateway().send(report())).toEqual({ ok: false, code: 'BAD_RESPONSE' });
  });

  test('R-T16 ⑧ 연결 실패는 UNAVAILABLE이다', async () => {
    const closed = createServer();
    // real-time: 닫힌 포트(연결 거부)를 만들려고 임시 포트를 잠깐 열었다 닫는다 R-T16
    await new Promise<void>((resolve) => closed.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${(closed.address() as AddressInfo).port}`;
    await new Promise<void>((resolve) => closed.close(() => resolve()));
    expect(await gateway(url).send(report())).toEqual({ ok: false, code: 'UNAVAILABLE' });
  });

  test('R-T16 ⑧ 답하지 않는 대역 서버는 시간 한도에서 TIMEOUT이다', async () => {
    sim.mode = 'hang';
    // real-time: 시간 초과는 HTTP 어댑터의 실제 시간 한도(여기서는 150ms)로만 난다 R-T16
    expect(await gateway(sim.url, 150).send(report())).toEqual({ ok: false, code: 'TIMEOUT' });
    expect(sim.received).toHaveLength(1);
  });
});
