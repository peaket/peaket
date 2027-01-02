// 로컬 정산 앞당기기 명령(settle-now.mjs). 금액 기대값은 docs/features/settlement.md §4.1·§4.5의 식을 손으로 셈한 값이고,
// 계산은 두 서비스의 진짜 도메인 코드(src의 TypeScript)를 부른다. DB와 서버에는 닿지 않는다.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { stripTypeScriptTypes } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { bindSql, calculate, eventPreview, freeWeekFor, goodsPreview, isLocalDocker, localPaymentTarget, parseArgs } from './settle-now.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TMP = mkdtempSync(join(tmpdir(), 'peaket-settle-now-'));
after(() => rmSync(TMP, { recursive: true, force: true }));

/** 도메인 층이 쓰는 공용 오류 이름표(ADR-0723). 임시 폴더에서는 패키지 이름으로 찾지 못해 원본을 함께 옮긴다 */
const NAMED_PROBLEM = '@peaket/platform/named-problem';
const PLATFORM_SRC = join(ROOT, 'packages/platform/src');

function writeAsJavaScript(from, to) {
  const source = readFileSync(from, 'utf8').replaceAll(`'${NAMED_PROBLEM}'`, "'./named-problem.js'");
  writeFileSync(to, stripTypeScriptTypes(source, { mode: 'transform' }));
}

/** 서비스 도메인 파일과 그 파일이 부르는 옆 파일을 자바스크립트로 바꿔 불러온다(지은 dist가 없어도 돈다) */
async function domain(dir, main, ...siblings) {
  const out = mkdtempSync(join(TMP, 'd-'));
  writeFileSync(join(out, 'package.json'), '{"type":"module"}');
  mkdirSync(join(out, 'gen'));
  writeAsJavaScript(join(PLATFORM_SRC, 'named-problem.ts'), join(out, 'named-problem.js'));
  writeAsJavaScript(join(PLATFORM_SRC, 'gen/problem-types.ts'), join(out, 'gen/problem-types.js'));
  for (const file of [main, ...siblings]) writeAsJavaScript(join(ROOT, dir, file), join(out, basename(file, '.ts') + '.js'));
  return import(pathToFileURL(join(out, basename(main, '.ts') + '.js')).href);
}
const shop = await domain('services/core-svc/src/modules/shop/domain', 'merch.ts', 'merch-escrow.ts');
const settlement = await domain('services/payment-svc/src/modules/settlement/domain', 'settlement.ts', 'payee-digest.ts', 'bank-calendar.ts', 'business-calendar.ts');
const DOMAINS = { shop, settlement };

const NOW = new Date('2026-12-28T13:00:00Z');
const PROMOTER = '167b8579-ea5c-4451-a5b9-5f13b1f41cd0';
const NO_SOURCES = { returnFees: [], carried: [], takenWeekEnds: new Set() };

const orderOf = (over = {}) => ({
  orderId: 'o1', promoterId: PROMOTER, eventId: null, status: 'PAID', pg: 'TOSS', pgStore: 'STANDARD', shippingFee: 0,
  purchaseConfirmedAt: null, escrow: false, escrowCheckedAt: null, orderedAt: NOW, ...over,
});
const itemOf = (over = {}) => ({
  itemId: 'i1', orderId: 'o1', promoterId: PROMOTER, eventId: null, productId: 'p1', productName: '응원봉', quantity: 1, unitAmount: 35_000, commissionRateBp: 1000,
  status: 'PICKED_UP', fulfillment: 'PICKUP', refundedAmount: 0, ticketLinked: false, statementId: null,
  shippedAt: null, deliveredAt: null, pickedUpAt: new Date('2026-12-28T03:00:00Z'), returnResolvedAt: null, eventEndsAt: null, ...over,
});

test('LCH-150 정산 앞당기기 ① 오늘 받은 굿즈는 정산 기준일(받은 날 + 8일)이 든 주로 앞당겨 계산한다', () => {
  const plan = goodsPreview(DOMAINS, { ...NO_SOURCES, orders: [{ order: orderOf(), items: [itemOf()], refunds: [] }] }, NOW);
  assert.deepEqual(plan.period, { periodStart: '2027-01-04', periodEnd: '2027-01-10' });
  assert.equal(plan.statements.length, 1);
  const [s] = plan.statements;
  assert.deepEqual([s.grossAmount, s.refundAmount, s.commissionAmount, s.commissionVat, s.payoutAmount], [35_000, 0, 3_500, 350, 31_150]);
  assert.equal(plan.blocked.size, 0);
});

test('LCH-150 정산 앞당기기 ② 택배 주문은 남은 상품과 처음 배송비만 싣고, 환급된 상품은 뺀다', () => {
  const order = orderOf({ pgStore: 'ESCROW', shippingFee: 3_000, escrowCheckedAt: NOW });
  const sent = { fulfillment: 'DELIVERY', pickedUpAt: null, shippedAt: NOW };
  const items = [itemOf({ ...sent, status: 'SHIPPED' }), itemOf({ ...sent, itemId: 'i2', unitAmount: 12_000, status: 'REFUNDED', refundedAmount: 12_000 })];
  const refunds = [{ refundId: 'r1', orderId: 'o1', itemIds: ['i2'], amount: 12_000, refundedAt: NOW }];
  const plan = goodsPreview(DOMAINS, { ...NO_SOURCES, orders: [{ order, items, refunds }] }, NOW);
  // 보낸 날 12-28 + 15일 = 2027-01-12(화)
  assert.deepEqual(plan.period, { periodStart: '2027-01-11', periodEnd: '2027-01-17' });
  const [s] = plan.statements;
  assert.deepEqual([s.pgStore, s.grossAmount, s.refundAmount, s.commissionAmount, s.commissionVat, s.payoutAmount], ['ESCROW', 38_000, 0, 3_800, 380, 33_820]);
  assert.deepEqual([...plan.blocked], [['취소·환급됐거나 반품 처리 중', 1]]);
});

test('LCH-150 정산 앞당기기 ③ 결제사 흉내로 낸 주문과 아직 보내지 않은 주문은 까닭과 함께 빠지고 정산서가 생기지 않는다', () => {
  const orders = [
    { order: orderOf({ pg: 'SIMULATOR' }), items: [itemOf()], refunds: [] },
    { order: orderOf({ orderId: 'o2' }), items: [itemOf({ itemId: 'i2', orderId: 'o2', status: 'READY', pickedUpAt: null })], refunds: [] },
  ];
  const plan = goodsPreview(DOMAINS, { ...NO_SOURCES, orders }, NOW);
  assert.equal(plan.period, null);
  assert.deepEqual(plan.statements, []);
  assert.deepEqual([...plan.blocked], [['결제사 흉내(SIMULATOR)로 낸 결제라 정산서에 들 수 없음', 1], ['아직 발송·수령·구매 확정 전', 1]]);
});

test('LCH-150 정산 앞당기기 ④ 반품 배송비는 수수료 없이 더하고, 이미 정산서에 든 항목과 배송비는 다시 싣지 않는다', () => {
  const fee = { refundId: 'r1', promoterId: PROMOTER, pg: 'TOSS', pgStore: 'STANDARD', amount: 5_000, refundedOn: '2026-12-28' };
  const source = { orders: [{ order: orderOf(), items: [itemOf()], refunds: [] }], returnFees: [fee], takenWeekEnds: new Set() };
  const fresh = goodsPreview(DOMAINS, { ...source, carried: [] }, NOW);
  assert.deepEqual([fresh.statements[0].returnFeeAmount, fresh.statements[0].payoutAmount], [5_000, 36_150]);
  const carried = [{ statementId: 's1', sourceId: 'i1', kind: 'GROSS' }, { statementId: 's1', sourceId: 'r1', kind: 'RETURN_FEE' }];
  assert.equal(goodsPreview(DOMAINS, { ...source, carried }, NOW).period, null);
});

test('LCH-150 정산 앞당기기 ⑤ 기간은 월~일이고, 그 주의 정산서가 이미 있으면 비어 있는 다음 주를 쓴다', () => {
  assert.deepEqual(freeWeekFor('2027-01-04', new Set()), { periodStart: '2027-01-04', periodEnd: '2027-01-10' });
  assert.deepEqual(freeWeekFor('2027-01-10', new Set()), { periodStart: '2027-01-04', periodEnd: '2027-01-10' });
  assert.deepEqual(freeWeekFor('2027-01-05', new Set(['2027-01-10', '2027-01-17'])), { periodStart: '2027-01-18', periodEnd: '2027-01-24' });
});

test('LCH-150 정산 앞당기기 ⑥ 회차 정산서는 회차의 진짜 끝나는 시각으로 지급일을 세고, 수수료율이 없거나 흉내 결제면 만들지 않는다', () => {
  const event = { eventId: 'e1', promoterId: PROMOTER, commissionRateBp: 1000, endsAt: '2027-01-02T15:11:28.310Z' };
  const paid = { amount: 60_000, status: 'APPROVED', failureCategory: null, excludedReason: null, approvedAt: NOW, peaketBorneRefund: 0, refundedAt: null, cancelledAmount: 0 };
  const payments = [{ ...paid, paymentId: 'a' }, { ...paid, paymentId: 'b', status: 'CANCELED', cancelledAmount: 60_000, refundedAt: NOW }];
  const group = { pg: 'PORTONE', pgStore: 'STANDARD', payments };
  const plan = eventPreview(settlement, event, [group, { ...group, pg: 'SIMULATOR' }], NOW);
  const [s] = plan.statements;
  assert.equal(plan.statements.length, 1);
  assert.deepEqual([s.grossAmount, s.refundAmount, s.commissionAmount, s.commissionVat, s.payoutAmount], [120_000, 60_000, 6_000, 600, 53_400]);
  assert.equal(plan.blocked.length, 1);
  const unapproved = eventPreview(settlement, { ...event, commissionRateBp: null }, [group], NOW);
  assert.deepEqual([unapproved.statements.length, unapproved.blocked], [0, ['회차 수수료율이 정해지지 않음(판매 승인 전)']]);
});

test('LCH-150 정산 앞당기기 ⑦ 붙이는 것이 없으면 미리 보기이고, 만들 때는 대상을 하나 골라야 한다', () => {
  assert.deepEqual(parseArgs([]), { ok: true, apply: false, goods: false, eventId: undefined, serverRoot: undefined });
  for (const bad of [['--apply'], ['--goods', '--event', PROMOTER], ['--event', 'x'], ['--event'], ['--server-root', '--apply'], ['--url', 'http://example.com']]) assert.equal(parseArgs(bad).ok, false, bad.join(' '));
  assert.equal(parseArgs(['--event', PROMOTER, '--apply']).ok, true);
});

test('LCH-150 정산 앞당기기 ⑧ 이 PC의 Docker와 로컬 설정이 아니면 거절하고, 주소는 늘 루프백이다', () => {
  assert.equal(isLocalDocker('npipe:////./pipe/dockerDesktopLinuxEngine'), true);
  assert.equal(isLocalDocker('unix:///var/run/docker.sock'), true);
  for (const remote of ['tcp://10.0.0.1:2375', 'ssh://ops@example.com', '']) assert.equal(isLocalDocker(remote), false, remote);
  const env = { PEAKET_ENV: 'local', PORT: '28084', PEAKET_INTERNAL_TOKEN: 'test-token' };
  assert.equal(localPaymentTarget(env).baseUrl, 'http://127.0.0.1:28084');
  for (const over of [{ PEAKET_ENV: 'demo' }, { PEAKET_ENV: undefined }, { PORT: '1@example.com' }, { PEAKET_INTERNAL_TOKEN: '' }]) assert.throws(() => localPaymentTarget({ ...env, ...over }));
});

test('LCH-150 정산 앞당기기 ⑨ SQL에는 ID와 정해진 이름만 끼운다', () => {
  assert.equal(bindSql('a = $1 and b = $2 and c = $1', [PROMOTER, 'TOSS']), `a = '${PROMOTER}' and b = 'TOSS' and c = '${PROMOTER}'`);
  assert.throws(() => bindSql('a = $1', ["x' or '1'='1"]));
  assert.throws(() => bindSql('a = $2', ['x']));
});

test('LCH-150 정산 앞당기기 ⑩ 정산서는 payment-svc의 내부 계산 경로가 만든다(기간만 넘기고 금액은 넘기지 않는다)', async () => {
  const seen = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c)).on('end', () => {
      seen.push({ method: req.method, url: req.url, token: req.headers['x-peaket-internal-token'], body: JSON.parse(body) });
      res.writeHead(500).end('{}');
    });
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  try {
    const period = { periodStart: '2027-01-04', periodEnd: '2027-01-10' };
    const status = await calculate({ baseUrl: `http://127.0.0.1:${server.address().port}`, token: 'test-token' }, 'product-calculations', period);
    assert.equal(status, 500);
    assert.deepEqual(seen, [{ method: 'POST', url: '/internal/v1/settlements/product-calculations', token: 'test-token', body: period }]);
  } finally {
    await new Promise((done) => server.close(done));
  }
});
