"""분석 도우미 전용 뷰 시험(A-T33 ①~⑦, F-04-32, docs/features/analytics.md §8.6.3).
실제 ClickHouse에 합성 브론즈를 넣고 dbt로 두 번 마감한 뒤, 뷰의 합이 리포트의 값과 같은지와 전용 사용자가 넘긴 회차만 보는지를 본다.

돌리기(data 폴더에서, Docker 잠금을 잡은 뒤): PYTHONUTF8=1 .venv/Scripts/python -m unittest tests_int.test_assistant_views -v
"""
import json
import unittest
import uuid
from datetime import timedelta
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

import yaml

from tests_int import test_report_views as report
from tests_int.test_analytics_access import ANALYTICS, PASSWORDS, apply_sql
from tests_int.test_dbt_models import DATA

READER_PASSWORD = PASSWORDS['PEAKET_ANALYTICS_AN_ASSISTANT_READER_PASSWORD']
RUN2 = str(uuid.uuid4())
E, OPEN = report.E, report.OPEN


class AssistantViews(report.ReportViews):
    # 물려받은 시험은 test_report_views가 돈다
    test_partner_sales_and_event_report = None

    @classmethod
    def seed(cls):
        super().seed()
        # ② 두 등급을 함께 산 주문과 오픈 60분 뒤의 판매
        both = [{'seatId': 'B-9', 'tierId': 'S', 'sectionId': 'B', 'price': 100_000}, {'seatId': 'A-9', 'tierId': 'R', 'sectionId': 'A', 'price': 150_000}]
        cls.row('brz_order_event', 'OrderEvent', OPEN + timedelta(minutes=75), {'orderId': 'o9', 'type': 'CONFIRMED', 'amount': 250_000, 'items': both, 'firstInStage': True})
        cls.row('brz_payment_event', 'PaymentEvent', OPEN + timedelta(minutes=75), {'orderId': 'o9', 'pg': 'TOSS', 'type': 'APPROVED', 'amount': 250_000, 'payMethodCategory': 'CARD', 'latencyMs': 300})
        # ④ 추가 검증이 3건인 분과 6건인 분
        for minute, n in [(2, 3), (3, 6)]:
            for _ in range(n):
                cls.row('brz_trust_verdict', 'TrustVerdict', OPEN + timedelta(minutes=minute, seconds=5), {'queueEntryId': str(uuid.uuid4()), 'category': 'CHALLENGED', 'action': 'CHALLENGE', 'source': 'REALTIME', 'shadow': False})

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        # ① 같은 회차를 한 번 더 마감한다. 판을 거르지 않으면 모든 합이 두 배가 된다
        cls.close_again(RUN2)
        apply_sql(cls.ch, ANALYTICS / '0001_users.sql')
        apply_sql(cls.ch, ANALYTICS / '0006_assistant_users.sql')
        apply_sql(cls.ch, ANALYTICS / '0007_assistant_views.sql')

    @classmethod
    def close_again(cls, run: str):
        first, report.RUN = report.RUN, run
        try:
            cls.dbt('build')
            cls.dbt('run-operation', 'swap_current_run', '--args', json.dumps({'event_id': E, 'run_id': run}))
        finally:
            report.RUN = first

    def read(self, sql: str, events=(E,)):
        # clickhouse_connect는 붙을 때 설정 목록(1,000줄 넘음)을 읽어 이 사용자의 결과 줄 상한에 걸린다. 서버(ops-svc)처럼 HTTP로 바로 묻는다
        query = urlencode({'default_format': 'JSONCompact', 'SQL_event_ids': ','.join(events)})
        request = Request(f'http://127.0.0.1:{self.port}/?{query}', data=sql.encode(), headers={'X-ClickHouse-User': 'an_assistant_reader', 'X-ClickHouse-Key': READER_PASSWORD})
        try:
            with urlopen(request, timeout=30) as response:
                answer = json.loads(response.read())
        except HTTPError as error:
            raise RuntimeError(error.read().decode()) from error
        # 64비트 정수는 글자로 온다
        is_big = ['Int64' in column['type'] for column in answer['meta']]
        return [tuple(int(v) if big and v is not None else v for v, big in zip(row, is_big)) for row in answer['data']]

    def test_sums_equal_the_report(self):
        """A-T33 ①②③ 여러 번 마감하고, 두 등급을 함께 산 주문과 취소가 있어도 뷰의 합이 지표와 같다."""
        metric = dict(self.read("SELECT metric, value FROM gold.ast_metric WHERE metric IN ('sold_seats', 'sales_amount') AND breakdown_name = '전체'"))
        self.assertEqual(metric, {'sold_seats': 5.0, 'sales_amount': 750_000.0})
        self.assertEqual(self.read('SELECT sum(net_seats) FROM gold.ast_tier'), [(5,)])
        self.assertEqual(self.read('SELECT sum(sold_seats), sum(net_seats), sum(sales_amount) FROM gold.ast_sales_daily'), [(6, 5, 750_000)])
        # 이름이 없던 때 실은 등급은 코드를 보인다(ADR-0670)
        self.assertEqual(self.read('SELECT tier_name, net_seats, sold_out_minute FROM gold.ast_tier ORDER BY price_rank'), [('R', 3, 5), ('S', 2, None)])
        self.assertEqual(self.read('SELECT tier_name, route_name, refund_count, refund_amount FROM gold.ast_refund_daily'), [('S', '본인 취소', 1, 100_000)])
        self.assertEqual(self.read('SELECT open_minute, minute_width, sum(sold_seats) FROM gold.ast_sales_minute WHERE sold_seats > 0 AND open_minute < 1000 GROUP BY 1, 2 ORDER BY 1'), [(5, 1, 2), (6, 1, 1), (70, 10, 2)])

    def test_small_counts_and_missing_sources_are_empty(self):
        """A-T33 ④⑤ 1~4건인 추가 검증과 원천이 없는 지표는 0이 아니라 비어 있다."""
        self.assertEqual(self.read('SELECT open_minute, challenged FROM gold.ast_flow_minute WHERE open_minute IN (2, 3) ORDER BY 1'), [(2, None), (3, 6)])
        self.assertEqual(self.read("SELECT value, source_ok FROM gold.ast_metric WHERE metric = 'cs_count'"), [(None, 0)])
        # 비율의 분자가 1~4면 값과 분모까지 비운다. 소명 인정 2 ÷ 요청 8
        self.assertEqual(self.read("SELECT value, numerator, denominator, source_ok FROM gold.ast_metric WHERE metric = 'fraud_appeal_acceptance_rate'"), [(None, None, None, 1)])

    def test_times_are_korean(self):
        """A-T33 시각은 한국 시각이고 이름표에 공연명과 공연 시각이 있다."""
        [(label, open_at, weekday)] = self.read('SELECT event_label, toString(open_at), show_weekday FROM gold.ast_event')
        kst = OPEN + timedelta(hours=9)
        self.assertEqual(open_at[:16], kst.strftime('%Y-%m-%d %H:%M'))
        self.assertEqual(label, '리포트 공연 ' + (report.STARTS + timedelta(hours=9)).strftime('%Y-%m-%d %H:%M'))
        self.assertEqual(weekday, '월화수목금토일'[(report.STARTS + timedelta(hours=9)).weekday()] + '요일')

    def test_reader_sees_only_given_events(self):
        """A-T33 ⑥⑦ 원래 표는 권한 오류이고, 전용 뷰는 넘긴 회차의 줄만 나오며, dbt가 뷰를 다시 만들어도 그대로다."""
        views = [m['name'] for m in yaml.safe_load((DATA / 'models/metrics/assistant/_schema.yml').read_text(encoding='utf-8'))['models']]
        self.assertEqual(len(views), 11)
        self.dbt('run', '--select', 'path:models/metrics/assistant')
        for view in views:
            self.assertEqual(self.read(f'SELECT count() FROM gold.{view}', events=()), [(0,)], view)
            self.assertEqual(self.read(f'SELECT count() FROM gold.{view}', events=(str(uuid.uuid4()),)), [(0,)], view)
        self.assertEqual(self.read('SELECT count() FROM gold.ast_event'), [(1,)])
        for table in ['gold.dim_event', 'gold.fct_sales_daily', 'gold.mtr_event_metric', 'silver.slv_order', 'bronze.brz_order_event']:
            with self.assertRaisesRegex(Exception, 'ACCESS_DENIED|Not enough privileges', msg=table):
                self.read(f'SELECT * FROM {table}')

    def test_described_columns_exist(self):
        """A-T33 ⑧ 설명을 적은 칸이 뷰의 칸과 꼭 같다."""
        for model in yaml.safe_load((DATA / 'models/metrics/assistant/_schema.yml').read_text(encoding='utf-8'))['models']:
            have = {r[0] for r in self.q(f"SELECT name FROM system.columns WHERE database = 'gold' AND table = '{model['name']}'")}
            self.assertEqual(have, {c['name'] for c in model['columns']}, model['name'])


if __name__ == '__main__':
    unittest.main()
