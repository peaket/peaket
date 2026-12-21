// 수동 테스트 fixture·empty open 도우미의 계약 시험.
// 정본: docs/review/plans/BAT-086.md, tools/local/README.md. 실제 클러스터 없이 계획과 인자 해석만 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, accountOriginOf } from './demo.mjs';
import {
  MANUAL_PICKUP_SLOTS,
  MANUAL_SHOWCASE_PRODUCTS,
  MANUAL_SHOWCASE_PRODUCTIONS,
  manualNotificationRows,
  manualReviewRow,
  manualInquiryRequest,
  manualSaleReviewEventWindow,
  showcaseEventWindow,
  showcaseProductBody,
} from './demo-manual-fixtures.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DEMO_MJS = join(REPO, 'tools', 'local', 'demo.mjs');

test('수동 fixture 계획: 후기는 고정 ID·내용 지문으로 멱등하고 공개 상태다', () => {
  const now = new Date('2026-12-17T03:00:00.000Z');
  const args = {
    eventId: '11111111-1111-4111-8111-111111111111',
    accountId: '22222222-2222-4222-8222-222222222222',
    now,
  };
  const first = manualReviewRow(args);
  const second = manualReviewRow(args);
  assert.deepEqual(first, second, '같은 입력이면 같은 행이어야 한다');
  assert.match(first.id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(first.eventId, args.eventId);
  assert.equal(first.accountId, args.accountId);
  assert.equal(first.status, 'VISIBLE');
  assert.equal(first.rating, 5);
  assert.ok(first.body.length >= 10);
  assert.match(first.contentFingerprint, /^[0-9a-f]{64}$/);
  assert.equal(first.createdAt.toISOString(), now.toISOString());
});

test('수동 fixture 계획: 문의는 계약이 받는 범주·글자 수 안이다', () => {
  const req = manualInquiryRequest();
  assert.equal(req.category, 'CANCEL_REFUND');
  const titleLen = Array.from(req.title).length;
  const bodyLen = Array.from(req.body).length;
  assert.ok(titleLen >= 5 && titleLen <= 50, `제목 글자 수 ${titleLen}`);
  assert.ok(bodyLen >= 10 && bodyLen <= 2000, `본문 글자 수 ${bodyLen}`);
});

test('수동 fixture 계획: 판매 검토 대기 공연은 지금보다 미래의 유효한 일정 창을 쓴다', () => {
  const now = new Date('2026-12-17T03:00:00.000Z');
  const w = manualSaleReviewEventWindow(now);
  const open = Date.parse(w.openAt);
  const entry = Date.parse(w.entryOpensAt);
  const start = Date.parse(w.startsAt);
  const end = Date.parse(w.endsAt);
  assert.ok(now.getTime() < open, '오픈은 지금보다 미래여야 한다');
  assert.ok(open < start, '오픈은 시작보다 먼저여야 한다');
  assert.ok(entry <= start, '입장 시작은 시작 이하여야 한다');
  assert.ok(start < end, '시작은 종료보다 먼저여야 한다');
  assert.ok(start - open > 24 * 60 * 60_000, '판매 시작 24시간 전에 오픈한다');
});

test('수동 fixture 계획: 오픈 예정 공연 셋은 빠진 장르와 공연장·일정을 채우고 모두 미래 오픈이다', () => {
  const now = new Date('2026-12-17T03:00:00.000Z');
  assert.deepEqual(MANUAL_SHOWCASE_PRODUCTIONS.map((p) => p.genre), ['연극', '클래식', '기타']);
  assert.ok(new Set(MANUAL_SHOWCASE_PRODUCTIONS.map((p) => p.placeName)).size >= 2, '공연장 필터에 고를 곳이 둘 이상이어야 한다');
  assert.ok(new Set(MANUAL_SHOWCASE_PRODUCTIONS.map((p) => p.title)).size === 3);
  for (const p of MANUAL_SHOWCASE_PRODUCTIONS) {
    const w = showcaseEventWindow(now, p);
    const open = Date.parse(w.openAt);
    const entry = Date.parse(w.entryOpensAt);
    const start = Date.parse(w.startsAt);
    const end = Date.parse(w.endsAt);
    assert.ok(now.getTime() < open, `${p.title}: 오픈은 미래`);
    assert.ok(open < start - 24 * 60 * 60_000, `${p.title}: 판매 종료는 시작 24시간 전`);
    assert.ok(entry <= start, `${p.title}: 입장 시작은 시작 이하`);
    assert.ok(start < end, `${p.title}: 시작은 종료보다 먼저`);
  }
});

test('수동 fixture 계획: 오픈 예정 공연 셋은 각자 고정 포스터와 파생본 파일을 가진다', () => {
  const posterIds = MANUAL_SHOWCASE_PRODUCTIONS.map((p) => p.posterId);
  assert.equal(new Set(posterIds).size, MANUAL_SHOWCASE_PRODUCTIONS.length, '포스터 ID가 겹치면 안 된다');
  for (const p of MANUAL_SHOWCASE_PRODUCTIONS) {
    assert.match(p.posterId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i, `${p.title}: 고정 포스터 UUID`);
    for (const width of [320, 640, 960, 1280]) {
      for (const ext of ['avif', 'webp']) {
        const file = join(REPO, 'apps', 'web', 'public', 'production', p.posterId, `${width}.${ext}`);
        assert.ok(existsSync(file), `${p.title}: 파생본 없음 ${width}.${ext}`);
      }
    }
  }
});

test('수동 fixture 계획: 굿즈 상품은 판매 중·품절·판매 예정·판매 종료와 배송·현장 수령을 고루 갖춘다', () => {
  assert.ok(MANUAL_SHOWCASE_PRODUCTS.length >= 7, `상품 종류가 ${MANUAL_SHOWCASE_PRODUCTS.length}개뿐이다`);
  const now = new Date('2026-12-17T03:00:00.000Z');
  const states = { ON_SALE: 0, SOLD_OUT: 0, UPCOMING: 0, ENDED: 0 };
  let pickup = 0;
  for (const spec of MANUAL_SHOWCASE_PRODUCTS) {
    const body = showcaseProductBody(spec, now);
    assert.equal(body.type, 'MERCH');
    assert.equal(body.status, 'PUBLISHED');
    assert.equal(body.ticketLinked, false);
    assert.ok(body.price >= 0 && body.name.length > 0);
    assert.ok(body.fulfillments.length >= 1);
    if (body.fulfillments.includes('DELIVERY')) {
      assert.ok(body.shippingFee > 0 && body.returnShippingFee > 0 && body.returnAddress, `${spec.name}: 배송 상품 정보`);
    } else {
      assert.deepEqual([body.shippingFee, body.returnShippingFee, body.returnAddress], [null, null, null], `${spec.name}: 픽업 전용`);
    }
    assert.ok(body.attributes.perAccountLimit >= 1 && body.attributes.perAccountLimit <= 99);
    if (body.fulfillments.includes('PICKUP')) pickup += 1;
    if (body.limitedQty === 0) states.SOLD_OUT += 1;
    else if (body.saleEndsAt && Date.parse(body.saleEndsAt) < now.getTime()) states.ENDED += 1;
    else if (body.saleStartsAt && Date.parse(body.saleStartsAt) > now.getTime()) states.UPCOMING += 1;
    else states.ON_SALE += 1;
  }
  assert.ok(pickup >= 3, '현장 수령 상품이 셋 이상이어야 한다');
  for (const [state, count] of Object.entries(states)) assert.ok(count >= 1, `${state} 상태 상품이 없다`);
});

test('수동 fixture 계획: 현장 수령 시간대는 상품·공연·회차 순서·수령 창을 정한다', () => {
  assert.ok(MANUAL_PICKUP_SLOTS.length >= 3);
  const productKeys = new Set(MANUAL_SHOWCASE_PRODUCTS.map((p) => p.key));
  const pickupKeys = new Set(MANUAL_SHOWCASE_PRODUCTS.filter((p) => p.fulfillments.includes('PICKUP')).map((p) => p.key));
  for (const slot of MANUAL_PICKUP_SLOTS) {
    assert.ok(productKeys.has(slot.productKey), `${slot.productKey}: 상품이 없다`);
    assert.ok(pickupKeys.has(slot.productKey), `${slot.productKey}: 현장 수령 상품이 아니다`);
    assert.ok(slot.productionTitle.length > 0);
    assert.ok(Array.isArray(slot.eventIndexes) && slot.eventIndexes.length >= 1);
    assert.ok(slot.beforeMinutes > 0 && slot.afterMinutes > 0);
  }
  assert.ok(MANUAL_PICKUP_SLOTS.some((s) => s.eventIndexes.length >= 2), '여러 회차 수령 창을 가진 상품이 있어야 한다');
});

test('수동 fixture 계획: 알림함 더미는 여러 분류·읽음/안 읽음·고정 ID로 멱등하다', () => {
  const now = new Date('2026-12-17T03:00:00.000Z');
  const eventId = '11111111-1111-4111-8111-111111111111';
  const accountId = '22222222-2222-4222-8222-222222222222';
  const rows = manualNotificationRows({ accountId, now, eventId });
  assert.deepEqual(
    rows.map((r) => r.category).sort(),
    ['AD', 'CANCEL_REFUND', 'EVENT_ALERT', 'PAYMENT', 'SECURITY', 'SUPPORT', 'TRANSFER'],
  );
  assert.ok(rows.some((r) => r.readAt === null) && rows.some((r) => r.readAt !== null), '안 읽음·읽음이 섞여야 한다');
  assert.equal(new Set(rows.map((r) => r.id)).size, rows.length);
  assert.equal(new Set(rows.map((r) => r.logicalKey)).size, rows.length);
  const again = manualNotificationRows({ accountId, now, eventId });
  assert.deepEqual(rows, again, '같은 입력이면 같은 행이어야 한다');
  assert.ok(rows.every((r) => r.accountId === accountId));
  assert.ok(rows.every((r) => /^\d{4}-\d{2}-\d{2}T/.test(r.createdAt)));
  const haneul = manualNotificationRows({ accountId, now, eventId, idPrefix: 'haneul' });
  assert.ok(haneul.every((r) => !rows.some((x) => x.id === r.id)), '계정이 다르면 알림 ID가 겹치지 않는다');
});

test('수동 fixture 명령: fixtures와 open 인자를 해석한다', () => {
  const fixtures = parseArgs(['fixtures', '--json']);
  assert.equal(fixtures.cmd, 'fixtures');
  assert.equal(fixtures.json, true);

  const open = parseArgs(['open', 'jimin', '--path', '/my/tickets']);
  assert.equal(open.cmd, 'open');
  assert.equal(open.openAccount, 'jimin');
  assert.equal(open.openPath, '/my/tickets');
  assert.equal(open.openOrigin, undefined);

  const partner = parseArgs(['open', 'stella-admin', '--origin', 'partner']);
  assert.equal(partner.openAccount, 'stella-admin');
  assert.equal(partner.openOrigin, 'partner');

  assert.throws(() => parseArgs(['open']), /open.*계정/);
  assert.throws(() => parseArgs(['open', 'jimin', '--origin', 'nope']), /모르는 출처|출처/);
  const openHelp = parseArgs(['open', '--help']);
  assert.equal(openHelp.help, true);
});

test('수동 fixture 열기: 계정 종류·역할로 기본 출처를 고른다', () => {
  assert.equal(accountOriginOf({ kind: 'fan' }), 'www');
  assert.equal(accountOriginOf({ kind: 'admin', role: 'partner_admin' }), 'partner');
  assert.equal(accountOriginOf({ kind: 'admin', role: 'partner_member' }), 'partner');
  assert.equal(accountOriginOf({ kind: 'admin', role: 'commander' }), 'console');
  assert.equal(accountOriginOf({ kind: 'admin', role: 'cs_agent' }), 'console');
  assert.equal(accountOriginOf({ kind: 'fan' }, 'scanner'), 'scanner');
});

test('up 명령은 클러스터가 준비되면 기본 시드와 수동 시드를 자동으로 적용한다', () => {
  const source = readFileSync(DEMO_MJS, 'utf8');
  const up = source.slice(source.indexOf("if (o.cmd === 'up')"), source.indexOf("if (o.cmd === 'fixtures')"));
  assert.match(up, /runNodeJson\('cluster\.mjs', \['demo-seed', '--apply', '--json'\]/, 'up이 demo-seed --apply를 불러야 한다');
  assert.match(up, /applyManualFixtures\(/, 'up이 오픈 예정·굿즈·검색용 수동 시드를 자동 적용해야 한다');
});
