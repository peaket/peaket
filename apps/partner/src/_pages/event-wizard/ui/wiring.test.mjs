// SCR-021 5단계 판매 승인 요청 화면의 배선 시험(BAT-617, LCH-080, d5 §6.4, ASVS 8.2.2·8.2.3).
// 실제 API 함수·상태 새로고침·변경 취소·권한 문구를 소스로 확인한다. 확인 창·반려 사유·거절 알림은 sale-review-screen, 이전 단계 링크는 postcode-screen 시험이 눌러 본다.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { PARTNER_API_SOURCE } from '../../../shared/lib/test-partner-api-source.mjs';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
/** 5단계 실제 화면을 이루는 원본 모두: 화면, 그 부품들, 입력과 전송의 훅 */
const PARTS = readdirSync(new URL('./sale-review/', import.meta.url)).filter((f) => !f.includes('.test.')).map((f) => `./sale-review/${f}`);
const page = ['./LiveSaleReview.tsx', ...PARTS, '../model/use-sale-review-form.ts', '../model/use-sale-review-request.ts', '../model/use-notice-focus.ts'].map(read).join('\n');
const readQuery = read('../model/sale-review-query.ts');
const model = read('../model/sale-review-live.ts');
const wizard = read('./EventWizardPage.tsx');
const api = PARTNER_API_SOURCE;

test('S-T41 ⑫ 화면은 실제 판매 승인 현황·요청·변경 취소 API를 부르고 성공 뒤 다시 읽는다', () => {
  for (const name of ['getPartnerProductionSaleReview', 'createPartnerProductionSaleReview', 'deletePartnerProductionSaleReview']) {
    assert.match(page + readQuery, new RegExp(`\\b${name}\\b`), `${name} 호출이 없다`);
  }
  assert.match(page, /useQuery\(saleReviewQuery\(productionId\)\)/);
  assert.match(page, /import\('@\/shared\/api'\)/);
  assert.match(page, /partnerApi\(\)\.request/);
  assert.match(page, /await productionChanged\(queryClient, productionId\)/);
  assert.match(page, /await rereadChanged\(\{ keepsTyped: (true|false) \}\)/);
  assert.match(page, /spinner|불러오는 중/);
});

test('S-T41 ⑫_[ASVS v5.0.0-8.2.2] 파트너 실무자에게 요청·변경 취소 단추가 꺼지고 403을 권한 문구로 보인다', () => {
  // 꺼지는 동작은 _app/layouts/member-role.test.mjs(SA-06 8)가 눌러서 본다
  assert.match(model, /partner-admin-required/);
  assert.match(model, /파트너 관리자만/);
  assert.match(page, /canRequest/);
  assert.match(page, /canCancel/);
});

test('S-T41 ⑫_[ASVS v5.0.0-8.2.3] 계좌번호는 요청 본문에만 있고 화면 저장소·응답 표시에 남기지 않는다', () => {
  assert.equal(/localStorage\.|sessionStorage\.|window\.localStorage|window\.sessionStorage/.test(page), false, '브라우저 저장소를 쓴다');
  assert.equal(/localStorage\.|sessionStorage\./.test(model), false, '모델이 브라우저 저장소를 쓴다');
  // 현황 응답에서 계좌를 채우지 않는다
  assert.match(model, /payout: \{ bankCode: '', accountNumber: '', holderName: '' \}/);
  // 계좌번호를 어디에 쓰는지 알리고, 내부 단계 코드는 보이지 않는다
  assert.match(page, /계좌번호는 결제사에 등록할 때만 쓰고, 끝 4자리만 남깁니다/);
  assert.doesNotMatch(page, /지급대행 연동|LCH-110/);
});

test('S-T41 ⑫ 실제 공연만 연결 화면을 쓰고 목업 공연은 지금 보드를 남긴다', () => {
  assert.match(wizard, /getProduction\(eventId\)/);
  assert.match(wizard, /<LiveSaleReview productionId=\{eventId\}/);
  assert.match(wizard, /mode === 'sale-review'/);
});
