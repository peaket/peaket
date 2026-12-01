// F-07-9 T1 LCH-170 SCR-020 판매자 정보 실제 판의 렌더(AC-05·AC-08, d5 §6.1 ⑧, §3.9).
// 훅 없이 API 결과를 받는 SellerLiveView를 React로 그려 7항목·법정 고지·정산 주체·검토 중·역할·계좌 가림을 본다.
// 360/768 카드 1열/2열은 클래스(md:grid-cols-2)와 브라우저 시험(reflow/partner-mobile.spec.mjs)이 맡는다.
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

register('../../../shared/lib/test-ts-resolve.mjs', import.meta.url);
const load = () => import('./seller-live-view.ts');

const seller = {
  legalName: '(주)피켓공연',
  representative: '대표자',
  address: '서울 어딘가 1',
  phone: '02-0000-0000',
  email: 'seller@example.test',
  businessRegNo: '123-45-67890',
  mailOrderReportNo: '2026-서울-0001',
};

const profile = (over = {}) => ({ seller, verifiedAt: '2026-10-01T00:00:00.000Z', pendingChange: null, ...over });
const payout = { bankCode: '20', payoutAccountLast4: '1234', holderVerified: true, holdUntil: null, agencySyncPending: false, version: 1 };

const render = async (props) => {
  const { SellerLiveView } = await load();
  return renderToStaticMarkup(createElement(SellerLiveView, props));
};

test('F-07-9 T1-08 LCH-170 [ASVS v5.0.0-8.2.3] 판매자 정보 카드는 7항목·마지막 확인·법정 고지 원문을 실제 값으로 그린다', async () => {
  const html = await render({ mode: 'ready', isMember: false, profile: profile(), payout, bankNames: { '20': '우리은행' } });
  const sellerCard = html.slice(html.indexOf('aria-labelledby="h-seller"'), html.indexOf('aria-labelledby="h-disclosure"'));
  for (const label of ['상호', '대표자', '주소', '전화', '전자우편', '사업자등록번호', '통신판매업 신고번호']) assert.ok(sellerCard.includes(`<dt>${label}</dt>`), label);
  assert.equal((sellerCard.match(/<dt/g) ?? []).length, 7, '판매자 7항목');
  assert.match(html, /\(주\)피켓공연/);
  assert.match(html, /마지막 확인 10\/1 · PEAKET 판매 승인에 쓰인 값/);
  assert.match(html, /법정 고지/);
  assert.match(html, /PEAKET은 통신판매중개자로서 이 공연의 당사자가 아닙니다/);
  assert.match(html, /예매 취소와 환불은 PEAKET이 처리합니다/);
});

test('F-07-9 T1-08 LCH-170 정산 주체 카드는 판매자·예금주·수수료율·환불·양도 다섯 행과 실제 계좌(은행·끝 4자리)를 보인다', async () => {
  const html = await render({ mode: 'ready', isMember: false, profile: profile(), payout, bankNames: { '20': '우리은행' } });
  assert.match(html, /중개자 지위와 정산/);
  for (const label of ['판매자(정산 받는 곳)', '정산 계좌 예금주', '중개수수료율', '예매 취소·환불', '양도·재판매']) assert.ok(html.includes(`<dt>${label}</dt>`), label);
  assert.match(html, /확인 필요 · 판매자 상호나 대표자와 같아야 합니다/);
  assert.match(html, /정산 계좌: 우리은행 \*\*\*\*1234 · 예금주 확인 완료/);
  assert.match(html, /href="\/settings\/payout"/);
  assert.doesNotMatch(html, /1234567890|\d{6,}-\d{2,}-\d{5,}/);
});

test('F-07-9 T1-09 LCH-170 검토 중 요청은 요청일·바꿀 항목·POL-039 재확인을 배지와 배너로 보인다', async () => {
  const html = await render({
    mode: 'ready',
    isMember: false,
    profile: profile({ pendingChange: { requestId: 'req-1', status: 'IN_REVIEW', fields: ['legalName', 'representative'], requestedAt: '2026-10-15T01:00:00.000Z', identityReviewRequired: true } }),
  });
  assert.match(html, /검토 중 · 10\/15 요청/);
  assert.match(html, /바꿀 항목: 상호 · 대표자/);
  assert.match(html, /확인이 끝날 때까지 지금 정보가 공연 상세와 결제 화면에 보입니다/);
  assert.match(html, /POL-039/);
});

test('F-07-9 T1-10 LCH-170 [ASVS v5.0.0-8.2.3] 실무자는 변경 요청을 할 수 없고 이유가 모바일·데스크톱에 모두 보인다', async () => {
  const html = await render({ mode: 'ready', isMember: true, profile: profile() });
  assert.match(html, /변경 요청은 파트너 관리자만 할 수 있습니다/);
  assert.match(html, /<button[^>]*aria-disabled="true"[^>]*>변경 요청<\/button>/);
  assert.match(html, /banner banner-warning md:hidden/);
  assert.doesNotMatch(html, /판매자 정보 변경 요청은 태블릿이나 데스크톱에서 합니다/);
});

test('F-07-9 T1-10 LCH-170 관리자의 [변경 요청]은 휴대폰에서 숨고 안내 카드가 그 자리를 대신한다', async () => {
  const html = await render({ mode: 'ready', isMember: false, profile: profile() });
  assert.match(html, /<button[^>]*max-md:hidden[^>]*>변경 요청<\/button>/);
  assert.match(html, /판매자 정보 변경 요청은 태블릿이나 데스크톱에서 합니다/);
  assert.match(html, /휴대폰에서는 볼 수만 있습니다/);
});

test('F-07-9 T1-11 LCH-170 정보 카드와 정산 주체 카드는 360에서 1열, 768(md)부터 2열이다', async () => {
  const html = await render({ mode: 'ready', isMember: false, profile: profile() });
  assert.match(html, /grid gap-4 md:grid-cols-2 md:gap-5 max-md:gap-3/);
  const sellerCard = html.indexOf('aria-labelledby="h-seller"');
  const disclosureCard = html.indexOf('aria-labelledby="h-disclosure"');
  assert.ok(sellerCard > -1 && disclosureCard > sellerCard, '두 카드가 같은 격자 안에 순서대로 있다');
});

test('F-07-9 T1-12 LCH-170 [ASVS v5.0.0-1.2.1] 판매자 상호·7항목에 HTML을 넣어도 요소가 생기지 않는다', async () => {
  const evil = '<img src=x onerror=alert(1)>';
  const html = await render({
    mode: 'ready',
    isMember: false,
    profile: profile({ seller: { ...seller, legalName: `(주)${evil}`, address: `주소 ${evil}` } }),
  });
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(html, /<img src=x/);
  for (const rel of ['./seller-live-view.ts', './live/SellerLive.tsx', './SellerPage.tsx']) {
    const source = readFileSync(new URL(rel, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /dangerouslySetInnerHTML\s*[=:]/, rel);
  }
});

test('F-07-9 T1-12 LCH-170 불러오는 중·실패는 같은 자리에서 상태 카드로 보인다', async () => {
  assert.match(await render({ mode: 'loading', isMember: false }), /판매자 정보를 불러오는 중입니다/);
  const html = await render({ mode: 'error', isMember: false, error: { status: 503 }, onRetry: () => undefined });
  assert.match(html, /서버가 응답하지 못했습니다/);
  assert.match(html, /다시 불러오기/);
});

test('F-07-9 T1-13 LCH-170 접수·오류 배너는 역할에 맞는 aria 역할을 쓴다', async () => {
  const ok = await render({ mode: 'ready', isMember: false, profile: profile(), message: { kind: 'success', text: '변경 요청을 접수했습니다' } });
  assert.match(ok, /role="status"[^>]*>[\s\S]*?변경 요청을 접수했습니다/);
  const bad = await render({ mode: 'ready', isMember: false, profile: profile(), message: { kind: 'error', text: '이미 검토 중인 변경 요청이 있습니다' } });
  assert.match(bad, /role="alert"[^>]*>[\s\S]*?이미 검토 중인 변경 요청이 있습니다/);
});
