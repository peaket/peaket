"""등급별 매진 시각과 유보석 통합 시험(A-T34, docs/features/analytics.md §6.3 지표 6, ADR-0720 결정 5).

실제 ClickHouse 컨테이너에 회차마다 등급 하나(4석)의 판매와 유보석 기록을 넣고 dbt build로 매진 시각을 본다. 자기가 띄운 컨테이너 ID만 지운다.

돌리기(data 폴더에서, Docker 잠금을 잡은 뒤):  PYTHONUTF8=1 .venv/Scripts/python -m unittest tests_int.test_tier_sold_out -v
"""
import json
import os
import subprocess
import time
import unittest
import uuid
from datetime import datetime, timedelta, timezone

import clickhouse_connect

from tests_int.test_dbt_models import DATA, DBT, IMAGE, PASSWORD, USER, free_port, make_assistant_owner, named, statements

OPEN = datetime(2026, 8, 1, 11, 0, tzinfo=timezone.utc)
EPOCH = datetime(1970, 1, 1, tzinfo=timezone.utc)
R1_RUN, R2_RUN, R3_RUN = (str(uuid.uuid4()) for _ in range(3))
SEATS = 4


def minute(n: float) -> datetime:
    return OPEN + timedelta(minutes=n)


# 이름: (판매 [(분, 좌석 수)], 돌아옴 [(분, 좌석 수)], 유보석 [(분, 늘고 준 수)] 또는 None, 기대하는 매진 분, 유보석을 아는가)
CASES = {
    '유보석을 뺀 좌석이 다 나간 때가 매진이다': ([(2, 1), (5, 2)], [], [(-60, 1)], 5, 1),
    '그 전에 푼 유보석은 팔려야 매진이다': ([(5, 3), (20, 1)], [], [(-60, 1), (3, -1)], 20, 1),
    '매진된 뒤에 풀어도 처음 매진된 때는 그대로다': ([(5, 3), (20, 1)], [], [(-60, 1), (10, -1)], 5, 1),
    '남은 좌석을 모두 유보하면 그때가 매진이다': ([(5, 3)], [], [(8, 1)], 8, 1),
    '푼 좌석이 남으면 매진되지 않은 것이다': ([(5, 3)], [], [(-60, 1), (3, -1)], None, 1),
    '돌아온 좌석이 다시 팔려도 두 번 세지 않는다': ([(1, 2), (3, 2), (9, 1)], [(2, 1)], [], 9, 1),
    '한 장도 팔지 않고 모두 유보했으면 매진이 아니다': ([], [], [(-60, 4)], None, 1),
    '기록이 없어도 좌석이 모두 팔렸으면 매진이다': ([(7, 4)], [], None, 7, 0),
    '기록이 없고 좌석이 남았으면 셀 수 없다': ([(7, 3)], [], None, None, 0),
}
EVENTS = {name: str(uuid.uuid4()) for name in CASES}
LATE = str(uuid.uuid4())  # 판을 새로 실은 회차
GAP = str(uuid.uuid4())  # 등급이 둘인 회차


class TierSoldOut(unittest.TestCase):
    container: str
    ch = None
    offset = 0

    @classmethod
    def setUpClass(cls):
        cls.port = free_port()
        cls.container = subprocess.check_output([
            'docker', 'run', '-d', *named(), '-e', f'CLICKHOUSE_USER={USER}', '-e', f'CLICKHOUSE_PASSWORD={PASSWORD}', '-e', 'CLICKHOUSE_DEFAULT_ACCESS_MANAGEMENT=1',
            '-p', f'127.0.0.1:{cls.port}:8123', '--ulimit', 'nofile=262144:262144', IMAGE,
        ], text=True).strip()
        end = time.time() + 120
        while True:
            try:
                cls.ch = clickhouse_connect.get_client(host='127.0.0.1', port=cls.port, username=USER, password=PASSWORD)
                cls.ch.command('SELECT 1')
                break
            except Exception:
                if time.time() > end:
                    raise
                time.sleep(0.5)
        make_assistant_owner(cls.ch)
        for f in sorted((DATA / 'clickhouse' / 'bronze').glob('*.sql')):
            for s in statements(f.read_text(encoding='utf-8')):
                cls.ch.command(s)
        for name, (sold, returned, reserved, _, _) in CASES.items():
            cls.event(EVENTS[name], sold, returned)
            if reserved is not None:
                cls.reserved(EVENTS[name], len(reserved), reserved)
        cls.event(LATE, [(5, 3)], [])
        cls.reserved(LATE, 1, [(-60, 2)])
        cls.reserved(LATE, 2, [(-60, 2), (2, -1)])
        # R 4석은 5분에 매진. 그때 S 4석은 2석이 유보석이고 1석이 팔렸다
        cls.event(GAP, [(5, 4)], [])
        cls.ch.insert('bronze.brz_ref_seat_map', [[GAP, 1, 'B', 'B구역', 'S', 'S석', 50_000, SEATS, SEATS, 2 * SEATS - 1]],
                      column_names=['event_id', 'layout_version', 'section_id', 'section_name', 'tier_id', 'tier_name', 'price', 'seat_count', 'seat_index_from', 'seat_index_to'])
        cls.row(GAP, 'brz_order_event', 'OrderEvent', minute(2), {'orderId': 's1', 'type': 'CONFIRMED', 'amount': 50_000, 'items': [{'seatId': 'S-1', 'tierId': 'S', 'sectionId': 'B', 'price': 50_000}], 'firstInStage': True})
        cls.ch.insert('bronze.brz_ref_reserved_seat', [[GAP, 2, '', EPOCH, 0], [GAP, 2, 'S', minute(-60), 2], [GAP, 2, 'S', minute(9), 1]],
                      column_names=['event_id', 'revision', 'tier_id', 'changed_at', 'change'])
        cls.dbt('seed', R1_RUN, 'R1')
        cls.dbt('build', R1_RUN, 'R1')
        cls.swap(R1_RUN)

    @classmethod
    def tearDownClass(cls):
        subprocess.run(['docker', 'rm', '-f', '-v', cls.container], capture_output=True)

    @classmethod
    def event(cls, e: str, sold, returned):
        cls.ch.insert('bronze.brz_ref_event', [[e, 'prod-' + e[:4], '합성 공연', 'CONCERT', 'v-1', '피켓 홀', OPEN + timedelta(days=30), OPEN, None, SEATS, '{}', '피켓 기획', 'SMALL']],
                      column_names=['event_id', 'production_id', 'production_name', 'genre', 'venue_id', 'venue_name', 'starts_at', 'open_at', 'sale_end_at', 'seat_count', 'sale_policy', 'promoter_name', 'size_grade'])
        cls.ch.insert('bronze.brz_ref_seat_map', [[e, 1, 'A', 'A구역', 'R', 'R석', 100_000, SEATS, 0, SEATS - 1]],
                      column_names=['event_id', 'layout_version', 'section_id', 'section_name', 'tier_id', 'tier_name', 'price', 'seat_count', 'seat_index_from', 'seat_index_to'])
        for n, (at, seats) in enumerate(sold):
            items = [{'seatId': f'{n}-{i}', 'tierId': 'R', 'sectionId': 'A', 'price': 100_000} for i in range(seats)]
            cls.row(e, 'brz_order_event', 'OrderEvent', minute(at), {'orderId': f'o{n}', 'type': 'CONFIRMED', 'amount': 100_000 * seats, 'items': items, 'firstInStage': True})
        for at, seats in returned:
            for i in range(seats):
                cls.row(e, 'brz_seat_event', 'SeatEvent', minute(at), {'seatId': f'0-{i}', 'tierId': 'R', 'sectionId': 'A', 'type': 'RETURNED'})

    @classmethod
    def row(cls, e: str, table: str, record: str, at: datetime, payload: dict):
        cls.offset += 1
        cls.ch.insert(f'bronze.{table}', [[e, str(uuid.uuid4()), record, at, 'local-v1', 1, json.dumps({'eventId': e, **payload}), 't', 0, cls.offset, at]],
                      column_names=['event_id', 'event_key', 'record', 'occurred_at', 'key_version', 'schema_id', 'payload', 'kafka_topic', 'kafka_partition', 'kafka_offset', 'kafka_ts'])

    @classmethod
    def reserved(cls, e: str, revision: int, changes):
        """core-svc의 파일 한 판과 같은 줄(등급이 빈 첫 줄이 늘 든다)"""
        cls.ch.insert('bronze.brz_ref_reserved_seat', [[e, revision, '', EPOCH, 0], *[[e, revision, 'R', minute(at), n] for at, n in changes]],
                      column_names=['event_id', 'revision', 'tier_id', 'changed_at', 'change'])

    @classmethod
    def dbt(cls, command: str, run_id: str, stage: str, **more):
        env = {**os.environ, 'PYTHONUTF8': '1', 'PEAKET_ANALYTICS_CLICKHOUSE_HOST': '127.0.0.1', 'PEAKET_ANALYTICS_CLICKHOUSE_PORT': str(cls.port),
               'PEAKET_ANALYTICS_CLICKHOUSE_USER': USER, 'PEAKET_ANALYTICS_CLICKHOUSE_PASSWORD': PASSWORD}
        r = subprocess.run([DBT, command, '--profiles-dir', '.', '--vars', json.dumps({'run_id': run_id, 'stage': stage, **more})], cwd=DATA, env=env, capture_output=True, text=True, encoding='utf-8')
        if r.returncode != 0:
            raise AssertionError(f'dbt {command} 실패\n{r.stdout[-6000:]}\n{r.stderr[-2000:]}')

    @classmethod
    def swap(cls, run_id: str):
        cls.ch.insert('gold.current_run', [[e, run_id, datetime.now(timezone.utc)] for e in [*EVENTS.values(), LATE, GAP]], column_names=['event_id', 'run_id', 'switched_at'])

    def sold_out(self, e: str):
        return self.ch.query(f"SELECT sold_out_minute, reserved_known FROM gold.mtr_tier_sold_out WHERE event_id = '{e}'").result_rows

    def test_1_sold_out_minute(self):
        """A-T34 ④ 등급별 매진 시각은 유보석을 뺀 좌석이 처음 모두 나간 분이고, 유보석 기록이 없는 회차는 셀 수 없음과 매진되지 않음을 가린다"""
        for name, (_, _, _, expected, known) in CASES.items():
            with self.subTest(name):
                self.assertEqual(self.sold_out(EVENTS[name]), [(expected, known)])

    def test_2_latest_revision_only(self):
        """A-T34 ⑤ 기록이 새 판으로 다시 실리면 새 판만 센다. 두 판을 더하면 유보석이 3석이 되어 팔지 않은 좌석까지 나간 것이 된다"""
        self.assertEqual(self.sold_out(LATE), [(5, 1)])
        self.assertEqual(self.ch.query(f"SELECT sum(reserved_change) FROM gold.fct_reserved_seat_change WHERE event_id = '{LATE}' AND run_id = '{R1_RUN}' AND tier_id = 'R'").result_rows, [(1,)])

    def test_3_report_views(self):
        """A-T34 ⑥ 공연 리포트와 파트너 공연 결과가 매진 분과 유보석을 아는지를 함께 낸다"""
        sold_out, unknown = EVENTS['유보석을 뺀 좌석이 다 나간 때가 매진이다'], EVENTS['기록이 없고 좌석이 남았으면 셀 수 없다']
        curve = lambda e: self.ch.query(f"SELECT sales_curve FROM gold.mtr_event_report WHERE event_id = '{e}'").result_rows[0][0][0]
        self.assertEqual((curve(sold_out)[4], curve(sold_out)[6]), (5, 1))
        self.assertEqual((curve(unknown)[4], curve(unknown)[6]), (None, 0))
        by_tier = lambda e: self.ch.query(f"SELECT by_tier FROM gold.partner_sales_gold WHERE event_id = '{e}'").result_rows[0][0][0]
        self.assertEqual(by_tier(sold_out)[4].strftime('%H:%M'), minute(5).strftime('%H:%M'))
        self.assertEqual((by_tier(sold_out)[8], by_tier(sold_out)[9]), (5, 1))
        self.assertEqual((by_tier(unknown)[4], by_tier(unknown)[8], by_tier(unknown)[9]), (None, None, 0))

    def test_3b_gap_leaves_out_reserved(self):
        """A-T34 ⑩ 등급별 매진 시각 차이는 그 분의 유보석을 팔지 못한 좌석으로 세지 않는다(S 4석 − 유보 2석 가운데 1석이 남아 50%)"""
        self.assertEqual(self.ch.query(f"SELECT value FROM gold.mtr_event_metric WHERE event_id = '{GAP}' AND metric = 'tier_sold_out_gap'").result_rows, [(0.5,)])

    def test_4_frozen_after_r2(self):
        """A-T34 ⑦ R2 뒤의 마감은 R2 때의 유보석을 쓴다. 그 뒤에 푼 좌석과 지워진 원본이 이미 낸 매진 시각을 바꾸지 않는다"""
        name = '유보석을 뺀 좌석이 다 나간 때가 매진이다'
        self.dbt('build', R2_RUN, 'R2')
        self.reserved(EVENTS[name], 9, [(-60, 1), (1, -1)])
        self.ch.command(f"DELETE FROM bronze.brz_ref_reserved_seat WHERE event_id = '{LATE}'")
        self.dbt('build', R3_RUN, 'R3', onsale_run=R2_RUN)
        self.swap(R3_RUN)
        self.assertEqual(self.sold_out(EVENTS[name]), [(5, 1)])
        self.assertEqual(self.sold_out(LATE), [(5, 1)])


if __name__ == '__main__':
    unittest.main()
