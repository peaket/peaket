// F-07-9 T1 판매자 정보 변경 검토 계약·생성물·MSW 처리기 시험. 실행: pnpm --filter @peaket/api-client test
// 새 경로의 본문(decision·reason 1~500)·역할·멱등 키 없음·응답 모양과 생성 모델, MSW 처리기를 본다.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setupServer } from 'msw/node';
import { parse } from 'yaml';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { CreateOpsPromoterSellerProfileChangeDecisionBody } from '../../contracts/src/gen/openapi/ops';
import { GetPartnerSellerProfileResponse } from '../../contracts/src/gen/openapi/partner';
import {
  getCreateOpsPromoterSellerProfileChangeDecisionMockHandler,
  getGetOpsPromoterMockHandler,
} from '../src/gen/endpoints/ops/ops.msw';
import { OPERATIONS } from '../src/gen/operations';
import { PROBLEM_TYPES } from '../src/gen/problem-types';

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
    // 반려 사유 범주는 선택 칸이다(ADR-0460 결정 5). 필수로 바꾸면 계약의 호환을 깬다
    expect(Object.keys(decision.properties ?? {}).sort()).toEqual(['decision', 'reason', 'reasonCategory']);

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

// ---- 반려 사유 범주와 파트너에게 보일 결과(F-07-9-partner-result, 계획 §3.1, ADR-0460 결정 2·5) ----
describe('J-T45 판매자 정보 변경 결과 계약', () => {
  const CATEGORIES = ['EVIDENCE_MISSING', 'EVIDENCE_MISMATCH', 'REGISTRY_MISMATCH', 'DIFFERENT_BUSINESS', 'OTHER'];
  const outcome = {
    requestId: '0190f3a1-7c2e-7a00-8000-000000000901',
    status: 'REJECTED',
    fields: ['legalName'],
    requestedAt: '2026-12-14T01:00:00.000Z',
    decidedAt: '2026-12-14T02:00:00.000Z',
    reasonCategory: 'OTHER',
  };
  // lastDecision이 없는 이전 판 응답. 나머지 칸은 계약에 맞는 값이라 실패하면 lastDecision 탓이다
  const before = {
    seller: { legalName: '(주)피켓공연', representative: '김대표', address: '서울', phone: '02-1111-2222', email: 'seller@example.test', businessRegNo: '123-45-67890' },
    verifiedAt: '2026-10-01T00:00:00.000Z',
    pendingChange: null,
    pendingSellerChange: null,
  };
  const profile = (lastDecision: unknown) => ({ ...before, lastDecision });

  test('J-T45 ① 요청의 reasonCategory는 다섯 가운데 하나인 선택 칸이고 생성된 본문 스키마가 목록 밖을 거절한다 [ASVS v5.0.0-2.2.1]', () => {
    expect(spec.components.schemas.SellerRejectionCategory).toMatchObject({ type: 'string', enum: CATEGORIES });
    expect(spec.components.schemas.SellerChangeDecision!.properties!.reasonCategory).toMatchObject({ $ref: '#/components/schemas/SellerRejectionCategory' });
    for (const reasonCategory of CATEGORIES) {
      expect(CreateOpsPromoterSellerProfileChangeDecisionBody.safeParse({ decision: 'REJECTED', reason: '반려', reasonCategory }).success, reasonCategory).toBe(true);
    }
    for (const reasonCategory of ['FRAUD', 'other', '', null]) {
      expect(CreateOpsPromoterSellerProfileChangeDecisionBody.safeParse({ decision: 'REJECTED', reason: '반려', reasonCategory }).success, String(reasonCategory)).toBe(false);
    }
  });

  test('J-T45 ① 오류 종류 seller-change-category-invalid는 422이고 결정 경로의 422 설명에 있다', () => {
    const types: Readonly<Record<string, { status: number; title: string }>> = PROBLEM_TYPES;
    expect(types['seller-change-category-invalid']).toEqual({ status: 422, title: '반려에는 사유 범주를 하나 고르고, 승인에는 고르지 않습니다' });
    expect(JSON.stringify((post as { responses?: Record<string, unknown> }).responses?.['422'])).toContain('seller-change-category-invalid');
  });

  test('J-T45 ② SellerChangeOutcome은 여섯 칸뿐이고 글·결정자·바꿀 값 칸이 없다 [ASVS v5.0.0-8.2.3]', () => {
    const schema = spec.components.schemas.SellerChangeOutcome;
    const six = ['decidedAt', 'fields', 'reasonCategory', 'requestId', 'requestedAt', 'status'];
    expect(Object.keys(schema?.properties ?? {}).sort()).toEqual(six);
    expect([...(schema?.required ?? [])].sort()).toEqual(six);
    expect(schema!.properties).toMatchObject({
      status: { type: 'string', enum: ['APPLIED', 'REJECTED'] },
      fields: { type: 'array', items: { type: 'string' } },
      requestedAt: { type: 'string', format: 'date-time' },
      decidedAt: { type: 'string', format: 'date-time' },
      reasonCategory: { type: ['string', 'null'], 'x-extensible-enum': CATEGORIES },
    });
    expect(spec.components.schemas.SellerChangeDecisionResult!.properties!.reasonCategory).toMatchObject({ type: ['string', 'null'], 'x-extensible-enum': CATEGORIES });
    expect(spec.components.schemas.SellerProfile!.properties!.lastDecision).toMatchObject({ oneOf: [{ $ref: '#/components/schemas/SellerChangeOutcome' }, { type: 'null' }] });
  });

  test('J-T45 ③ 409 seller-change-decided에만 싣는 저장된 상태와 범주가 공용 Problem에 있다', () => {
    const problem = spec.components.schemas.Problem!.properties!;
    expect(problem.decidedStatus).toMatchObject({ type: 'string', enum: ['APPLIED', 'REJECTED'] });
    expect(problem.decidedReasonCategory).toMatchObject({ type: ['string', 'null'], 'x-extensible-enum': CATEGORIES });
    for (const key of ['decidedStatus', 'decidedReasonCategory']) {
      expect((problem[key] as { description?: string }).description, key).toContain('관제 판매자 정보 변경 결정의 409 seller-change-decided에만');
    }
  });

  test('J-T45 ②⑦ 생성된 응답 스키마는 lastDecision의 여섯 칸·null·이전 판 응답과 나중에 늘 범주를 받는다', () => {
    for (const reasonCategory of [...CATEGORIES, null, 'NEW_CATEGORY']) {
      const parsed = GetPartnerSellerProfileResponse.safeParse(profile({ ...outcome, reasonCategory }));
      expect(parsed.success, String(reasonCategory)).toBe(true);
      expect(parsed.data).toMatchObject({ lastDecision: { ...outcome, reasonCategory } });
    }
    expect(GetPartnerSellerProfileResponse.safeParse(profile(null)).data).toMatchObject({ lastDecision: null });
    expect(GetPartnerSellerProfileResponse.safeParse(before).success).toBe(true);
    expect(GetPartnerSellerProfileResponse.safeParse(profile({ ...outcome, status: 'IN_REVIEW' })).success).toBe(false);
  });
});
