# 분석 저장소 층별 권한·실버 조회 기록 통합 시험(OPS-210 ①·②).
# 실제 ClickHouse 24.12 컨테이너에 data/clickhouse/analytics/*.sql을 적용하고 사용자별 허용·거절과
# system.query_log → audit.silver_read_log 복사를 확인한다. Docker 잠금을 잡은 뒤에만 돈다.
import os
import re
import subprocess
import time
import unittest
import uuid
from pathlib import Path

import clickhouse_connect

from tests_int.test_dbt_models import IMAGE, PASSWORD, USER, free_port, statements

DATA = Path(__file__).resolve().parents[1]
ANALYTICS = DATA / 'clickhouse' / 'analytics'

PASSWORDS = {
    'PEAKET_ANALYTICS_BRONZE_WRITER_PASSWORD': 'bw-Pa55word',
    'PEAKET_ANALYTICS_AN_INTAKE_PASSWORD': 'ai-Pa55word',
    'PEAKET_ANALYTICS_AN_TRANSFORM_PASSWORD': 'at-Pa55word',
    'PEAKET_ANALYTICS_AN_OPS_READER_PASSWORD': 'or-Pa55word',
    'PEAKET_ANALYTICS_AN_PARTNER_READER_PASSWORD': 'pr-Pa55word',
    'PEAKET_ANALYTICS_AN_RANKING_READER_PASSWORD': 'rr-Pa55word',
    'PEAKET_ANALYTICS_AN_GRAFANA_READER_PASSWORD': 'gr-Pa55word',
    'PEAKET_ANALYTICS_AN_FORENSIC_READER_PASSWORD': 'fr-Pa55word',
    'PEAKET_ANALYTICS_AN_RT_READER_PASSWORD': 'rt-Pa55word',
    'PEAKET_ANALYTICS_AN_AUDIT_READER_PASSWORD': 'ar-Pa55word',
    'PEAKET_ANALYTICS_RT_WRITER_PASSWORD': 'rw-Pa55word',
    'PEAKET_ANALYTICS_TRUST_RAW_WRITER_PASSWORD': 'tw-Pa55word',
}
USER_PASSWORDS = {
    'bronze_writer': PASSWORDS['PEAKET_ANALYTICS_BRONZE_WRITER_PASSWORD'],
    'an_intake': PASSWORDS['PEAKET_ANALYTICS_AN_INTAKE_PASSWORD'],
    'an_transform': PASSWORDS['PEAKET_ANALYTICS_AN_TRANSFORM_PASSWORD'],
    'an_ops_reader': PASSWORDS['PEAKET_ANALYTICS_AN_OPS_READER_PASSWORD'],
    'an_partner_reader': PASSWORDS['PEAKET_ANALYTICS_AN_PARTNER_READER_PASSWORD'],
    'an_ranking_reader': PASSWORDS['PEAKET_ANALYTICS_AN_RANKING_READER_PASSWORD'],
    'an_grafana_reader': PASSWORDS['PEAKET_ANALYTICS_AN_GRAFANA_READER_PASSWORD'],
    'an_forensic_reader': PASSWORDS['PEAKET_ANALYTICS_AN_FORENSIC_READER_PASSWORD'],
    'an_rt_reader': PASSWORDS['PEAKET_ANALYTICS_AN_RT_READER_PASSWORD'],
    'an_audit_reader': PASSWORDS['PEAKET_ANALYTICS_AN_AUDIT_READER_PASSWORD'],
    'rt_writer': PASSWORDS['PEAKET_ANALYTICS_RT_WRITER_PASSWORD'],
    'trust_raw_writer': PASSWORDS['PEAKET_ANALYTICS_TRUST_RAW_WRITER_PASSWORD'],
}
E = str(uuid.uuid4())
E2 = str(uuid.uuid4())
SILVER_TABLES = [
    'slv_event_sale',
    'slv_hold_attempt',
    'slv_order',
    'slv_payment_attempt',
    'slv_purchase_session',
    'slv_queue_entry',
    'slv_seat_change',
    'slv_settlement',
    'slv_ticket',
    'slv_trust_label',
]


def apply_sql(ch, path: Path) -> None:
    sql = path.read_text(encoding='utf-8')
    for name, value in PASSWORDS.items():
        sql = sql.replace('${' + name + '}', value)
    for stmt in statements(sql):
        ch.command(stmt)


def denied(ch, sql: str) -> bool:
    try:
        ch.command(sql)
        return False
    except Exception as e:  # clickhouse_connect가 서버 오류를 예외로 올린다
        text = str(e)
        return 'ACCESS_DENIED' in text or 'Not enough privileges' in text or 'Code: 497' in text


class AnalyticsAccess(unittest.TestCase):
    container: str
    ch = None

    @classmethod
    def setUpClass(cls):
        cls.port = free_port()
        cls.container = subprocess.check_output([
            'docker', 'run', '-d', '-e', f'CLICKHOUSE_USER={USER}', '-e', f'CLICKHOUSE_PASSWORD={PASSWORD}',
            '-e', 'CLICKHOUSE_DEFAULT_ACCESS_MANAGEMENT=1', '-p', f'127.0.0.1:{cls.port}:8123',
            '--ulimit', 'nofile=262144:262144', IMAGE,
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
        # 0001은 표가 없어도 되는 권한만 준다.
        apply_sql(cls.ch, ANALYTICS / '0001_users.sql')
        # dbt가 만드는 표·뷰를 흉내 낸다(0002의 표 단위 GRANT가 성공하려면 있어야 한다).
        for t in SILVER_TABLES:
            cls.ch.command(f'CREATE TABLE IF NOT EXISTS silver.{t} (event_id String, source_loaded_at DateTime64(3), x UInt8) ENGINE = MergeTree ORDER BY event_id')
        cls.ch.command('CREATE TABLE IF NOT EXISTS bronze.brz_ref_seat_map (event_id String, seat_id String) ENGINE = MergeTree ORDER BY event_id')
        cls.ch.command('CREATE TABLE IF NOT EXISTS bronze.brz_order_event (event_id String, event_key UUID) ENGINE = MergeTree ORDER BY event_id')
        cls.ch.command('CREATE TABLE IF NOT EXISTS rt.sale_event (event_id String, event_key UUID) ENGINE = MergeTree ORDER BY event_id')
        cls.ch.command('CREATE TABLE IF NOT EXISTS gold.fct_event_summary (event_id String, run_id String) ENGINE = MergeTree ORDER BY event_id')
        cls.ch.command('CREATE TABLE IF NOT EXISTS gold.partner_sales_gold (event_id String, promoter_id String) ENGINE = MergeTree ORDER BY event_id')
        cls.ch.command('CREATE TABLE IF NOT EXISTS trust.behavior_raw (event_id String) ENGINE = MergeTree ORDER BY event_id')
        cls.ch.command('CREATE VIEW IF NOT EXISTS gold.mtr_event_report AS SELECT event_id FROM gold.fct_event_summary')
        apply_sql(cls.ch, ANALYTICS / '0002_reader_grants.sql')
        apply_sql(cls.ch, ANALYTICS / '0003_silver_access.sql')

    @classmethod
    def tearDownClass(cls):
        if getattr(cls, 'container', ''):
            subprocess.run(['docker', 'rm', '-f', '-v', cls.container], check=False, capture_output=True, text=True)

    def client(self, name: str):
        return clickhouse_connect.get_client(host='127.0.0.1', port=self.port, username=name, password=USER_PASSWORDS[name])

    def test_ops210_1_layer_grants(self):
        """OPS-210 ① 층별 사용자·프로필: 쓰기·읽기 사용자가 자기 층만 읽고, 마감 사용자는 관제 조용한 프로필을 쓴다."""
        admin = self.ch
        elements = {
            (r[0], r[1]): (r[2], r[3])
            for r in admin.query(
                "SELECT profile_name, setting_name, value, writability FROM system.settings_profile_elements "
                "WHERE profile_name LIKE 'an\\_%'"
            ).result_rows
        }
        self.assertEqual(elements[('an_transform_profile', 'max_memory_usage')][0], '4294967296')
        self.assertEqual(elements[('an_transform_profile', 'max_threads')][0], '4')
        self.assertEqual(elements[('an_transform_profile', 'priority')][0], '10')
        self.assertEqual(elements[('an_readonly_profile', 'readonly')][0], '1')
        self.assertEqual(elements[('an_readonly_profile', 'max_execution_time')], ('10', 'CHANGEABLE_IN_READONLY'))
        self.assertEqual(elements[('an_rt_profile', 'force_primary_key')][0], '1')
        self.assertEqual(elements[('an_forensic_profile', 'max_execution_time')][0], '60')

        bw = self.client('bronze_writer')
        self.assertTrue(denied(bw, 'SELECT count() FROM bronze.brz_order_event'))
        bw.command(f"INSERT INTO bronze.brz_order_event VALUES ('{E}', '{uuid.uuid4()}')")

        at = self.client('an_transform')
        at.command('CREATE TABLE IF NOT EXISTS silver.tmp_ops210 (event_id String) ENGINE = MergeTree ORDER BY event_id')
        at.command(f"INSERT INTO silver.tmp_ops210 VALUES ('{E}')")
        self.assertEqual(at.query('SELECT count() FROM silver.tmp_ops210').result_rows[0][0], 1)
        self.assertEqual(at.query('SELECT count() FROM bronze.brz_order_event').result_rows[0][0], 1)
        at.command('DROP TABLE silver.tmp_ops210')

        ops = self.client('an_ops_reader')
        self.assertEqual(ops.query('SELECT count() FROM gold.fct_event_summary').result_rows[0][0], 0)
        self.assertTrue(denied(ops, 'SELECT count() FROM silver.slv_queue_entry'))
        self.assertTrue(denied(ops, 'SELECT count() FROM audit.silver_read'))

        partner = self.client('an_partner_reader')
        self.assertEqual(partner.query('SELECT count() FROM gold.partner_sales_gold').result_rows[0][0], 0)
        self.assertTrue(denied(partner, 'SELECT count() FROM gold.fct_event_summary'))
        self.assertTrue(denied(partner, 'SELECT count() FROM silver.slv_ticket'))

        grafana = self.client('an_grafana_reader')
        self.assertEqual(grafana.query('SELECT count() FROM gold.mtr_event_report').result_rows[0][0], 0)

        forensic = self.client('an_forensic_reader')
        self.assertEqual(forensic.query('SELECT count() FROM silver.slv_queue_entry').result_rows[0][0], 0)
        self.assertTrue(denied(forensic, 'SELECT count() FROM silver.slv_order'))
        self.assertTrue(denied(forensic, 'SELECT count() FROM bronze.brz_order_event'))
        self.assertTrue(denied(forensic, 'SELECT count() FROM trust.behavior_raw'))

        rt = self.client('an_rt_reader')
        self.assertEqual(rt.query('SELECT count() FROM rt.sale_event').result_rows[0][0], 0)
        self.assertEqual(rt.query('SELECT count() FROM bronze.brz_ref_seat_map').result_rows[0][0], 0)
        self.assertTrue(denied(rt, 'SELECT count() FROM bronze.brz_order_event'))

        ranking = self.client('an_ranking_reader')
        self.assertTrue(denied(ranking, 'SELECT count() FROM gold.fct_event_summary'))

        trust = self.client('trust_raw_writer')
        self.assertTrue(denied(trust, 'SELECT count() FROM trust.behavior_raw'))
        trust.command(f"INSERT INTO trust.behavior_raw VALUES ('{E}')")

    def test_ops210_2_silver_access_log(self):
        """OPS-210 ② 실버 조회 기록: 실버 표를 읽은 사용자·회차·쿼리 해시가 2년 표에 남고 점검자만 읽는다."""
        forensic = self.client('an_forensic_reader')
        # ① 질의 글에 회차 ID가 든 리터럴
        forensic.command(f"SELECT count() FROM silver.slv_queue_entry WHERE event_id = '{E}'")
        # ② log_comment에 회차 ID를 넣은 질의
        forensic.command('SELECT count() FROM silver.slv_ticket', settings={'log_comment': f'event_id={E2}'})
        # ③ HTTP 매개변수 질의: 매개변수 값은 query_log Settings에 남지 않으므로 log_comment에 회차를 함께 넣는다.
        import urllib.request
        req = urllib.request.Request(
            f'http://127.0.0.1:{self.port}/?param_event_id={E2}&log_query_settings=1&log_comment=event_id%3D{E2}',
            data=b'SELECT count() FROM silver.slv_seat_change WHERE event_id = {event_id:String}',
            headers={'X-ClickHouse-User': 'an_forensic_reader', 'X-ClickHouse-Key': USER_PASSWORDS['an_forensic_reader']},
        )
        with urllib.request.urlopen(req, timeout=10) as res:
            self.assertEqual(res.status, 200)
        self.ch.command('SYSTEM FLUSH LOGS')
        time.sleep(1)
        rows = []
        for _ in range(20):
            rows = self.ch.query(
                "SELECT user, event_id, query_hash, tables FROM audit.silver_read WHERE user = 'an_forensic_reader' AND event_id != ''"
            ).result_rows
            if len(rows) >= 3:
                break
            time.sleep(0.5)
        self.assertGreaterEqual(len(rows), 3)
        self.assertEqual({r[1] for r in rows}, {E, E2})
        self.assertTrue(all(r[2] > 0 for r in rows))
        self.assertTrue(any('silver.slv_queue_entry' in r[3] for r in rows))

        ddl = self.ch.query("SELECT create_table_query FROM system.tables WHERE database = 'audit' AND name = 'silver_read_log'").result_rows[0][0]
        self.assertTrue('toIntervalYear(2)' in ddl or 'INTERVAL 2 YEAR' in ddl)

        audit = self.client('an_audit_reader')
        self.assertGreaterEqual(audit.query('SELECT count() FROM audit.silver_read').result_rows[0][0], 3)
        self.assertTrue(denied(audit, 'SELECT count() FROM audit.silver_read_log'))


if __name__ == '__main__':
    unittest.main()
