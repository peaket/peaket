// 판매 승인 계약·생성물 시험(BAT-617, LCH-080, RV-05). 실행: pnpm --filter @peaket/api-client test
// 승인 본문은 scales·placeId(선택)·accessibleSeatingCheck(선택)만 받고, artistIds·aliases는 계약과 생성물에 없다.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { describe, expect, test } from 'vitest';
import { CreateOpsSaleReviewApprovalBody, GetOpsSaleReviewResponse } from '../../contracts/src/gen/openapi/ops';
import { GetPartnerProductionSaleReviewResponse } from '../../contracts/src/gen/openapi/partner';
import { OPERATIONS } from '../src/gen/operations';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const spec = parse(readFileSync(join(ROOT, 'docs/api/openapi.yaml'), 'utf8')) as {
  paths: Record<string, { post?: { responses?: Record<string, unknown>; requestBody?: { content: { 'application/json': { schema: Record<string, unknown> } } } } }>;
  components: { schemas: Record<string, { properties?: Record<string, unknown> }> };
};
const approval = spec.paths['/v1/ops/sale-reviews/{productionId}/approvals']!.post!.requestBody!.content['application/json'].schema as {
  required: string[];
  properties: Record<string, unknown>;
};

/** POST의 성공 상태 코드 */
const successOf = (path: string) => Object.keys(spec.paths[path]?.post?.responses ?? {}).filter((status) => status.startsWith('2'));

describe('판매 승인 계약과 생성물', () => {
  test('S-T41 ⑫_[ASVS v5.0.0-8.2.2] 승인 본문은 scales와 placeId·artists·accessibleSeatingCheck를 받는다', () => {
    expect(approval.required).toEqual(['scales']);
    expect(Object.keys(approval.properties).sort()).toEqual(['accessibleSeatingCheck', 'artists', 'placeId', 'scales']);
    expect(Object.keys(approval.properties)).not.toContain('artistIds');
    expect(Object.keys(approval.properties)).not.toContain('aliases');

    const ok = CreateOpsSaleReviewApprovalBody.safeParse({
      scales: [{ eventId: 'ev-1', scale: 'LARGE' }],
      placeId: '3f1c2d9e-0000-4000-8000-000000000001',
      artists: [{ name: '새 이름', artistId: '3f1c2d9e-0000-4000-8000-000000000010' }],
    });
    expect(ok.success).toBe(true);
    for (const extra of [{ artistIds: [] }, { aliases: ['LUMEN CONCERT'] }]) {
      const bad = CreateOpsSaleReviewApprovalBody.safeParse({ scales: [{ eventId: 'ev-1', scale: 'LARGE' }], ...extra });
      expect(bad.success, JSON.stringify(extra)).toBe(false);
    }
    expect(CreateOpsSaleReviewApprovalBody.safeParse({ scales: [] }).success).toBe(false);
  });

  test('S-T41 ⑫ 관제 상세와 파트너 현황의 새 읽기 칸이 계약에 있다', () => {
    const detail = spec.components.schemas.OpsSaleReviewDetail!.properties!;
    for (const key of ['placeId', 'placeName', 'requestedPlace', 'accessibleSeatingCheck', 'artists']) expect(detail).toHaveProperty(key);
    expect(spec.components.schemas.OpsSaleReviewArtist!.properties!).toHaveProperty('artistId');
    expect(spec.components.schemas.PartnerSaleReviewStatus!.properties!).toHaveProperty('title');
    // 생성 TS 모델도 같은 칸을 쓴다(생성기 밖에서 손으로 고치지 않는다)
    const model = readFileSync(join(ROOT, 'packages/api-client/src/gen/model/createOpsSaleReviewApprovalBody.ts'), 'utf8');
    expect(model).not.toContain('artistIds');
    expect(model).not.toContain('aliases');
    expect(model).toContain('artists');
  });

  test('S-T41 ⑫ 생성된 응답 스키마는 새 계약 모양의 관제 상세와 파트너 현황을 버리는 칸 없이 읽는다', () => {
    const detail = { productionId: 'prd-1', title: '겨울 콘서트', placeId: '3f1c2d9e-0000-4000-8000-000000000001', placeName: '피켓 아레나', requestedPlace: false, accessibleSeatingCheck: true, events: [] };
    expect(GetOpsSaleReviewResponse.parse(detail)).toEqual(detail);
    const partner = { title: '겨울 콘서트', saleReview: 'SUBMITTED', hasApprovalHistory: false, events: [] };
    expect(GetPartnerProductionSaleReviewResponse.parse(partner)).toEqual(partner);
  });

  test('S-T41 ⑫ 승인은 200, 승인 요청은 202로 답한다', () => {
    expect(OPERATIONS.createOpsSaleReviewApproval).toMatchObject({ method: 'POST', path: '/v1/ops/sale-reviews/{productionId}/approvals' });
    expect(OPERATIONS.createPartnerProductionSaleReview).toMatchObject({ method: 'POST', path: '/v1/partner/productions/{productionId}/sale-review' });
    expect(successOf(OPERATIONS.createOpsSaleReviewApproval.path)).toEqual(['200']);
    expect(successOf(OPERATIONS.createPartnerProductionSaleReview.path)).toEqual(['202']);
  });
});
