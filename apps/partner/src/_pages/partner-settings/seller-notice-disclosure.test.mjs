// F-07-9 T1 LCH-170 SCR-020 판매자 정보의 배선과 문구(AC-05·AC-06·AC-08).
// 실제 판(SellerLive)이 GET·POST·역할 분기를 실제 함수로 잇는지, 순수 렌더(seller-live-view)가 7항목·법정 고지·
// 정산 주체 표·계좌 가림을 그리는지 본다. ?state= 미리보기는 보드 그림을 그대로 쓰는지 따로 본다.
// 정본: transfer-refund §2.2·§4, settlement §3·§6·§9, POL-037·POL-039, ASVS settlement 8.2.3·14.2.6.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const live = ['./ui/live/SellerLive.tsx', './ui/live/SellerChangeDialog.tsx', './model/use-seller-change.ts'].map((rel) => readFileSync(new URL(rel, import.meta.url), 'utf8')).join('\n');
const view = readFileSync(new URL('./ui/seller-live-view.ts', import.meta.url), 'utf8');
const model = readFileSync(new URL('./model/seller-live.ts', import.meta.url), 'utf8');
const page = readFileSync(new URL('./ui/SellerPage.tsx', import.meta.url), 'utf8');

test('F-07-9 T1-14 LCH-170 실제 판은 GET seller-profile·GET payout-account를 함께 부르고 ?state=가 없을 때만 열린다', () => {
  // 두 요청이 실제로 나가고, 계좌를 읽지 못해도 화면을 그리는 것은 ui/live/seller-queries.test.mjs(FE-T50 ㉕·㉖)가 화면을 열어 본다
  assert.match(live, /useQuery\(sellerProfileQuery\)/);
  assert.match(live, /useQuery\(payoutAccountQuery\)/);
  assert.match(page, /readParam\(sp, 'state'\) === undefined/);
  assert.match(page, /<SellerLive isMember=\{pv\.isMember\} \/>/);
  assert.match(page, /PreviewStateSwitcher path=\{routes\.settingsSeller\(\)\}/);
});

test('F-07-9 T1-15 LCH-170 [ASVS v5.0.0-8.2.3] 관리자만 변경 요청을 보내고 실무자는 이유 글만 본다(서버 403도 같은 문구)', () => {
  assert.match(live, /const body = sellerChangeBody\(draft\);/);
  assert.match(live, /createSellerProfileChangeRequest\(body, idempotencyKey\)/);
  assert.match(live, /if \(isMember\) return;/);
  assert.match(live, /max-md:hidden/);
  assert.match(view, /변경 요청은 파트너 관리자만 할 수 있습니다/);
  assert.match(live, /판매자 정보를 다시 확인합니다/);
  assert.match(live, /sellerChangeProblemMessage/);
  assert.doesNotMatch(live, /X-Reauth-Token|reauthToken/);
});

test('F-07-9 T1-15 LCH-170 판매자 정보·정산 주체는 실제 판매자 상호와 정산 계좌 값으로 그린다', () => {
  assert.match(view, /performanceSellerNotice\(sellerNameOf\(profile\)\)/);
  assert.match(view, /settlementDisclosure\(\{ sellerName: sellerNameOf\(profile\), payoutHolder: '', commissionRate: '' \}\)/);
  assert.match(view, /payoutAccountText\(payout, bankNames\)/);
  assert.match(view, /중개자 지위와 정산/);
  assert.match(view, /routes|href="\/settings\/payout"|\/settings\/payout/);
});

test('F-07-9 T1-16 LCH-170 [ASVS v5.0.0-14.2.6] 계좌 전체 번호는 어느 판에도 없다', () => {
  for (const source of [live, view, model, page]) {
    assert.doesNotMatch(source, /accountNumber/);
    assert.doesNotMatch(source, /accountMasked/);
  }
  assert.match(model, /payoutAccountLast4/);
  assert.match(model, /\*\*\*\*\$\{last4\}/);
});

test('F-07-9 T1-16 LCH-170 [ASVS v5.0.0-1.2.1] 판매자 이름·고지는 글자 노드로만 그린다(dangerouslySetInnerHTML 0건)', () => {
  for (const source of [live, view, page]) assert.doesNotMatch(source, /dangerouslySetInnerHTML\s*[=:]/);
  assert.match(view, /\{performanceSellerNotice|performanceSellerNotice\(/);
});

test('F-07-9 T1-17 LCH-170 [ASVS v5.0.0-8.2.3] 판매자 정보 API 계약은 7항목+면제 근거만 주고 정산 계좌를 싣지 않는다', () => {
  const openapi = readFileSync(new URL('../../../../../docs/api/openapi.yaml', import.meta.url), 'utf8');
  const profile = openapi.split('\n').find((l) => l.startsWith('    SellerProfile:'));
  const info = openapi.split('\n').find((l) => l.startsWith('    SellerInfo:'));
  assert.ok(profile && info, 'SellerProfile·SellerInfo 스키마를 찾지 못했다');
  assert.doesNotMatch(profile, /payoutAccount|accountNumber|accountMasked/);
  for (const key of ['legalName', 'representative', 'address', 'phone', 'email', 'businessRegNo', 'mailOrderReportNo', 'exemptionBasis']) assert.ok(info.includes(key), key);
});

test('F-07-9 T1-17 LCH-170 ?state= 미리보기는 보드 그림(목업 값)을 그대로 쓰고 실제 API를 부르지 않는다', () => {
  assert.match(page, /stellaOrg\.seller/);
  assert.match(page, /performanceSellerNotice\(seller\.companyName\)/);
  assert.match(page, /payoutHolder: stellaOrg\.payout\.holder/);
  assert.match(page, /commissionRate: stellaOrg\.commissionRate/);
  assert.match(page, /SELLER_FIELDS\.map/);
});

test('AC-06·G-06 EventOverviewPage·StepSeller는 복사 문장이 아니라 공용 고지 함수를 렌더한다', () => {
  for (const rel of ['../event-overview/ui/EventOverviewPage.tsx', '../event-wizard/ui/StepSeller.tsx']) {
    const text = readFileSync(new URL(rel, import.meta.url), 'utf8');
    assert.match(text, /performanceSellerNotice/);
    assert.match(text, /\{performanceSellerNotice\([^)]*companyName\)\}/);
    assert.doesNotMatch(text, /PEAKET은 통신판매중개자로서 이 공연의 당사자가 아닙니다/);
  }
});
