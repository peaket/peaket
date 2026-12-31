"""같은 고정 사건 묶음을 dbt 모델과 실시간 뷰에 넣어 값이 같은지 본다(docs/streaming.md ST-T9, docs/features/analytics.md §4.4 '실시간 대비').

브론즈에는 원본 사건을, 실시간 원시 표에는 ops-rt의 거르기(services/ops-rt/src/rows.ts를 빌드한 것)를 거친 행을 넣는다.
기대값은 손으로 센 정답이고, 두 쪽을 각각 정답과 견준 뒤 서로 견준다(둘이 같이 틀려도 드러나게).

돌리기(data 폴더에서, Docker 잠금을 잡고 `pnpm --filter @peaket/ops-rt... build` 뒤):  PYTHONUTF8=1 .venv/Scripts/python -m unittest tests_int.test_realtime_gold -v
"""
import json
import subprocess
import unittest
import uuid
from datetime import datetime, timedelta

from tests_int.test_dbt_models import DATA, E, OPEN, RUN1, RUN2, DbtModels, make_assistant_owner, ms, statements

ROWS_JS = (DATA.parent / 'services' / 'ops-rt' / 'dist' / 'rows.js').as_uri()
TO_ROWS = f"""
import {{ rowsOf }} from {json.dumps(ROWS_JS)};
let text = ''; for await (const c of process.stdin) text += c;
const out = JSON.parse(text).flatMap((r) => rowsOf(r, new Set()));
process.stdout.write(JSON.stringify(out));
"""
PRICE = {'R': 150_000, 'S': 100_000}
SECTION = {'R': 'A', 'S': 'B'}


def item(seat: str, tier: str) -> dict:
    return {'seatId': seat, 'tierId': tier, 'sectionId': SECTION[tier], 'price': PRICE[tier]}


class RealtimeGold(DbtModels):
    # 물려받은 두 시험은 test_dbt_models가 돌린다
    test_1_build_and_numbers = None
    test_2_rerun_is_idempotent_and_current_run = None

    @classmethod
    def seed(cls):
        make_assistant_owner(cls.ch)
        for f in sorted((DATA / 'clickhouse' / 'rt').glob('*.sql')):
            for s in statements(f.read_text(encoding='utf-8')):
                cls.ch.command(s)
        cls.ch.insert('bronze.brz_ref_event', [[E, 'prod-1', '합성 공연', 'CONCERT', 'v-1', '피켓 아레나', OPEN + timedelta(days=120), OPEN, None, 30, '{}', '피켓 기획', 'MEDIUM']],
                      column_names=['event_id', 'production_id', 'production_name', 'genre', 'venue_id', 'venue_name', 'starts_at', 'open_at', 'sale_end_at', 'seat_count', 'sale_policy', 'promoter_name', 'size_grade'])
        cls.ch.insert('bronze.brz_ref_seat_map', [[E, 1, 'A', 'A구역', 'R', 150_000, 10, 1, 10], [E, 1, 'B', 'B구역', 'S', 100_000, 20, 1, 20]],
                      column_names=['event_id', 'layout_version', 'section_id', 'section_name', 'tier_id', 'price', 'seat_count', 'seat_index_from', 'seat_index_to'])
        cls.pending: list[dict] = []
        d1 = OPEN + timedelta(minutes=5)
        # 1일째: 네 주문이 모두 팔린다. o1·o3은 R 두 장, o2·o4는 S 한 장
        cls.buy('o1', d1, [item('A-1', 'R'), item('A-2', 'R')], first=True)
        cls.buy('o2', d1, [item('B-1', 'S')], first=True)
        cls.buy('o3', d1, [item('A-3', 'R'), item('A-4', 'R')], first=True)
        cls.buy('o4', d1, [item('B-2', 'S')], first=True)
        cls.flush()

    @classmethod
    def event(cls, table: str, record: str, at: datetime, payload: dict, times: int = 1):
        """브론즈 한 줄과, 나중에 실시간 표로 보낼 같은 사건. times가 2면 같은 eventKey로 두 번(다시 보낸 사건)"""
        key = str(uuid.uuid4())
        for _ in range(times):
            cls.row(table, record, at, payload, key=key)
            cls.pending.append({'partition': 0, 'offset': cls.offset, 'value': {'record': record, 'key': E, 'value': {'eventId': E, 'eventKey': key, 'occurredAt': ms(at), 'orderKind': 'TICKET', **payload}}})

    @classmethod
    def flush(cls):
        """모아 둔 사건을 ops-rt의 거르기로 실시간 원시 행으로 바꿔 넣는다"""
        rows = json.loads(subprocess.run(['node', '--input-type=module', '-e', TO_ROWS], input=json.dumps(cls.pending), capture_output=True, text=True, encoding='utf-8', check=True).stdout)
        cls.pending = []
        for r in rows:
            row = dict(r['row'])
            row['occurred_at'] = datetime.fromisoformat(row['occurred_at'].replace('Z', '+00:00'))
            cls.ch.insert(r['table'], [list(row.values())], column_names=list(row.keys()))

    @classmethod
    def buy(cls, order: str, at: datetime, items: list[dict], first: bool, times: int = 1):
        amount = sum(i['price'] for i in items)
        session = {'purchaseSessionId': f'ps-{order}'}
        if first:
            cls.row('brz_purchase_session', 'PurchaseSessionStarted', at - timedelta(minutes=2), {**session, 'admissionJti': f'jti-{order}', 'startedAt': ms(at - timedelta(minutes=2))})
            # 구매 세션 번호는 계약대로 CREATED에만 싣는다(ADR-0150). 뒤 단계에도 실으면 주문 번호로 잇는 길을 보지 못한다
            cls.event('brz_order_event', 'OrderEvent', at, {'orderId': order, 'type': 'CREATED', 'amount': amount, 'items': items, 'firstInStage': False, **session})
            cls.event('brz_order_event', 'OrderEvent', at, {'orderId': order, 'type': 'ACCEPTED', 'amount': amount, 'items': items, 'firstInStage': True})
            cls.event('brz_order_event', 'OrderEvent', at, {'orderId': order, 'type': 'APPROVED', 'amount': amount, 'items': items, 'firstInStage': True})
        cls.event('brz_order_event', 'OrderEvent', at, {'orderId': order, 'type': 'CONFIRMED', 'amount': amount, 'items': items, 'firstInStage': first}, times)
        cls.event('brz_payment_event', 'PaymentEvent', at, {'orderId': order, 'pg': 'TOSS', 'type': 'APPROVED', 'amount': amount, 'payMethodCategory': 'VIRTUAL_ACCOUNT', 'latencyMs': 400}, times)
        for i in items:
            cls.event('brz_seat_event', 'SeatEvent', at, {'seatId': i['seatId'], 'tierId': i['tierId'], 'sectionId': i['sectionId'], 'type': 'SOLD'}, times)
            cls.event('brz_ticket_event', 'TicketEvent', at, {'ticketId': f"t-{order}-{i['seatId']}-{ms(at)}", 'orderId': order, 'type': 'ISSUED'}, times)

    @classmethod
    def reverse(cls, order: str, at: datetime, items: list[dict]):
        """입금 되돌림: 주문·결제가 되돌아가고 좌석은 PENDING, 티켓은 무효"""
        amount = sum(i['price'] for i in items)
        cls.event('brz_order_event', 'OrderEvent', at, {'orderId': order, 'type': 'DEPOSIT_REVERSED', 'amount': amount, 'items': items, 'firstInStage': False})
        cls.event('brz_payment_event', 'PaymentEvent', at, {'orderId': order, 'pg': 'TOSS', 'type': 'DEPOSIT_REVERSED', 'amount': amount})
        for i in items:
            cls.event('brz_seat_event', 'SeatEvent', at, {'seatId': i['seatId'], 'tierId': i['tierId'], 'sectionId': i['sectionId'], 'type': 'PENDING'})
            cls.event('brz_ticket_event', 'TicketEvent', at, {'ticketId': f"t-{order}-{i['seatId']}", 'orderId': order, 'type': 'VOIDED'})

    def realtime(self) -> dict[str, int]:
        return {m + (f':{d}' if d else ''): v for m, d, v in self.q(f"SELECT metric, dim, value FROM rt.v_cumulative(event_id = '{E}')")}

    def funnel(self, run: str) -> tuple:
        return self.q(f"SELECT sum(payment_accepted), sum(approved), sum(issued) FROM gold.fct_funnel_cohort WHERE event_id = '{E}' AND run_id = '{run}'")[0]

    def test_1_st_t9_first_sales(self):
        """ST-T9 ① 판매만 있을 때: 전체·등급·구역 판매 좌석, 판매 금액, 확정 주문, 발권 티켓, 퍼널이 정답·골드·실시간에서 같다"""
        self.dbt('seed')
        self.dbt('build')
        rt = self.realtime()
        self.assertEqual((rt['sold_seats'], rt['sales_amount'], rt['orders_confirmed'], rt['tickets_issued']), (6, 800_000, 4, 6))
        f2 = {(t, s): (n, a) for t, s, n, a in self.q(f"SELECT tier_id, section_id, sum(sold_seats), sum(sales_amount) FROM gold.fct_sales_minute WHERE event_id = '{E}' AND run_id = '{RUN1}' GROUP BY tier_id, section_id")}
        self.assertEqual(f2, {('R', 'A'): (4, 600_000), ('S', 'B'): (2, 200_000)})
        for (tier, section), (seats, _) in f2.items():
            self.assertEqual(rt[f'sold_seats_tier:{tier}'], seats)
            self.assertEqual(rt[f'sold_seats_section:{section}'], seats)
        self.assertEqual(self.q(f"SELECT sum(orders) FROM gold.fct_sales_minute WHERE event_id = '{E}' AND run_id = '{RUN1}'")[0][0], rt['orders_confirmed'])
        self.assertEqual(self.funnel(RUN1), (4, 4, 4))
        self.assertEqual((rt['funnel_payment_accepted'], rt['funnel_approved'], rt['funnel_issued']), (4, 4, 4))

    def test_2_st_t9_reversal_reconfirm_partial_cancel(self):
        """ST-T9 ② 입금 되돌림 둘(하나는 다시 입금), 두 장 가운데 한 장 취소, 두 번 온 사건을 더한 뒤에도 같다. 다시 확정된 주문은 퍼널에 한 번만 든다"""
        cls = type(self)
        s1, s2 = [item('B-1', 'S')], [item('B-2', 'S')]
        d2 = OPEN + timedelta(days=1)
        cls.reverse('o2', d2, s1)
        cls.reverse('o4', d2, s2)
        # o2만 다시 입금되어 다시 확정된다. 사건은 모두 두 번씩 온다
        cls.buy('o2', d2 + timedelta(hours=1), s1, first=False, times=2)
        # o3의 두 장 가운데 A-3만 취소한다(판매 금액 정의는 환불을 빼지 않는다)
        cls.event('brz_order_event', 'OrderEvent', d2 + timedelta(hours=2), {'orderId': 'o3', 'type': 'REFUND_COMPLETED', 'amount': 300_000, 'refundAmount': 150_000, 'refundReason': 'USER', 'items': [item('A-3', 'R')], 'firstInStage': False})
        cls.event('brz_seat_event', 'SeatEvent', d2 + timedelta(hours=2), {'seatId': 'A-3', 'tierId': 'R', 'sectionId': 'A', 'type': 'RETURNED'})
        cls.event('brz_ticket_event', 'TicketEvent', d2 + timedelta(hours=2), {'ticketId': 't-o3-A-3', 'orderId': 'o3', 'type': 'REFUNDED'})
        cls.flush()
        self.dbt('build', run_id=RUN2)
        rt = self.realtime()
        # 정답: 좌석 A-1·A-2·A-4·B-1, 금액 = 승인 800,000 + 다시 입금 100,000 − 되돌림 200,000, 확정 주문 o1·o2·o3, 티켓 = 발권 7 − 무효 2 − 취소 1
        self.assertEqual((rt['sold_seats'], rt['sales_amount'], rt['orders_confirmed'], rt['tickets_issued']), (4, 700_000, 3, 4))
        self.assertEqual((rt['sold_seats_tier:R'], rt['sold_seats_tier:S'], rt['sold_seats_section:A'], rt['sold_seats_section:B']), (3, 1, 3, 1))
        f11 = self.q(f"SELECT sold_seats, sales_amount, tickets_issued FROM gold.fct_event_summary WHERE event_id = '{E}' AND run_id = '{RUN2}'")[0]
        self.assertEqual(f11, (rt['sold_seats'], rt['sales_amount'], rt['tickets_issued']))
        tiers = dict(self.q(f"SELECT tier_id, toInt64(sum(sold_seats)) - toInt64(sum(reversed_seats)) - toInt64(sum(returned_seats)) FROM gold.fct_sales_daily WHERE event_id = '{E}' AND run_id = '{RUN2}' GROUP BY tier_id"))
        self.assertEqual(tiers, {'R': rt['sold_seats_tier:R'], 'S': rt['sold_seats_tier:S']})
        # 골드에는 되돌림을 뺀 구역별 좌석과 확정 주문 수 칸이 없어, 골드가 읽는 실버에서 같은 정의로 센다
        sections = dict(self.q(f"SELECT section_id, toInt64(countIf(last = 'SOLD')) FROM (SELECT section_id, seat_id, argMax(type, (kafka_partition, kafka_offset)) AS last FROM silver.slv_seat_change WHERE event_id = '{E}' AND type IN ('PENDING','SOLD','RETURNED') GROUP BY section_id, seat_id) GROUP BY section_id"))
        self.assertEqual(sections, {'A': rt['sold_seats_section:A'], 'B': rt['sold_seats_section:B']})
        self.assertEqual(self.q(f"SELECT toInt64(countIf(type = 'CONFIRMED')) - toInt64(countIf(type = 'DEPOSIT_REVERSED')) FROM silver.slv_order WHERE event_id = '{E}'")[0][0], rt['orders_confirmed'])
        # 다시 확정된 o2가 퍼널을 늘리지 않는다
        self.assertEqual(self.funnel(RUN2), (4, 4, 4))
        self.assertEqual((rt['funnel_payment_accepted'], rt['funnel_approved'], rt['funnel_issued']), (4, 4, 4))


if __name__ == '__main__':
    unittest.main()
