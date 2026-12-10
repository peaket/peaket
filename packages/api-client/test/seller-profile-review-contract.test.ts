// F-07-9 T1 판매자 정보 변경 검토 계약·생성물·MSW 처리기 시험. 실행: pnpm --filter @peaket/api-client test
// 새 경로의 본문(decision·reason 1~500)·역할·멱등 키 없음·응답 모양과 생성 모델, MSW 처리기를 본다.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setupServer } from 'msw/node';
import { parse } from 'yaml';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { CreateOpsPromoterSellerProfileChangeDecisionBody } from '../../contracts/src/gen/openapi/ops';
import {
  getCreateOpsPromoterSellerProfileChangeDecisionMockHandler,
  getGetOpsPromoterMockHandler,
} from '../src/gen/endpoints/ops/ops.msw';
import { OPERATIONS } from '../src/gen/operations';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const spec = parse(readFileSync(join(ROOT, 'docs/api/openapi.yaml'), 'utf8')) as {
  paths: Record<string, Record<string, { operationId?: string; 'x-peaket-roles'?: string[]; 'x-peaket-trace-rare'?: boolean; parameters?: { $ref?: string }[]; requestBody?: { content: { 'application/json': { schema: { $ref?: string } } } } }>>;
  components: { schemas: Record<string, { properties?: Record<string, unknown>; required?: string[] }> };
};
const PATH = '/v1/ops/promoters/{promoterId}/seller-profile-change-decisions/{requestId}';
const post = spec.paths[PATH]!.post!;

const server = setupServer(
  getGetOpsPromoterMockHandler({
    promoterId: 'prom-1',
    legalName: '(주)피켓공연',
    pendingSellerChange: {
      requestId: 'req-1',
      status: 'IN_REVIEW',
      fields: ['phone'],
      requestedAt: '2026-12-02T01:00:00.000Z',
      identityReviewRequired: false,
      changes: [{ field: 'phone', newValue: '02-1111-2222' }],
      evidenceRef: '사업자등록증 2026-12',
    },
  }),
  getCreateOpsPromoterSellerProfileChangeDecisionMockHandler({
    promoterId: 'prom-1',
    requestId: 'req-1',
    status: 'APPLIED',
    decidedAt: '2026-12-02T02:00:00.000Z',
    reason: '사업자등록증과 대조했습니다',
    fields: ['phone'],
    seller: { legalName: '(주)피켓공연', representative: '김대표', address: '서울', phone: '02-1111-2222', email: 'seller@example.test', businessRegNo: '123-45-67890' },
  }),
);

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

describe('F-07-9 T1-09 판매자 정보 변경 검토 계약', () => {
  test('F-07-9 T1-09 operator·commander만 부르고, decision·reason은 닫힌 본문이며 멱등 키를 받지 않는다', () => {
    expect(post.operationId).toBe('createOpsPromoterSellerProfileChangeDecision');
    expect(post['x-peaket-roles']).toEqual(['operator', 'commander']);
    expect(post['x-peaket-trace-rare']).toBe(true);
    expect(post.parameters?.some((p) => p.$ref?.endsWith('/IdempotencyKey'))).toBe(false);
    expect(post.requestBody?.content['application/json'].schema.$ref).toBe('#/components/schemas/SellerChangeDecision');

    const decision = spec.components.schemas.SellerChangeDecision!;
    expect(decision.required?.sort()).toEqual(['decision', 'reason']);
    expect(Object.keys(decision.properties ?? {}).sort()).toEqual(['decision', 'reason']);

    expect(CreateOpsPromoterSellerProfileChangeDecisionBody.safeParse({ decision: 'APPLIED', reason: '확인' }).success).toBe(true);
    expect(CreateOpsPromoterSellerProfileChangeDecisionBody.safeParse({ decision: 'REJECTED', reason: '반려' }).success).toBe(true);
    for (const bad of [
      { decision: 'APPROVE', reason: '확인' },
      { decision: 'APPLIED' },
      { decision: 'APPLIED', reason: '' },
      { decision: 'APPLIED', reason: '가'.repeat(501) },
      { decision: 'APPLIED', reason: '확인', extra: true },
    ]) {
      expect(CreateOpsPromoterSellerProfileChangeDecisionBody.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  test('F-07-9 T1-09 파트너·관제 응답이 같은 pendingSellerChange 요약을 쓴다', () => {
    const summary = spec.components.schemas.SellerChangeSummary!;
    for (const key of ['requestId', 'status', 'fields', 'requestedAt', 'identityReviewRequired', 'changes', 'evidenceRef']) expect(summary.properties).toHaveProperty(key);
    for (const key of ['pendingSellerChange', 'pendingChange']) expect(spec.components.schemas.SellerProfile!.properties).toHaveProperty(key);
    expect(spec.components.schemas.OpsPromoterDetail!.properties).toHaveProperty('pendingSellerChange');
    const result = spec.components.schemas.SellerChangeDecisionResult!;
    for (const key of ['promoterId', 'requestId', 'status', 'decidedAt', 'reason', 'fields', 'seller']) expect(result.properties).toHaveProperty(key);
    // 생성 작업 표도 같은 메서드·경로·호스트이고 자연 멱등이라 idempotent 표시가 없다.
    expect(OPERATIONS.createOpsPromoterSellerProfileChangeDecision).toMatchObject({ method: 'POST', path: PATH, host: 'ops-api', kind: 'write' });
    expect('idempotent' in OPERATIONS.createOpsPromoterSellerProfileChangeDecision && OPERATIONS.createOpsPromoterSellerProfileChangeDecision.idempotent).toBe(false);
  });

  test('F-07-9 T1-09 MSW 처리기가 pendingSellerChange와 결정 결과를 답한다', async () => {
    const detail = await fetch('http://api.test/v1/ops/promoters/prom-1');
    expect(detail.status).toBe(200);
    expect(await detail.json()).toMatchObject({
      pendingSellerChange: { requestId: 'req-1', status: 'IN_REVIEW', changes: [{ field: 'phone', newValue: '02-1111-2222' }], evidenceRef: '사업자등록증 2026-12' },
    });

    const decided = await fetch('http://api.test/v1/ops/promoters/prom-1/seller-profile-change-decisions/req-1', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ decision: 'APPLIED', reason: '사업자등록증과 대조했습니다' }),
    });
    expect(decided.status).toBe(200);
    expect(await decided.json()).toMatchObject({ promoterId: 'prom-1', requestId: 'req-1', status: 'APPLIED', fields: ['phone'], seller: { phone: '02-1111-2222' } });
  });
});
