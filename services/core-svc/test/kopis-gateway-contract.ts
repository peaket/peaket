// 전산망 보내기 포트 KopisGateway의 계약 시험 묶음(R-T16 ⑧, ADR-0433 결정 8, 시험 리뷰 RV-05).
// 진짜 짝(HttpKopisGateway + test/kopis-simulator.ts)과 일 시험이 쓰는 대역(ScriptedGateway)이 같은 묶음을 돈다(행동 짝).
// make()는 시험마다 새 게이트웨이와, 다음 보내기의 결과를 정하는 script()를 준다.
import { afterEach, describe, expect, test } from 'vitest';
import { buildDailyReport, type KopisGateway } from '../src/modules/kopis/index.js';
import { EVENT_A, EVENT_B, facts, type FailCode, totals } from './kopis-doubles.js';

export interface GatewayUnderTest {
  gateway: KopisGateway;
  /** 이 뒤의 보내기 결과: 'ok'면 받아들이고, 아니면 그 실패 code가 나게 한다 */
  script(outcome: 'ok' | FailCode): void;
  close(): Promise<void>;
}

const DAY = '2026-12-01';
const report = (eventId: string) => buildDailyReport(DAY, totals(eventId), facts(eventId));
const FAILURES: readonly FailCode[] = ['UNAVAILABLE', 'TIMEOUT', 'REDIRECT', 'REJECTED', 'BAD_RESPONSE'];

export function describeKopisGatewayContract(label: string, make: () => Promise<GatewayUnderTest>): void {
  describe(`R-T16 ⑧ 전산망 보내기 포트 계약(${label})`, () => {
    let u: GatewayUnderTest | undefined;
    afterEach(async () => {
      await u?.close();
      u = undefined;
    });

    test('R-T16 ⑧ 받아들이면 빈 값이 아닌 receiptId이고, 같은 보고는 같은 receiptId, 다른 회차는 다른 receiptId다', async () => {
      u = await make();
      u.script('ok');
      const first = await u.gateway.send(report(EVENT_A));
      expect(first).toEqual({ ok: true, receiptId: expect.stringMatching(/^\S+$/) });
      expect(await u.gateway.send(report(EVENT_A))).toEqual(first);
      const other = await u.gateway.send(report(EVENT_B));
      expect(other).toEqual({ ok: true, receiptId: expect.stringMatching(/^\S+$/) });
      expect(other).not.toEqual(first);
    });

    test('R-T16 ⑧ 실패 다섯 가지는 던지지 않고 { ok: false, code }로 그 code 그대로 나온다', async () => {
      u = await make();
      for (const code of FAILURES) {
        u.script(code);
        expect(await u.gateway.send(report(EVENT_A)), code).toEqual({ ok: false, code });
      }
      u.script('ok');
      expect(await u.gateway.send(report(EVENT_A))).toEqual({ ok: true, receiptId: expect.any(String) });
    });
  });
}
