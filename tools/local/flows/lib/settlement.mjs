// 시험 회차의 정산서. 계산과 저장은 payment-svc가 정산 일꾼과 같은 길로 하고, 여기서는 회차가 끝나기 전에 그 계산을 부를 뿐이다(settle-now.mjs와 같다).
import { calculate, localPaymentTarget } from '../../settle-now.mjs';
import { lit } from './stage.mjs';

/** 정산서 표는 토스와 포트원만 받는다(settlement_statement_pg_check) */
const STATEMENT_PG = 'TOSS';
/** 결제사 이름이 실리는 분석 원천 */
const BRONZE_WITH_PG = ['brz_payment_event', 'brz_order_event', 'brz_seat_event'];

/**
 * 흉내로 낸 결제를 토스 결제로 바꿔 적는다. 흉내 결제는 정산서에 들 수 없고, 분석은 결제사마다 정산서와 견주기 때문이다.
 * 금액·시각·상태는 그대로 둔다. 결제사에 다시 물어야 하는 일(취소·조회)을 모두 마친 뒤, 정산서를 만들기 직전에 부른다.
 */
export async function relabelPaymentsForSettlement(stage, results, eventId) {
  const id = lit(eventId);
  const count = stage.write('payment', `with changed as (update payment set pg = '${STATEMENT_PG}' where event_id = ${id} and pg = 'SIMULATOR' returning 1) select count(*) from changed;`);
  for (const table of BRONZE_WITH_PG) {
    await stage.clickhouse.exec(`ALTER TABLE bronze.${table} UPDATE payload = replaceAll(payload, '"pg":"SIMULATOR"', '"pg":"${STATEMENT_PG}"') WHERE event_id = ${id}`);
  }
  results.adjusted(`결제 DB payment ${count}행과 분석 원천 ${BRONZE_WITH_PG.join('·')}: 이 회차의 결제사 이름만 SIMULATOR에서 ${STATEMENT_PG}로(정산서가 흉내 결제를 받지 않음)`);
}

/** 정산서를 만들고 DB에 남은 행을 돌려준다. 회차가 아직 끝나지 않았어도 지금까지의 결제로 계산한다 */
export async function createStatements(stage, event) {
  const stores = stage.rows('payment', `select distinct pg, pg_store as "pgStore" from payment where event_id = ${lit(event.eventId)} and pg = '${STATEMENT_PG}' and approved_at is not null`);
  for (const { pg, pgStore } of stores) {
    const status = await calculate(localPaymentTarget(stage.env('payment')), 'event-calculations', { promoterId: event.promoterId, eventId: event.eventId, pg, pgStore, eventEndsAt: event.endsAt });
    if (status !== 200) throw new Error(`정산서 계산 → ${status}`);
  }
  return stage.rows(
    'payment',
    `select id as "statementId", pg, pg_store as "pgStore", status, gross_amount as gross, refund_amount as refund, commission_amount as commission, commission_vat as vat, payout_amount as payout
       from settlement_statement where event_id = ${lit(event.eventId)} and status <> 'SUPERSEDED'`,
  );
}
