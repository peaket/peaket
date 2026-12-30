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
  assert.match(html, /판매자 정보를 다시 확인합니다/);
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
  for (const rel of ['./seller-live-view.ts', './live/SellerLive.tsx', './live/SellerChangeDialog.tsx', './SellerPage.tsx']) {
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

// ---- 변경 요청의 결과(F-07-9-partner-result, d5 §6.1 '변경 요청 반려'·'변경 반영됨', settlement §13 J-T45 ⑦) ----

const rejected = (over = {}) => ({
  requestId: 'req-1',
  status: 'REJECTED',
  fields: ['legalName', 'representative'],
  requestedAt: '2026-10-15T01:00:00.000Z',
  decidedAt: '2026-10-16T05:20:00.000Z',
  reasonCategory: 'EVIDENCE_MISMATCH',
  ...over,
});
const inReview = { requestId: 'req-2', status: 'IN_REVIEW', fields: ['phone'], requestedAt: '2026-10-17T01:00:00.000Z', identityReviewRequired: false };
/** 그 클래스를 모두 가진 여는 태그들 */
const tagsWith = (html, ...classes) => (html.match(/<[a-z]+[^>]*>/g) ?? []).filter((tag) => {
  const names = (/class="([^"]*)"/.exec(tag)?.[1] ?? '').split(/\s+/);
  return classes.every((c) => names.includes(c));
});

/** 여는 태그가 조건에 맞는 첫 요소의 안쪽 HTML(같은 이름의 태그가 겹쳐도 짝을 맞춘다) */
const innerOf = (html, tag) => {
  const start = html.indexOf(tag);
  assert.ok(start >= 0, `${tag}가 없다`);
  const name = /^<([a-z]+)/.exec(tag)[1];
  let depth = 0;
  for (const m of html.slice(start).matchAll(new RegExp(`</?${name}\\b[^>]*>`, 'g'))) {
    depth += m[0].startsWith('</') ? -1 : 1;
    if (depth === 0) return html.slice(start + tag.length, start + m.index);
  }
  throw new Error(`${tag}가 닫히지 않았다`);
};
const WIDE_GUIDE = '내용을 고쳐 다시 요청할 수 있습니다.';
const NARROW_GUIDE = '내용을 고쳐 태블릿이나 데스크톱에서 다시 요청할 수 있습니다.';
const MEMBER_GUIDE = '다시 요청은 파트너 관리자가 할 수 있습니다.';
/** 화면에 하나뿐인 반려 배너의 안쪽 HTML */
const bannerOf = (html) => {
  const tags = tagsWith(html, 'banner', 'banner-danger');
  assert.equal(tags.length, 1, '반려 배너');
  return innerOf(html, tags[0]);
};

test('J-T45 ⑦ LCH-170 반려는 배지와 danger 배너로 결정 시각·항목·범주의 글을 보이고, 관리자에게만 다시 요청을 안내한다', async () => {
  const html = await render({ mode: 'ready', isMember: false, profile: profile({ lastDecision: rejected() }) });
  assert.equal(tagsWith(html, 'badge', 'badge-danger', 'badge-lg').length, 1, '반려 배지');
  assert.match(html, /반려 · 10\/16 결정/);
  const banner = tagsWith(html, 'banner', 'banner-danger');
  assert.equal(banner.length, 1, '반려 배너');
  assert.match(banner[0], /role="status"/);
  for (const text of [
    '변경 요청이 반려되었습니다 · 10/16(금) 14:20 KST',
    '바꾸려던 항목: 상호 · 대표자',
    '바꿀 값이 근거 서류와 다릅니다. 값을 확인해 다시 요청해 주세요',
    '지금 정보는 바뀌지 않았습니다.',
    WIDE_GUIDE,
    NARROW_GUIDE,
  ]) assert.ok(html.includes(text), text);
  // 안내 글 둘은 [변경 요청] 버튼을 숨기는 것과 같은 경계에서 하나씩만 보인다(d5 §6.1, 감독 결정 2026-12-14)
  const inner = innerOf(html, banner[0]);
  const guides = (hidden) => tagsWith(inner, hidden).map((tag) => innerOf(inner, tag).replace(/<[^>]*>/g, '').trim());
  assert.deepEqual(guides('max-md:hidden'), [WIDE_GUIDE]);
  assert.deepEqual(guides('md:hidden'), [NARROW_GUIDE]);
  // 배너 안에는 버튼이 없고 화면 머리의 [변경 요청] 하나를 쓴다
  assert.doesNotMatch(inner, /<button/);
  assert.equal((html.match(/<button[^>]*>변경 요청<\/button>/g) ?? []).length, 1, '[변경 요청] 버튼은 하나다');
  assert.ok(!html.includes(MEMBER_GUIDE));
  assert.match(html, /<button(?![^>]*aria-disabled)[^>]*>변경 요청<\/button>/);
  // 검토 중 표시와 코드 이름은 없다
  assert.doesNotMatch(html, /검토 중|EVIDENCE_|REJECTED/);

  const member = await render({ mode: 'ready', isMember: true, profile: profile({ lastDecision: rejected() }) });
  for (const text of ['변경 요청이 반려되었습니다 · 10/16(금) 14:20 KST', '바꿀 값이 근거 서류와 다릅니다. 값을 확인해 다시 요청해 주세요']) assert.ok(member.includes(text), text);
  for (const text of [WIDE_GUIDE, NARROW_GUIDE]) assert.ok(!member.includes(text), text);
  // 실무자 안내는 폭과 상관없이 보인다(d5 §6.1). 배너 안에 폭에 따라 숨는 요소도 버튼도 없다
  const memberInner = bannerOf(member);
  assert.equal(memberInner.split(MEMBER_GUIDE).length - 1, 1, '실무자 안내는 한 번이다');
  assert.doesNotMatch(memberInner, /class="[^"]*\bhidden\b/);
  assert.doesNotMatch(memberInner, /<button/);
});

test('J-T45 ⑦ LCH-170 범주가 없는 옛 반려와 모르는 범주도 글로 보이고 코드 이름은 보이지 않는다', async () => {
  const old = await render({ mode: 'ready', isMember: false, profile: profile({ lastDecision: rejected({ reasonCategory: null }) }) });
  assert.ok(old.includes('사유 범주가 남아 있지 않습니다. 파트너 지원에 문의해 주세요'));
  // 옛 반려는 풀 수 있는 까닭이었는지 모르므로 다시 요청 안내를 지금처럼 붙인다(settlement §6)
  for (const text of [WIDE_GUIDE, NARROW_GUIDE]) assert.ok(bannerOf(old).includes(text), text);
  const oldMember = await render({ mode: 'ready', isMember: true, profile: profile({ lastDecision: rejected({ reasonCategory: null }) }) });
  assert.ok(bannerOf(oldMember).includes(MEMBER_GUIDE));
  const unknown = await render({ mode: 'ready', isMember: false, profile: profile({ lastDecision: rejected({ reasonCategory: 'NEW_CATEGORY' }) }) });
  assert.ok(unknown.includes('요청한 내용으로 바꿀 수 없습니다. 파트너 지원에 문의해 주세요'));
  assert.doesNotMatch(unknown, /NEW_CATEGORY/);
});

test('J-T45 ⑦ LCH-170 고쳐도 풀리지 않는 반려는 파트너 지원 문의만 안내하고 [변경 요청]은 막지 않는다', async () => {
  const noRetry = {
    DIFFERENT_BUSINESS: '사업자가 바뀌는 변경은 이 요청으로 할 수 없습니다. 파트너 지원에 문의해 주세요',
    OTHER: '요청한 내용으로 바꿀 수 없습니다. 파트너 지원에 문의해 주세요',
    NEW_CATEGORY: '요청한 내용으로 바꿀 수 없습니다. 파트너 지원에 문의해 주세요',
  };
  for (const [reasonCategory, text] of Object.entries(noRetry)) {
    for (const isMember of [false, true]) {
      const who = `${reasonCategory} ${isMember ? '실무자' : '관리자'}`;
      const html = await render({ mode: 'ready', isMember, profile: profile({ lastDecision: rejected({ reasonCategory }) }) });
      const inner = bannerOf(html);
      assert.ok(inner.includes(text), who);
      assert.ok(inner.includes('지금 정보는 바뀌지 않았습니다.'), who);
      for (const guide of [WIDE_GUIDE, NARROW_GUIDE, MEMBER_GUIDE]) assert.ok(!html.includes(guide), `${who}: ${guide}`);
      if (isMember) continue;
      const buttons = html.match(/<button[^>]*>변경 요청<\/button>/g) ?? [];
      assert.equal(buttons.length, 1, who);
      assert.doesNotMatch(buttons[0], /aria-disabled|\sdisabled/, who);
    }
  }
});

test('J-T45 ⑦ LCH-170 승인은 배지 없이 마지막 확인 아래 반영 시각 한 줄이고 관리자와 실무자가 같다', async () => {
  const applied = rejected({ status: 'APPLIED', reasonCategory: null });
  const line = '최근 변경 요청 10/16(금) 14:20 KST 반영: 상호 · 대표자';
  for (const isMember of [false, true]) {
    const html = await render({ mode: 'ready', isMember, profile: profile({ lastDecision: applied }) });
    assert.ok(html.indexOf(line) > html.indexOf('마지막 확인 10/1'), '마지막 확인 아래에 있다');
    assert.ok(html.indexOf(line) < html.indexOf('aria-labelledby="h-disclosure"'), '판매자 정보 카드 안에 있다');
    assert.equal(tagsWith(html, 'badge', 'badge-lg').length, 0, '배지가 없다');
    assert.equal(tagsWith(html, 'banner', 'banner-danger').length, 0, '반려 배너가 없다');
    assert.doesNotMatch(html, /반려|APPLIED/);
  }
});

test('J-T45 ⑦ LCH-170 검토 중이면 앞 결과가 함께 와도 검토 중만 보인다', async () => {
  for (const status of ['REJECTED', 'APPLIED']) {
    const html = await render({ mode: 'ready', isMember: false, profile: profile({ pendingChange: inReview, lastDecision: rejected({ status, reasonCategory: status === 'REJECTED' ? 'OTHER' : null }) }) });
    assert.match(html, /검토 중 · 10\/17 요청/);
    assert.doesNotMatch(html, /반려|최근 변경 요청/);
  }
});

test('J-T45 ⑦ LCH-170 lastDecision 칸이 없는 이전 판 응답에서도 화면이 깨지지 않고 결과를 보이지 않는다', async () => {
  for (const over of [{}, { lastDecision: null }]) {
    const html = await render({ mode: 'ready', isMember: false, profile: profile(over) });
    assert.match(html, /마지막 확인 10\/1/);
    assert.doesNotMatch(html, /반려|최근 변경 요청/);
  }
});
