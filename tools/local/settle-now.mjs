#!/usr/bin/env node
// 로컬 개발 서버(dev-stack)에서 정산일을 기다리지 않고 정산서를 만들어 본다(LCH-150). 로컬 전용이다.
// - 계산과 저장은 payment-svc가 한다. 이 명령은 정산 일꾼이 부르는 것과 같은 계산을 내부 경로로 부르고, '어느 날짜까지'만 앞당긴다.
//   주문·결제·회차의 날짜는 바꾸지 않고 금액도 정하지 않는다.
// - 붙이는 것이 없으면 미리 보기다. DB는 읽기 전용으로만 열고 비밀 값을 읽지 않는다. 미리 보기의 금액도 서비스의 계산 함수로 센다.
// 쓰는 법(로컬 서버 폴더에서): node tools/local/settle-now.mjs [--goods | --event <회차 ID>] [--apply] [--server-root <폴더>]
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const DB_CONTAINER = 'peaket-dev-postgres';
const DAY_MS = 86_400_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** 정산서 표가 받는 결제사(settlement_statement_pg_check). 결제사 흉내(SIMULATOR)로 낸 결제는 정산서에 들 수 없다 */
const SETTLED_PGS = new Set(['TOSS', 'PORTONE']);
const USAGE = '쓰는 법: node tools/local/settle-now.mjs [--goods | --event <회차 ID>] [--apply] [--server-root <폴더>]';

/** @returns {{ ok: true, apply: boolean, goods: boolean, eventId: string | undefined, serverRoot: string | undefined } | { ok: false, message: string }} */
export function parseArgs(argv) {
  const out = { ok: true, apply: false, goods: false, eventId: undefined, serverRoot: undefined };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--apply') out.apply = true;
    else if (arg === '--goods') out.goods = true;
    else if (arg === '--event' || arg === '--server-root') {
      const value = argv[(i += 1)];
      if (value === undefined || value.startsWith('--')) return { ok: false, message: `${arg} 값이 없습니다` };
      if (arg === '--event') out.eventId = value.toLowerCase();
      else out.serverRoot = value;
    } else return { ok: false, message: `모르는 인자입니다: ${arg}` };
  }
  if (out.eventId !== undefined && !UUID.test(out.eventId)) return { ok: false, message: '--event는 회차 ID(UUID)입니다' };
  if (out.goods && out.eventId !== undefined) return { ok: false, message: '--goods와 --event는 하나만 줍니다' };
  // 고르지 않으면 모든 회차를 한꺼번에 정산하게 된다. 정산서는 지울 수 없으니 하나씩 고르게 한다
  if (out.apply && !out.goods && out.eventId === undefined) return { ok: false, message: '--apply에는 --goods 또는 --event <회차 ID>가 필요합니다' };
  return out;
}

/** Docker가 이 PC의 엔진인가. 원격 엔진이면 같은 이름의 남의 컨테이너에 붙을 수 있다 */
export const isLocalDocker = (endpoint) => /^(?:npipe|unix):\/\//.test(endpoint);

/** 로컬 서버가 띄운 payment-svc의 주소와 내부 토큰. 로컬이 아니면 던진다 */
export function localPaymentTarget(env) {
  if (env.PEAKET_ENV !== 'local') throw new Error('로컬 서버의 payment-svc 설정이 아닙니다(PEAKET_ENV가 local이 아님)');
  const port = Number(env.PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error('payment-svc 포트를 알 수 없습니다');
  if (!env.PEAKET_INTERNAL_TOKEN) throw new Error('payment-svc 내부 토큰이 없습니다');
  return { baseUrl: `http://127.0.0.1:${port}`, token: env.PEAKET_INTERNAL_TOKEN };
}

const dateKey = (ms) => new Date(ms).toISOString().slice(0, 10);

/** 그 날짜가 든 주(월~일). 그 주의 상품 정산서가 이미 있으면 비어 있는 다음 주다: 같은 주는 서비스가 두 번 만들지 않는다 */
export function freeWeekFor(date, takenWeekEnds) {
  const at = Date.parse(`${date}T00:00:00Z`);
  let sunday = at + ((7 - new Date(at).getUTCDay()) % 7) * DAY_MS;
  while (takenWeekEnds.has(dateKey(sunday))) sunday += 7 * DAY_MS;
  return { periodStart: dateKey(sunday - 6 * DAY_MS), periodEnd: dateKey(sunday) };
}

/** 주문 항목이 정산서에 들지 못하는 까닭. 들 수 있으면 null */
function goodsBlocker(shop, item, order) {
  if (!SETTLED_PGS.has(order.pg)) return `결제사 흉내(${order.pg})로 낸 결제라 정산서에 들 수 없음`;
  if (shop.UNSETTLEABLE_ITEM_STATUSES.includes(item.status)) return '취소·환급됐거나 반품 처리 중';
  return shop.settlementBasisDate(item, order) === null ? '아직 발송·수령·구매 확정 전' : null;
}

/** 로컬 payment-svc에는 공휴일 파일(PEAKET_HOLIDAY_CALENDAR_FILE)이 없어 주말과 근로자의 날만 쉰다. 미리 보기도 같게 센다 */
const LOCAL_HOLIDAYS = new Set();

/**
 * 상품 정산서 미리 보기. shop은 core-svc의 merch 도메인, settlement는 payment-svc의 정산 도메인이다(지은 dist를 그대로 부른다).
 * 기간은 정산할 수 있는 항목의 가장 늦은 정산 기준일이 든 주다. 서비스는 그 주 끝까지의 항목을 모두 싣는다(ADR-0538).
 */
export function goodsPreview({ shop, settlement }, { orders, returnFees, carried, takenWeekEnds }, now) {
  const settled = settlement.settledProductsOf(carried);
  const paidFees = new Set(carried.filter((s) => s.kind === 'RETURN_FEE').map((s) => s.sourceId));
  const blocked = new Map();
  const rows = [];
  for (const { order, items, refunds } of orders) {
    const open = items.filter((i) => shop.isUnsettled(i) && !settled.itemIds.has(i.itemId));
    for (const item of open) {
      const why = goodsBlocker(shop, item, order);
      if (why !== null) blocked.set(why, (blocked.get(why) ?? 0) + 1);
    }
    if (SETTLED_PGS.has(order.pg)) rows.push(...shop.productSettlementItems(open, order, shop.allocateRefunds(order, items, refunds)));
  }
  const fees = returnFees.filter((f) => !paidFees.has(f.refundId));
  const latest = [...rows.map((r) => r.basisDate), ...fees.map((f) => f.refundedOn)].sort().at(-1);
  if (latest === undefined) return { period: null, statements: [], blocked };

  const period = freeWeekFor(latest, takenWeekEnds);
  const groups = new Map();
  const groupOf = (x) => {
    const key = `${x.promoterId}/${x.pg}/${x.pgStore}`;
    if (!groups.has(key)) groups.set(key, { items: [], returnFees: [] });
    return groups.get(key);
  };
  for (const row of rows) groupOf(row).items.push(row);
  for (const fee of fees) groupOf(fee).returnFees.push(fee);
  const statements = [...groups.values()].map((g) => {
    const items = settlement.productLinesToSettle(g.items, settled);
    return settlement.calculateProductStatement({ ...period, items, returnFees: g.returnFees, kyc: undefined, account: undefined, holidays: LOCAL_HOLIDAYS, now, statementId: 'preview' }).record;
  });
  return { period, statements, blocked };
}

/** 회차 정산서 미리 보기. groups는 정산서가 아직 없는 (회차, 결제사, 상점)과 그 결제다 */
export function eventPreview(settlement, event, groups, now) {
  const statements = [];
  const blocked = [];
  for (const { pg, pgStore, payments } of groups) {
    if (!SETTLED_PGS.has(pg)) blocked.push(`결제사 흉내(${pg})로 낸 결제라 정산서에 들 수 없음`);
    else if (typeof event.commissionRateBp !== 'number') blocked.push('회차 수수료율이 정해지지 않음(판매 승인 전)');
    else {
      const input = { promoterId: event.promoterId, eventId: event.eventId, pg, pgStore, commissionRateBp: event.commissionRateBp, payments, kyc: undefined, account: undefined, holidays: LOCAL_HOLIDAYS, now, eventEndsAt: event.endsAt, statementId: 'preview' };
      statements.push(settlement.calculateEventStatement(input).record);
    }
  }
  return { event, statements, blocked };
}

/** 서비스의 SQL에 값을 끼운다. psql은 $1을 모른다. ID와 정해진 이름만 받는다 */
export function bindSql(sql, params) {
  return sql.replace(/\$(\d+)/g, (_, n) => {
    const value = params[Number(n) - 1];
    if (typeof value !== 'string' || !/^[\w-]+$/.test(value)) throw new Error('SQL에 끼울 수 없는 값입니다');
    return `'${value}'`;
  });
}

// ---- 여기부터 이 PC의 Docker·파일·payment-svc에 닿는다 ----

const docker = (args, options = {}) => execFileSync('docker', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...options });

/** 읽기 전용 연결로 SELECT 하나를 돌려 JSON 배열로 받는다 */
function readRows(db, sql) {
  const args = ['exec', '-i', '-e', 'PGOPTIONS=-c default_transaction_read_only=on', DB_CONTAINER, 'psql', '-X', '-q', '-U', 'postgres', '-d', `peaket_demo_${db}`, '-At', '-v', 'ON_ERROR_STOP=1', '-f', '-'];
  return JSON.parse(docker(args, { input: `select coalesce(json_agg(t), '[]') from (${sql}) t;` }));
}

const toDate = (v) => (v === null ? null : new Date(v));

/** core-svc의 DrizzleMerchOrderStore가 읽는 것과 같은 주문(결제됐고 정산서에 들지 않은 항목이 있는 주문)과 항목·끝난 환급 */
function readGoods() {
  const open = `o.status = 'PAID' and exists (select 1 from merch_order_item u where u.order_id = o.id and u.statement_id is null)`;
  const orders = new Map(
    readRows('core', `select o.id as "orderId", o.promoter_id as "promoterId", o.event_id as "eventId", o.status, o.pg, o.pg_store as "pgStore", o.shipping_fee as "shippingFee",
      o.purchase_confirmed_at as "purchaseConfirmedAt", o.escrow, o.escrow_checked_at as "escrowCheckedAt", o.ordered_at as "orderedAt" from merch_order o where ${open}`).map((o) => [
      o.orderId,
      { order: { ...o, purchaseConfirmedAt: toDate(o.purchaseConfirmedAt), escrowCheckedAt: toDate(o.escrowCheckedAt), orderedAt: toDate(o.orderedAt) }, items: [], refunds: [] },
    ]),
  );
  const items = readRows('core', `select i.id as "itemId", i.order_id as "orderId", i.promoter_id as "promoterId", i.event_id as "eventId", i.product_id as "productId", i.product_name as "productName",
      i.quantity, i.unit_amount as "unitAmount", i.commission_rate_bp as "commissionRateBp", i.status, i.fulfillment, i.refunded_amount as "refundedAmount", i.ticket_linked as "ticketLinked", i.statement_id as "statementId",
      i.shipped_at as "shippedAt", i.delivered_at as "deliveredAt", i.picked_up_at as "pickedUpAt", i.return_resolved_at as "returnResolvedAt", i.event_ends_at as "eventEndsAt"
      from merch_order_item i join merch_order o on o.id = i.order_id where ${open}`);
  for (const i of items) {
    orders.get(i.orderId)?.items.push({ ...i, shippedAt: toDate(i.shippedAt), deliveredAt: toDate(i.deliveredAt), pickedUpAt: toDate(i.pickedUpAt), returnResolvedAt: toDate(i.returnResolvedAt), eventEndsAt: toDate(i.eventEndsAt) });
  }
  const refunds = readRows('core', `select r.id as "refundId", r.order_id as "orderId", r.item_ids as "itemIds", r.amount + r.return_fee as amount, r.updated_at as "refundedAt"
      from merch_refund r join merch_order o on o.id = r.order_id where r.status = 'CANCELLED' and ${open}`);
  for (const r of refunds) orders.get(r.orderId)?.refunds.push({ ...r, refundedAt: toDate(r.refundedAt) });
  return {
    orders: [...orders.values()],
    returnFees: readRows('core', `select r.id as "refundId", o.promoter_id as "promoterId", o.pg, o.pg_store as "pgStore", r.return_fee as amount, (r.updated_at at time zone 'Asia/Seoul')::date as "refundedOn"
      from merch_refund r join merch_order o on o.id = r.order_id where r.status = 'CANCELLED' and r.return_fee > 0 and r.return_fee_statement_id is null and o.pg in ('TOSS', 'PORTONE')`),
    carried: readRows('payment', `select statement_id as "statementId", source_id as "sourceId", kind from statement_source where is_product`),
    takenWeekEnds: new Set(readRows('payment', `select distinct period_end from settlement_statement where kind = 'PRODUCT' and status <> 'SUPERSEDED'`).map((r) => r.period_end)),
  };
}

/** 정산서가 아직 없는 결제가 있는 회차. 결제는 payment-svc의 원천 질의(DrizzleSettlementPaymentSource)를 그대로 돌려 읽는다 */
async function readEvents(PaymentSource, onlyEventId) {
  const source = new PaymentSource({ pool: { query: async (sql, params) => ({ rows: readRows('payment', bindSql(sql, params)) }) } });
  const groups = readRows('payment', `select distinct p.event_id, p.pg, p.pg_store from payment p
      where p.order_kind = 'TICKET' and p.status in ('APPROVED', 'PARTIAL_CANCELED', 'CANCELED') and p.approved_at is not null
        and not exists (select 1 from settlement_statement s where s.kind = 'EVENT' and s.status <> 'SUPERSEDED' and s.event_id = p.event_id and s.pg = p.pg and s.pg_store = p.pg_store)
      order by 1, 2, 3`).filter((g) => onlyEventId === undefined || g.event_id === onlyEventId);
  const events = readRows('core', `select c.event_id as "eventId", c.promoter_id as "promoterId", p.title, (c.payload->>'endsAtMs')::bigint as "endsAtMs", (c.payload->>'commissionRateBp')::int as "commissionRateBp"
      from event_sale_config c join production p on p.id = c.production_id`);
  const out = [];
  for (const event of events) {
    const own = [];
    for (const g of groups.filter((x) => x.event_id === event.eventId)) own.push({ pg: g.pg, pgStore: g.pg_store, payments: await source.listEventPayments(event.eventId, g.pg, g.pg_store) });
    if (own.length > 0 && event.endsAtMs !== null) out.push({ event: { ...event, endsAt: new Date(event.endsAtMs).toISOString() }, groups: own });
  }
  return out;
}

const readStatements = () =>
  readRows('payment', `select id as "statementId", kind, pg, pg_store as "pgStore", status, gross_amount as "grossAmount", refund_amount as "refundAmount", commission_amount as "commissionAmount", commission_vat as "commissionVat",
    return_fee_amount as "returnFeeAmount", payout_amount as "payoutAmount", payout_date as "payoutDate", dispute_due_at as "disputeDueAt" from settlement_statement order by created_at`);

/** 답의 상태만 돌려준다. 만들어진 정산서는 DB에서 다시 읽는다 */
export async function calculate(target, path, body) {
  const res = await fetch(`${target.baseUrl}/internal/v1/settlements/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-peaket-internal-token': target.token },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  await res.body?.cancel();
  return res.status;
}

const won = (n) => `${n.toLocaleString('ko-KR')}원`;
const kst = (iso) => new Date(Date.parse(iso) + 9 * 3_600_000).toISOString().slice(0, 16).replace('T', ' ');

function printStatement(s) {
  const fee = s.returnFeeAmount ? ` + 반품 배송비 ${won(s.returnFeeAmount)}` : '';
  console.log(`  [${s.pg} ${s.pgStore}] 판매 대금 ${won(s.grossAmount)} − 환급 ${won(s.refundAmount)} − 수수료 ${won(s.commissionAmount)} − 부가세 ${won(s.commissionVat)}${fee} = 지급액 ${won(s.payoutAmount)}, 지급일 ${s.payoutDate}`);
}

function printGoods(plan) {
  console.log('\n상품 정산서(굿즈)');
  if (plan.period === null) console.log('  지금 만들 수 있는 정산서가 없습니다.');
  else console.log(`  기간 ${plan.period.periodStart} ~ ${plan.period.periodEnd}(이 주의 일요일까지 앞당겨 계산)`);
  plan.statements.forEach(printStatement);
  for (const [why, count] of plan.blocked) console.log(`  빠지는 항목 ${count}개: ${why}`);
}

function printEvents(plans, now) {
  console.log('\n회차 정산서(티켓)');
  if (plans.length === 0) console.log('  정산서를 만들 티켓 결제가 없습니다.');
  for (const { event, statements, blocked } of plans) {
    console.log(`  ${event.title} (${event.eventId}), 끝나는 시각 ${kst(event.endsAt)}`);
    if (Date.parse(event.endsAt) > now.getTime()) console.log('  아직 끝나지 않은 회차입니다. 지금까지의 결제만 담기고, 만든 뒤에 팔린 표는 이 정산서에 들지 않습니다.');
    statements.forEach(printStatement);
    for (const why of blocked) console.log(`  빠지는 결제: ${why}`);
  }
}

async function loadDomains(serverRoot) {
  const files = {
    shop: join(serverRoot, 'services/core-svc/dist/modules/shop/domain/merch.js'),
    settlement: join(serverRoot, 'services/payment-svc/dist/modules/settlement/domain/settlement.js'),
    source: join(serverRoot, 'services/payment-svc/dist/modules/settlement/adapters/db/drizzle-payment-source.js'),
  };
  const missing = Object.values(files).find((f) => !existsSync(f));
  if (missing) throw new Error(`지은 서비스 코드가 없습니다: ${missing}\n로컬 서버를 띄운 폴더에서 돌리거나 --server-root로 그 폴더를 알려 주세요`);
  const [shop, settlement, source] = await Promise.all(Object.values(files).map((f) => import(pathToFileURL(f).href)));
  return { shop, settlement, PaymentSource: source.DrizzleSettlementPaymentSource };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.ok) {
    console.error(`${args.message}\n${USAGE}`);
    return 2;
  }
  const endpoint = process.env.DOCKER_HOST || docker(['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}']).trim();
  if (!isLocalDocker(endpoint)) throw new Error('이 PC의 Docker가 아니라서 멈춥니다. 로컬 개발 서버에서만 씁니다');

  const serverRoot = resolve(args.serverRoot ?? join(dirname(fileURLToPath(import.meta.url)), '..', '..'));
  const domains = await loadDomains(serverRoot);
  const now = new Date();
  const goods = args.eventId === undefined ? goodsPreview(domains, readGoods(), now) : undefined;
  const events = args.goods ? [] : (await readEvents(domains.PaymentSource, args.eventId)).map((e) => eventPreview(domains.settlement, e.event, e.groups, now));
  console.log(args.apply ? '만들기 전 미리 계산' : '미리 보기(아무것도 쓰지 않습니다)');
  if (goods) printGoods(goods);
  if (!args.goods) printEvents(events, now);
  if (!args.apply) {
    console.log('\n만들려면 --goods --apply 또는 --event <회차 ID> --apply를 붙입니다. 만든 정산서는 지울 수 없습니다.');
    return 0;
  }

  const calls = goods?.period
    ? [['product-calculations', goods.period]]
    : events.flatMap(({ event, statements }) => statements.map((s) => ['event-calculations', { promoterId: event.promoterId, eventId: event.eventId, pg: s.pg, pgStore: s.pgStore, eventEndsAt: event.endsAt }]));
  if (calls.length === 0) {
    console.error('\n만들 정산서가 없어 payment-svc를 부르지 않았습니다.');
    return 1;
  }
  const target = localPaymentTarget(JSON.parse(readFileSync(join(serverRoot, '.cache', 'peaket-dev', 'env', 'payment.json'), 'utf8')));
  const before = new Set(readStatements().map((s) => s.statementId));
  const statuses = [];
  for (const [path, body] of calls) statuses.push(await calculate(target, path, body));
  const made = readStatements().filter((s) => !before.has(s.statementId));

  console.log(`\n만든 정산서 ${made.length}건`);
  for (const s of made) {
    printStatement(s);
    console.log(`    상태 ${s.status}, 이의 기한 ${s.disputeDueAt === null ? '없음' : kst(s.disputeDueAt)}`);
  }
  const failed = statuses.filter((s) => s !== 200);
  if (failed.length > 0) console.error(`payment-svc가 ${failed.join('·')}로 답했습니다. 결제사 흉내로 낸 옛 굿즈 주문이 같은 기간에 있으면 다른 정산서를 만들고도 500으로 답합니다. 까닭은 payment-svc.log에 있습니다.`);
  return made.length > 0 ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = await main();
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exitCode = 1;
  }
}
