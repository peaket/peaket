// PRF-175-FIX FX-14 세부 4(시험 담당 claude-wave-cs-test-prf175fix, 계획 docs/review/plans/PRF-175-FIX.md §1 D14·§4 FX-14).
// purchase 보상 실행기가 보내는 '보상 실패' 건 요청 본문(짝 표 purchase test/fixtures/compensation-failed-case-body.json, P-T75 꼴)을
// 실제 ops 받는 층(POST /internal/v1/cs-cases, Fastify 경로·본문 검사)에 넣는다. ops 코드는 바꾸지 않는다(ADR-0423 결정 9: 받는 종류·기한 규칙 그대로).
// 정본: transfer-refund §7.1 '환급 실패'(결과 3영업일), d5 §7.6 '환급 실패' 행, ADR-0364 결정 1(영업일 달력, 같은 KST 시각), ADR-0423 결정 9(category COMPENSATION, 대상 주문 ID,
// 기한 시작은 건 요청 시각 createdAt, 고정 eventKey라 다시 보내도·해결 뒤에도 건 하나). 공휴일은 시험 달력(cs-support.ts HOLIDAYS: 2026-11-25·12-03·12-04)이다.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { csHarness, type CsHarness } from './cs-support.js';

interface BodyCase {
  name: string;
  input: { orderId: string; failedAtMs: number };
  body: Record<string, unknown> & { sourceId: string; createdAt: string };
}
const FIXTURE = JSON.parse(readFileSync(fileURLToPath(new URL('../../purchase-svc/test/fixtures/compensation-failed-case-body.json', import.meta.url)), 'utf8')) as { nowMs: number; cases: BodyCase[] };

/**
 * 결과 기한 = createdAt + 3영업일(같은 KST 시각)을 시험 달력으로 손으로 센 값.
 * 11-24(화) 14:00 KST → 11-25(수) 공휴일 → 11-26(목) 1 → 11-27(금) 2 → 11-30(월) 3.
 * 12-01(화) 14:00 KST → 12-02(수) 1 → 12-03·04 공휴일, 주말 → 12-07(월) 2 → 12-08(화) 3
 */
const RESULT_DUE: Record<string, string> = {
  '2026-11-24T05:00:00.000Z': '2026-11-30T05:00:00.000Z',
  '2026-12-01T05:00:00.000Z': '2026-12-08T05:00:00.000Z',
};

let h: CsHarness;
beforeAll(async () => {
  h = await csHarness({ nowIso: new Date(FIXTURE.nowMs).toISOString() });
});
afterAll(async () => {
  await h?.close();
});

describe('PRF-175-FIX FX-14 보상 실패 건을 ops가 받는다', () => {
  test('P-T39 ③ PRF-175-FIX FX-14 세부 4 짝 표의 본문마다 실제 내부 경로가 202 accepted: true이고 건은 REFUND_FAILED·대상 주문·category COMPENSATION·OPEN·결과 기한 = createdAt + 3영업일(공휴일을 건넘)이며, cs_agent 목록에 있고, 같은 본문을 두 번·해결 뒤 다시 보내도 건은 하나다', async () => {
    expect(FIXTURE.cases).toHaveLength(2);
    const agent = h.as('cs_agent');
    const lead = h.as('cs_lead');
    for (const c of FIXTURE.cases) {
      const first = await h.intake(c.body);
      expect([first.status, first.body.accepted], c.name).toEqual([202, true]);
      const caseId = first.body.caseId!;
      const view = await h.get(agent, caseId);
      expect(view.status, c.name).toBe(200);
      expect(view.body, c.name).toMatchObject({ caseId, kind: 'REFUND_FAILED', targetRef: c.body.sourceId, category: 'COMPENSATION', status: 'OPEN', resultDueAt: RESULT_DUE[c.body.createdAt] });
      const listed = await h.list(agent, 'kind=REFUND_FAILED&limit=100');
      expect(listed.status, c.name).toBe(200);
      expect((listed.body.items as { caseId: string }[]).map((x) => x.caseId), c.name).toContain(caseId);

      const again = await h.intake(c.body);
      expect([again.status, again.body.caseId], `${c.name} 다시`).toEqual([202, caseId]);

      const resolved = await h.patch(lead, caseId, { status: 'RESOLVED', resultNote: '결제사 관리 화면에서 취소 완료를 확인함' }, view.etag);
      expect(resolved.status, `${c.name} 해결 ${JSON.stringify(resolved.body)}`).toBe(200);
      const afterResolve = await h.intake(c.body);
      expect([afterResolve.status, afterResolve.body.caseId], `${c.name} 해결 뒤 다시`).toEqual([202, caseId]);
      expect((await h.get(agent, caseId)).body, c.name).toMatchObject({ status: 'RESOLVED' });
      const open = await h.list(lead, 'kind=REFUND_FAILED&limit=100');
      expect((open.body.items as { targetRef: string }[]).filter((x) => x.targetRef === c.body.sourceId), `${c.name} 열린 건`).toEqual([]);
    }
  });
});
