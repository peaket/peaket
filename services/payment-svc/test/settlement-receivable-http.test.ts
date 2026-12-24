// FIXPT ①~③ payment 내부 미수금 목록 400 본문(F-07-15, GAT-130, J-T32, guidelines §2).
// 정본 docs/api/openapi.yaml 214행 invalid-query는 400 '목록 조건이 올바르지 않습니다'이고,
// 이번 요청에서 무엇이 틀렸는지는 detail이 맡는다. 실제 SettlementModule·InternalSettlementController·
// ProblemFilter·직렬화를 지나 응답 JSON을 그대로 본다(settlement-flow-support.ts의 settlementFlow).
// 조립에 내부 토큰을 걸지 않으므로(settlementFlow) 토큰 거절은 보지 않는다.
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { settlementFlow, type SettlementFlow } from './settlement-flow-support.js';

const NOW = Date.parse('2026-12-10T06:00:00.000Z');
const TITLE = '목록 조건이 올바르지 않습니다';

let flow: SettlementFlow;
beforeEach(async () => {
  flow = await settlementFlow({ now: NOW });
});
afterEach(async () => {
  await flow.close();
});

const get = (query: string) => flow.svc.http.inject({ method: 'GET', url: `/internal/v1/settlements/receivables${query}` });
const json = (r: { payload: string }): Record<string, unknown> => JSON.parse(r.payload) as Record<string, unknown>;

describe('FIXPT ①~③ payment 내부 미수금 목록 400 본문', () => {
  test('FIXPT ① limit=0은 400 invalid-query이고 정본 title과 limit detail을 싣는다', async () => {
    const r = await get('?limit=0');
    expect(r.statusCode, r.payload).toBe(400);
    expect(json(r)).toMatchObject({ status: 400, type: expect.stringMatching(/\/invalid-query$/), title: TITLE, detail: 'limit이 맞지 않습니다' });
  });

  test('J-T32 [ASVS v5.0.0-15.3.7] 정산서·지급 묶음·미수금 내부 목록은 같은 조건을 두 번 보내면 400 invalid-query다', async () => {
    for (const path of ['statements?status=HELD&status=PAID', 'statements?limit=1&limit=2', 'payout-batches?pg=TOSS&pg=PORTONE', 'receivables?promoterId=a&promoterId=b']) {
      const r = await flow.svc.http.inject({ method: 'GET', url: `/internal/v1/settlements/${path}` });
      expect(r.statusCode, path).toBe(400);
      expect(json(r).type, path).toMatch(/\/invalid-query$/);
    }
  });

  test('FIXPT ② status=CLOSED는 400 invalid-query이고 같은 정본 title과 status detail을 싣는다', async () => {
    const r = await get('?status=CLOSED');
    expect(r.statusCode, r.payload).toBe(400);
    expect(json(r)).toMatchObject({ status: 400, type: expect.stringMatching(/\/invalid-query$/), title: TITLE, detail: 'status가 맞지 않습니다' });
  });

  test('FIXPT ③ cursor=not-a-cursor는 400 invalid-query이고 같은 정본 title과 커서 detail을 싣는다', async () => {
    const r = await get('?cursor=not-a-cursor');
    expect(r.statusCode, r.payload).toBe(400);
    expect(json(r)).toMatchObject({ status: 400, type: expect.stringMatching(/\/invalid-query$/), title: TITLE, detail: '미수금 목록 커서가 맞지 않습니다' });
  });
});
