// 굿즈 정산. 정산서는 한 주를 통째로 만들어 이 흐름의 것만 따로 만들 수 없다. 그래서 정산이 읽는 원천(core-svc)에서 우리 주문만 골라 payment-svc의 계산 함수로 셈하고,
// 정산서를 진짜로 만드는 일은 고른 때만 한다: 만들면 같은 파트너의 다른 굿즈 주문도 함께 들고 지울 수 없다.
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { calculate, freeWeekFor, localPaymentTarget } from '../../settle-now.mjs';
import { lit } from './stage.mjs';

const DAY_MS = 86_400_000;
const listOf = (ids) => ids.map(lit).join(', ');
const dateKey = (ms) => new Date(ms).toISOString().slice(0, 10);

/**
 * 흉내로 낸 굿즈 결제를 토스 결제로 바꿔 적는다(정산이 흉내 결제를 읽지 않는다). 결제사에 물어야 하는 일을 모두 마친 뒤에 부른다
 * @returns 원래대로 돌리는 함수
 */
export function relabelMerchOrders(stage, results, orderIds) {
  const change = (from, to) => stage.write('core', `update merch_order set pg = ${lit(to)} where id in (${listOf(orderIds)}) and pg = ${lit(from)};`);
  change('SIMULATOR', 'TOSS');
  results.adjusted(`core DB merch_order ${orderIds.length}행: 이 흐름의 굿즈 주문의 결제사 이름만 SIMULATOR에서 TOSS로(정산이 흉내 결제를 읽지 않음)`);
  return async () => {
    change('TOSS', 'SIMULATOR');
    console.log('  굿즈 주문의 결제사 이름을 SIMULATOR로 되돌렸다');
  };
}

/** 파트너 화면의 정산 대기 금액. 읽지 못했으면 null이다 */
export const awaitingAmount = async (partner) => (await partner.client.call('상품 정산', 'GET /v1/partner/product-settlements')).body.awaitingSettlementAmount;

/** 정산 원천에서 이 주문들의 줄과 이 환급들의 반품 배송비만 고른다. 정산 기준일이 앞으로의 날이라 넉넉히 뒤까지 묻는다 */
export async function settlementSource(stage, { orderIds, refundIds }) {
  const to = dateKey(Date.now() + 60 * DAY_MS);
  const read = async (path) => {
    const res = await fetch(`${stage.serviceUrl('core')}/internal/v1/shop/${path}?to=${to}`, { headers: { 'x-peaket-internal-token': stage.env('core').PEAKET_INTERNAL_TOKEN }, signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`굿즈 정산 원천 ${path} → ${res.status}`);
    return res.json();
  };
  const [{ items }, { fees }] = await Promise.all([read('product-settlement-items'), read('product-settlement-return-fees')]);
  return { lines: items.filter((i) => orderIds.includes(i.orderId)), returnFees: fees.filter((f) => refundIds.includes(f.refundId)) };
}

/** 결제 상점마다 정산서 하나로 셈한 값. payment-svc의 계산 함수를 그대로 부른다. 저장하지 않는다 */
export async function previewStatements(stage, { lines, returnFees }) {
  const settlement = await import(pathToFileURL(join(stage.serverRoot, 'services', 'payment-svc', 'dist', 'modules', 'settlement', 'domain', 'settlement.js')).href);
  const stores = [...new Set([...lines, ...returnFees].map((x) => x.pgStore))].sort();
  return stores.map((pgStore) => {
    const own = (rows) => rows.filter((x) => x.pgStore === pgStore);
    const items = settlement.productLinesToSettle(own(lines), settlement.settledProductsOf([]));
    const week = freeWeekFor(dateKey(Date.now()), new Set());
    return settlement.calculateProductStatement({ ...week, items, returnFees: own(returnFees), kyc: undefined, account: undefined, holidays: new Set(), now: new Date(), statementId: 'preview' }).record;
  });
}

/**
 * 정산서와 따로 센 지급액: 남은 상품 값과 배송비에서 수수료와 부가세를 빼고, 구매자에게서 뺀 반품 배송비를 더한다. 끝수는 줄마다 버린다
 * @param {{ sales: readonly { amount: number, commissionRateBp: number }[], returnFee: number }} o
 */
export function expectedPayout({ sales, returnFee }) {
  const gross = sales.reduce((sum, s) => sum + s.amount, 0);
  const commission = sales.reduce((sum, s) => sum + Math.floor((s.amount * s.commissionRateBp) / 10_000), 0);
  return gross - commission - Math.floor(commission / 10) + returnFee;
}

/** 우리 줄이 모두 드는 주의 상품 정산서를 진짜로 만들고, 정산서에 실린 우리 몫을 돌려준다 */
export async function createGoodsStatements(stage, { lines, returnFees }) {
  const taken = new Set(stage.rows('payment', `select distinct period_end from settlement_statement where kind = 'PRODUCT' and status <> 'SUPERSEDED'`).map((r) => r.period_end));
  const latest = lines.map((l) => l.basisDate).sort().at(-1);
  const status = await calculate(localPaymentTarget(stage.env('payment')), 'product-calculations', freeWeekFor(latest, taken));
  const sources = stage.rows(
    'payment',
    `select kind, sum(amount)::int as amount from statement_source
      where is_product and source_id in (${listOf([...lines.flatMap((l) => [l.itemId, l.orderId]), ...returnFees.map((f) => f.refundId)])}) group by kind`,
  );
  return { status, amounts: Object.fromEntries(sources.map((s) => [s.kind, s.amount])) };
}
