// SCR-048 판매 승인 연결 화면의 배선 시험(BAT-617, LCH-080, d5 §7.9, ASVS 8.2.2·8.2.3).
// 목록·상세·승인·반려 함수, 상태 필터, 새로고침, 읽기 전용 역할, 반려 사유·오류 문구를 소스로 확인한다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { pageSource } from '../../../shared/lib/test-page-source.mjs';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const page = pageSource(new URL('../', import.meta.url));
/** 화면이 읽는 질의(서버 값 캐시, docs/frontend.md §3.1.1) */
const queries = read('../model/sale-review-queries.ts') + read('../../../shared/api/sale-reviews-query.ts');
const model = read('../model/sale-review.ts');
const routePage = read('./Page.tsx');

test('S-T41 ⑫ 화면은 실제 목록·상세·승인·반려 API를 부르고 성공 뒤 다시 읽는다', () => {
  for (const name of ['listOpsSaleReviews', 'getOpsSaleReview', 'createOpsSaleReviewApproval', 'createOpsSaleReviewRejection']) {
    assert.match(page + queries, new RegExp(`\\b${name}\\b`), `${name} 호출이 없다`);
  }
  assert.match(page, /useQuery\(\{ \.\.\.saleReviewsQuery\(filter\)/);
  assert.match(page, /useQuery\(\{ \.\.\.saleReviewQuery\(productionId\)/);
  assert.match(page, /import\('@peaket\/api-client\/endpoints\/ops'\)/);
  assert.match(read('../../../shared/api/ops-read.ts'), /ensureConsoleApi\(\)/);
  assert.match(page, /const load = \(\) => saleReviewChanged\(client, productionId,/);
  assert.match(page, /await load\(/);
  assert.match(page, /useParams/);
});

test('S-T41 ⑫ 목록은 기본 승인 대기와 상태 필터를 쓰고 상세의 반려 사유를 그린다', () => {
  assert.match(page, /saleReviewFilterOf\(sp\.get\('status'\)\)/);
  assert.match(page, /q\.set\('status', next\)/);
  // 상세를 읽지 못해도 목록은 남는다(낡은 링크로 들어와도 다른 공연을 고를 수 있다)
  assert.match(page, /const detailError = detailRead\.isLoadingError \? saleReviewDetailProblem\(detailRead\.error\) : null;/);
  assert.match(page, /\{list\.isError \?/);
  assert.match(page, /rejectionReason/);
  assert.match(page, /반려 사유/);
  assert.match(page, /salePolicy/);
  assert.match(page, /accessibleSeatingCheck/);
  assert.match(page, /placeName/);
});

test('S-T41 ⑫_[ASVS v5.0.0-8.2.2] viewer·CS는 승인·반려 단추가 없고 operator·commander만 누른다', () => {
  assert.match(page, /canAct\(/);
  assert.match(model, /role === 'operator' \|\| role === 'commander'/);
  assert.match(page, /읽기 전용/);
  assert.match(model, /'viewer'/);
  assert.match(model, /'cs_agent'/);
  assert.match(model, /'cs_lead'/);
});

test('S-T41 ⑫ 승인·반려·409 뒤 목록·상세를 새로 읽고, 반려 사유를 검증한다', () => {
  assert.match(page, /problem\.reload/);
  assert.match(page, /await load\(/);
  // 성공 안내 뒤에 서버를 다시 읽는다(안내만 하고 목록·상세를 낡게 두지 않는다)
  assert.match(page, /setNotice\(\{ tone: 'ok'[\s\S]{0,400}setReason\(''\);[\s\S]{0,40}await load\(\)/);
  assert.match(page, /validateRejection\(/);
  assert.match(page, /validateApproval\(/);
  assert.match(page, /validateLinkage\(/);
  assert.match(page, /linkageBody\(/);
});

test('S-T41 ⑫ LCH-080_ 아티스트·공연장 연결과 지급대행 등록 값을 실제 API로 읽고 만든다', () => {
  for (const name of ['listOpsArtists', 'createOpsArtist', 'listOpsPlaces', 'createOpsPlace']) {
    assert.match(page, new RegExp(`\\b${name}\\b`), `${name} 호출이 없다`);
  }
  assert.match(page, /artists/);
  assert.match(page, /requestedPlace/);
  assert.match(page, /payoutAccount/);
  assert.match(page, /pgRegistration/);
  assert.match(page, /지급대행/);
  assert.match(page, /새로 만들기/);
});

test('LCH-090 ㉠㉡ SCR-048은 수요 예측을 읽어 보이고 규모 올리기를 실제 API로 부른다', () => {
  for (const name of ['getOpsEventDemandForecast', 'createOpsEventScaleChange']) {
    assert.match(page + queries, new RegExp(`\\b${name}\\b`), `${name} 호출이 없다`);
  }
  assert.match(page, /demandForecastQuery\(eventId\)/);
  assert.match(model, /mapDemandForecast/);
  assert.match(model, /scaleRaiseIssues/);
  assert.match(model, /scaleChangeBody/);
  assert.match(page, /수요 예측/);
  assert.match(page, /규모 올리기/);
  assert.match(page, /pgPrimary/);
});

test('LCH-090 ㉣ SCR-048은 판매 중지·재개를 사유 코드와 함께 요청하고 재인증·멱등 키를 싣는다', () => {
  for (const name of ['createOpsCommand', 'ReauthDialog']) {
    assert.match(page, new RegExp(`\\b${name}\\b`), `${name} 호출이 없다`);
  }
  assert.match(page, /saleSuspensionCommand\(/);
  assert.match(page, /saleSuspensionProblem\(/);
  assert.match(page, /'Idempotency-Key':/);
  assert.match(page, /'X-Reauth-Token':/);
  assert.match(page, /act="OPS_COMMAND"/);
  assert.match(model, /suspensionReasonLabel/);
  assert.match(model, /suspensionPastOpenTargets/);
  assert.match(page, /판매 중지 요청/);
  assert.match(page, /판매 재개 요청/);
  assert.match(page, /사유 코드/);
});

test('LCH-090 ㉣ 판매 중지·재개 성공·실패 뒤 승인 업무로 이어지고 실패는 이전 상태를 지킨다', () => {
  // 운영 명령 화면의 해당 유형 승인 대기로 가는 딥링크(F-07-4 T2)와 요청자 아닌 commander 안내
  assert.match(page, /\/commands\?state=PENDING_APPROVAL&type=SALE_STOP/);
  assert.match(page, /\/commands\?state=PENDING_APPROVAL&type=SALE_RESUME/);
  assert.ok(page.includes('to={`/commands?state=PENDING_APPROVAL&type=${suspendResult.kind}`}'), '보낸 명령 유형에 맞는 승인 대기 링크가 없다');
  assert.match(page, /운영 명령 승인 열기/);
  assert.match(page, /요청자가 아닌 commander/);
  // 실패는 saleSuspensionProblem의 reload가 참일 때만 다시 읽는다
  assert.match(page, /saleSuspensionProblem\(e\)[\s\S]{0,200}problem\.reload/);
  // 승인 대기·판매 중지 배너와 재개 단추
  assert.match(page, /suspensionApprovalPending/);
  assert.match(page, /판매 중지 승인을 기다립니다/);
  assert.match(page, /공개와 검색에서 빠졌고/);
  assert.match(page, /이미 판매한 티켓은 유효/);
});
