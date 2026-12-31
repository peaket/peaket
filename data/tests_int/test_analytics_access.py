# 분석 저장소 층별 권한·실버 조회 기록 통합 시험(OPS-210 ①·②)과 trust 쓰기 사용자 둘의 표 단위 권한(A-T27 ①②③).
# 실제 ClickHouse 24.12 컨테이너에 data/clickhouse/analytics/*.sql과 data/clickhouse/trust/*.sql을 배포 차례로 적용하고
# 사용자별 허용·거절과 system.query_log → audit.silver_read_log 복사를 확인한다. Docker 잠금을 잡은 뒤에만 돈다.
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
TRUST = DATA / 'clickhouse' / 'trust'

PASSWORDS = {
    'PEAKET_ANALYTICS_BRONZE_WRITER_PASSWORD': 'bw-Pa55word',
    'PEAKET_ANALYTICS_AN_INTAKE_PASSWORD': 'ai-Pa55word',
    'PEAKET_ANALYTICS_AN_TRANSFORM_PASSWORD': 'at-Pa55word',
    'PEAKET_ANALYTICS_AN_OPS_READER_PASSWORD': 'or-Pa55word',
    'PEAKET_ANALYTICS_AN_PARTNER_READER_PASSWORD': 'pr-Pa55word',
    'PEAKET_ANALYTICS_AN_RANKING_READER_PASSWORD': 'rr-Pa55word',
    'PEAKET_ANALYTICS_AN_GRAFANA_READER_PASSWORD': 'gr-Pa55word',
    'PEAKET_ANALYTICS_AN_RT_READER_PASSWORD': 'rt-Pa55word',
    'PEAKET_ANALYTICS_AN_AUDIT_READER_PASSWORD': 'ar-Pa55word',
    'PEAKET_ANALYTICS_RT_WRITER_PASSWORD': 'rw-Pa55word',
    'PEAKET_ANALYTICS_TRUST_RAW_WRITER_PASSWORD': 'tw-Pa55word',
    'PEAKET_ANALYTICS_BOT_SAMPLE_WRITER_PASSWORD': 'bs-Pa55word',
    'PEAKET_ANALYTICS_AN_ASSISTANT_READER_PASSWORD': 'as-Pa55word',
}
USER_PASSWORDS = {
    'bronze_writer': PASSWORDS['PEAKET_ANALYTICS_BRONZE_WRITER_PASSWORD'],
    'an_intake': PASSWORDS['PEAKET_ANALYTICS_AN_INTAKE_PASSWORD'],
    'an_transform': PASSWORDS['PEAKET_ANALYTICS_AN_TRANSFORM_PASSWORD'],
    'an_ops_reader': PASSWORDS['PEAKET_ANALYTICS_AN_OPS_READER_PASSWORD'],
    'an_partner_reader': PASSWORDS['PEAKET_ANALYTICS_AN_PARTNER_READER_PASSWORD'],
    'an_ranking_reader': PASSWORDS['PEAKET_ANALYTICS_AN_RANKING_READER_PASSWORD'],
    'an_grafana_reader': PASSWORDS['PEAKET_ANALYTICS_AN_GRAFANA_READER_PASSWORD'],
    'an_rt_reader': PASSWORDS['PEAKET_ANALYTICS_AN_RT_READER_PASSWORD'],
    'an_audit_reader': PASSWORDS['PEAKET_ANALYTICS_AN_AUDIT_READER_PASSWORD'],
    'rt_writer': PASSWORDS['PEAKET_ANALYTICS_RT_WRITER_PASSWORD'],
    'trust_raw_writer': PASSWORDS['PEAKET_ANALYTICS_TRUST_RAW_WRITER_PASSWORD'],
    'bot_sample_writer': PASSWORDS['PEAKET_ANALYTICS_BOT_SAMPLE_WRITER_PASSWORD'],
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


# 봇 판정 표본 후보 원장 세 표(analytics/0004). 쓰는 사용자는 bot_sample_writer뿐이다(정본 docs/features/analytics.md §11, ADR-0406 결정 6).
# 행은 표가 받는 최소 칸이고, 시각은 지금이라 30일 TTL에 지워지지 않는다(넣은 행을 세어 '실제로 들어갔다'를 본다).
LEDGER_INSERTS = {
    'bot_sample_verdict': "INSERT INTO trust.bot_sample_verdict (event_id, event_key, queue_entry_id, occurred_at) "
                          "VALUES ('{e}', generateUUIDv4(), 'q-a-t27', now64(3))",
    'bot_sample_queue': "INSERT INTO trust.bot_sample_queue (event_id, queue_entry_id, entered_at) "
                        "VALUES ('{e}', 'q-a-t27', now64(3))",
    'bot_sample_review': "INSERT INTO trust.bot_sample_review (event_id, review_batch, applied_verdict, occurred_at, open_at, retain_until) "
                         "VALUES ('{e}', 'a-t27', 'PASS', now64(3), now64(3), now64(3) + INTERVAL 30 DAY)",
}
# trust_raw_writer의 권한은 이 한 줄이어야 한다(정본 §11 표 'trust.behavior_raw 쓰기만', ADR-0444 결정 2).
RAW_WRITER_GRANTS = [('INSERT', 'trust', 'behavior_raw', None, 0)]


def raw_insert(e: str) -> str:
    return f"INSERT INTO trust.behavior_raw (event_id, event_key, ts, received_at) VALUES ('{e}', generateUUIDv4(), now64(3), now64(3))"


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
        # 배포 차례(정본 §11 '층별 권한 파일', data/clickhouse/trust/README.md):
        # analytics/0001 → trust/0001(표) → trust/0002(trust_raw_writer 권한) → (dbt) → analytics/0002·0003, analytics/0004는 0001 뒤 아무 때나.
        # 0001은 표가 없어도 되는 권한만 준다.
        apply_sql(cls.ch, ANALYTICS / '0001_users.sql')
        # trust/0001은 운영 모양(ON CLUSTER·ReplicatedMergeTree)이라 statements()가 한 대짜리 모양으로 바꾼다(이전 실행기와 같은 규칙).
        apply_sql(cls.ch, TRUST / '0001_behavior_raw.sql')
        apply_sql(cls.ch, TRUST / '0002_trust_raw_grants.sql')
        # dbt가 만드는 표·뷰를 흉내 낸다(0002의 표 단위 GRANT가 성공하려면 있어야 한다).
        for t in SILVER_TABLES:
            cls.ch.command(f'CREATE TABLE IF NOT EXISTS silver.{t} (event_id String, source_loaded_at DateTime64(3), x UInt8) ENGINE = MergeTree ORDER BY event_id')
        cls.ch.command('CREATE TABLE IF NOT EXISTS bronze.brz_ref_seat_map (event_id String, seat_id String) ENGINE = MergeTree ORDER BY event_id')
        cls.ch.command('CREATE TABLE IF NOT EXISTS bronze.brz_order_event (event_id String, event_key UUID) ENGINE = MergeTree ORDER BY event_id')
        cls.ch.command('CREATE TABLE IF NOT EXISTS rt.sale_event (event_id String, event_key UUID) ENGINE = MergeTree ORDER BY event_id')
        cls.ch.command('CREATE TABLE IF NOT EXISTS gold.fct_event_summary (event_id String, run_id String) ENGINE = MergeTree ORDER BY event_id')
        cls.ch.command('CREATE TABLE IF NOT EXISTS gold.partner_sales_gold (event_id String, promoter_id String) ENGINE = MergeTree ORDER BY event_id')
        cls.ch.command('CREATE VIEW IF NOT EXISTS gold.mtr_event_report AS SELECT event_id FROM gold.fct_event_summary')
        apply_sql(cls.ch, ANALYTICS / '0002_reader_grants.sql')
        apply_sql(cls.ch, ANALYTICS / '0003_silver_access.sql')
        apply_sql(cls.ch, ANALYTICS / '0004_bot_sample_review.sql')
        # 옛 저장소에 남은 연구 사용자를 0005가 지우는지 본다(ADR-0666)
        cls.ch.command("CREATE USER an_forensic_reader IDENTIFIED WITH sha256_password BY 'old-Pa55word'")
        apply_sql(cls.ch, ANALYTICS / '0005_drop_forensic_reader.sql')

    @classmethod
    def tearDownClass(cls):
        if getattr(cls, 'container', ''):
            subprocess.run(['docker', 'rm', '-f', '-v', cls.container], check=False, capture_output=True, text=True)

    def client(self, name: str):
        return clickhouse_connect.get_client(host='127.0.0.1', port=self.port, username=name, password=USER_PASSWORDS[name])

    def grants_of(self, user: str):
        return [
            tuple(r) for r in self.ch.query(
                'SELECT access_type, database, table, column, is_partial_revoke FROM system.grants '
                'WHERE user_name = {u:String} ORDER BY access_type, database, table',
                parameters={'u': user},
            ).result_rows
        ]

    def count(self, table: str, e: str) -> int:
        return self.ch.query(f'SELECT count() FROM trust.{table} WHERE toString(event_id) = {{e:String}}', parameters={'e': e}).result_rows[0][0]

    def assert_raw_writer_narrow(self):
        """trust_raw_writer: 권한 한 줄, behavior_raw에는 실제로 들어가고, 원장 세 표는 권한 오류로 거절된다."""
        self.assertEqual(self.grants_of('trust_raw_writer'), RAW_WRITER_GRANTS)
        writer = self.client('trust_raw_writer')
        e = str(uuid.uuid4())
        writer.command(raw_insert(e))
        self.assertEqual(self.count('behavior_raw', e), 1)
        for table, sql in LEDGER_INSERTS.items():
            with self.subTest(table=table):
                self.assertTrue(denied(writer, sql.format(e=e)), f'trust_raw_writer가 trust.{table}에 넣었거나 권한 밖 오류가 났다')
                self.assertEqual(self.count(table, e), 0)

    def test_a_t27_1_raw_writer_behavior_raw_only(self):
        """A-T27 ① [ASVS v5.0.0-13.2.2] trust_raw_writer는 배포 차례 뒤 trust.behavior_raw에만 넣고 표본 원장 세 표에는 넣지 못한다."""
        self.assert_raw_writer_narrow()

    def test_a_t27_2_bot_sample_writer_no_behavior_raw(self):
        """A-T27 ② [ASVS v5.0.0-13.2.2] bot_sample_writer는 trust.behavior_raw에 넣지도 읽지도 못한다."""
        bs = self.client('bot_sample_writer')
        e = str(uuid.uuid4())
        # 같은 계정이 자기 원장 표에는 실제로 넣는다(로그인·연결이 살아 있어 아래 거절이 권한 때문임을 보인다).
        bs.command(LEDGER_INSERTS['bot_sample_review'].format(e=e))
        self.assertEqual(self.count('bot_sample_review', e), 1)
        self.assertTrue(denied(bs, raw_insert(e)))
        self.assertEqual(self.count('behavior_raw', e), 0)
        self.assertTrue(denied(bs, 'SELECT count() FROM trust.behavior_raw'))

    def test_a_t27_3_old_database_grant_narrowed_by_trust_0002(self):
        """A-T27 ③ [ASVS v5.0.0-13.2.2] 옛 데이터베이스 단위 권한이 남은 저장소도 trust/0002를 다시 적용하면 behavior_raw 한 줄로 좁혀진다."""
        # 끝나면(실패해도) ①과 같은 상태로 되돌려 다른 시험에 새지 않게 한다.
        self.addCleanup(apply_sql, self.ch, TRUST / '0002_trust_raw_grants.sql')
        self.addCleanup(self.ch.command, 'REVOKE INSERT ON trust.* FROM trust_raw_writer')
        # 옛 저장소 재현: 고치기 전 analytics/0001_users.sql이 주던 줄 그대로다(저장소 파일에서는 ADR-0444로 빠진다).
        self.ch.command('GRANT INSERT ON trust.* TO trust_raw_writer')
        writer = self.client('trust_raw_writer')
        e = str(uuid.uuid4())
        # 옛 상태가 정말 넓은지 먼저 본다: 원장 표에 실제로 들어간다.
        writer.command(LEDGER_INSERTS['bot_sample_review'].format(e=e))
        self.assertEqual(self.count('bot_sample_review', e), 1)
        # 배포가 trust/0002를 다시 적용한다. 두 번 돌려도 결과가 같아야 한다.
        apply_sql(self.ch, TRUST / '0002_trust_raw_grants.sql')
        apply_sql(self.ch, TRUST / '0002_trust_raw_grants.sql')
        self.assert_raw_writer_narrow()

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

        self.assertTrue(denied(at, 'SELECT count() FROM trust.behavior_raw'))

        rt = self.client('an_rt_reader')
        self.assertEqual(rt.query('SELECT count() FROM rt.sale_event').result_rows[0][0], 0)
        self.assertEqual(rt.query('SELECT count() FROM bronze.brz_ref_seat_map').result_rows[0][0], 0)
        self.assertTrue(denied(rt, 'SELECT count() FROM bronze.brz_order_event'))

        ranking = self.client('an_ranking_reader')
        self.assertTrue(denied(ranking, 'SELECT count() FROM gold.fct_event_summary'))

        trust = self.client('trust_raw_writer')
        self.assertTrue(denied(trust, 'SELECT count() FROM trust.behavior_raw'))
        trust.command(raw_insert(E))

    def test_adr0666_forensic_reader_is_gone(self):
        """ADR-0666 실버를 읽던 연구 사용자와 프로필이 남지 않는다."""
        self.assertEqual(self.ch.query("SELECT name FROM system.users WHERE name LIKE '%forensic%'").result_rows, [])
        self.assertEqual(self.ch.query("SELECT name FROM system.settings_profiles WHERE name LIKE '%forensic%'").result_rows, [])

    def test_ops210_2_silver_access_log(self):
        """OPS-210 ② 실버 조회 기록: 실버 표를 읽은 사용자·회차·쿼리 해시가 2년 표에 남고 점검자만 읽는다."""
        reader = self.client('an_transform')
        # ① 질의 글에 회차 ID가 든 리터럴
        reader.command(f"SELECT count() FROM silver.slv_queue_entry WHERE event_id = '{E}'")
        # ② log_comment에 회차 ID를 넣은 질의
        reader.command('SELECT count() FROM silver.slv_ticket', settings={'log_comment': f'event_id={E2}'})
        # ③ HTTP 매개변수 질의: 매개변수 값은 query_log Settings에 남지 않으므로 log_comment에 회차를 함께 넣는다.
        import urllib.request
        req = urllib.request.Request(
            f'http://127.0.0.1:{self.port}/?param_event_id={E2}&log_query_settings=1&log_comment=event_id%3D{E2}',
            data=b'SELECT count() FROM silver.slv_seat_change WHERE event_id = {event_id:String}',
            headers={'X-ClickHouse-User': 'an_transform', 'X-ClickHouse-Key': USER_PASSWORDS['an_transform']},
        )
        with urllib.request.urlopen(req, timeout=10) as res:
            self.assertEqual(res.status, 200)
        self.ch.command('SYSTEM FLUSH LOGS')
        time.sleep(1)
        rows = []
        for _ in range(20):
            rows = self.ch.query(
                "SELECT user, event_id, query_hash, tables FROM audit.silver_read WHERE user = 'an_transform' AND event_id != ''"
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
