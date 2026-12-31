"""수요 예측 비율 원천 통합 시험(ADR-0078 결정 1, ADR-0416, docs/features/analytics.md §3.2·§6.3, C-T43 ⑪·A-T25 ⑦).

실제 ClickHouse 컨테이너에 브론즈 표를 만들고 회차 여럿의 기준 자료·대기 기록(QueueEntryRecord)·ops-svc 수요 예측 줄(brz_ops_forecast)을 넣은 뒤
dbt build → 현재 판 바꾸기로 골드 fct_demand_forecast와 뷰 gold.mtr_demand_ratio를 본다. 그다음 ops-svc 읽기 어댑터의 고정 SQL
(services/ops-svc/.../clickhouse-demand-ratio.ts DEMAND_RATIO_SQL)을 그 파일에서 그대로 꺼내 같은 매개변수로 돌려, ops가 읽는 꼴이
뷰와 맞는지(이 회차 빼기·0.5~2배)를 확인한다. 자기가 띄운 컨테이너 ID만 지운다.

돌리기(data 폴더에서, Docker 잠금을 잡은 뒤):  PYTHONUTF8=1 .venv/Scripts/python -m unittest tests_int.test_demand_ratio -v
"""
import json
import os
import re
import subprocess
import time
import unittest
import uuid
from datetime import datetime, timedelta, timezone

import clickhouse_connect

from tests_int.test_dbt_models import DATA, DBT, IMAGE, PASSWORD, USER, free_port, make_assistant_owner, ms, statements

OPS_SQL_FILE = DATA.parent / 'services' / 'ops-svc' / 'src' / 'modules' / 'demand-forecast' / 'adapters' / 'clickhouse-demand-ratio.ts'
NOW = datetime.now(timezone.utc).replace(microsecond=0)
OPEN = NOW - timedelta(days=30)
# 지난 회차 다섯: (T-30분 구독 수, 진입한 사람 수). P1은 한 사람이 두 번 진입(중복 빼기)
PAST = {str(uuid.uuid4()): (100, 250), str(uuid.uuid4()): (150, 300), str(uuid.uuid4()): (200, 100), str(uuid.uuid4()): (40, 80), str(uuid.uuid4()): (300, 900)}
P1 = next(iter(PAST))
OLD = str(uuid.uuid4())        # 오픈이 3년 전 → 뷰에서 빠진다
NO_T30 = str(uuid.uuid4())     # 화면 조회 줄만 있고 T-30분 줄이 없다 → 골드 행 없음
ZERO = str(uuid.uuid4())       # T-30분 구독 수 0 → 뷰에서 빠진다
TARGET = str(uuid.uuid4())     # 지금 예측하는 회차(자기 자신은 읽지 않는다)
ALL = [*PAST, OLD, NO_T30, ZERO, TARGET]
RUN1 = str(uuid.uuid4())
COLS = ['event_id', 'event_key', 'record', 'occurred_at', 'key_version', 'schema_id', 'payload', 'kafka_topic', 'kafka_partition', 'kafka_offset', 'kafka_ts']
FCOLS = ['event_id', 'computed_at', 'basis', 'subscriptions', 'ratio_median', 'ratio_upper', 'past_rounds', 'expected_median', 'expected_upper', 'proposed_tier']


def ops_sql() -> str:
    """ops-svc 어댑터의 고정 SQL(템플릿 글의 ${DEMAND_RATIO_MAX_ROWS}만 상수로 바꾼다)"""
    src = OPS_SQL_FILE.read_text(encoding='utf-8')
    body = re.search(r'export const DEMAND_RATIO_SQL = `(.*?)`;', src, re.S).group(1)
    rows = re.search(r'export const DEMAND_RATIO_MAX_ROWS = ([0-9_]+);', src).group(1).replace('_', '')
    return body.replace('${DEMAND_RATIO_MAX_ROWS}', rows).replace('FORMAT JSON', '').strip()


class DemandRatio(unittest.TestCase):
    container: str
    ch = None
    offset = 0

    @classmethod
    def setUpClass(cls):
        cls.port = free_port()
        cls.container = subprocess.check_output([
            'docker', 'run', '-d', '-e', f'CLICKHOUSE_USER={USER}', '-e', f'CLICKHOUSE_PASSWORD={PASSWORD}', '-e', 'CLICKHOUSE_DEFAULT_ACCESS_MANAGEMENT=1',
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
        cls.seed()

    @classmethod
    def tearDownClass(cls):
        subprocess.run(['docker', 'rm', '-f', '-v', cls.container], capture_output=True)

    @classmethod
    def event(cls, e: str, open_at: datetime):
        cls.ch.insert('bronze.brz_ref_event', [[e, 'prod-' + e[:4], '합성 공연', 'CONCERT', 'v-1', '피켓 아레나', open_at + timedelta(days=30), open_at, None, 100, '{}', '피켓 기획', 'SMALL']],
                      column_names=['event_id', 'production_id', 'production_name', 'genre', 'venue_id', 'venue_name', 'starts_at', 'open_at', 'sale_end_at', 'seat_count', 'sale_policy', 'promoter_name', 'size_grade'])

    @classmethod
    def entries(cls, e: str, open_at: datetime, people: int, repeat_first: bool = False):
        out = []
        pids = [f'{e[:8]}-p{i}' for i in range(people)] + ([f'{e[:8]}-p0'] if repeat_first else [])
        for i, pid in enumerate(pids):
            cls.offset += 1
            at = open_at + timedelta(seconds=i % 600)
            payload = {'eventId': e, 'queueEntryId': f'{e[:8]}-q{i}', 'pid': pid, 'number': i + 1, 'entryMode': 'ONLINE', 'enteredAt': ms(at), 'removedAt': ms(at + timedelta(minutes=20)), 'removeReason': 'NO_CONFIRM'}
            out.append([e, str(uuid.uuid4()), 'QueueEntryRecord', at, 'local-v1', 1, json.dumps(payload), 'telemetry.queue', 0, cls.offset, at])
        cls.ch.insert('bronze.brz_queue_entry', out, column_names=COLS)

    @classmethod
    def forecast(cls, e: str, open_at: datetime, basis: str, subs: int, at: datetime | None = None):
        cls.ch.insert('bronze.brz_ops_forecast', [[e, at or (open_at - timedelta(minutes=30)), basis, subs, 2.0, 3.0, 0, subs * 2, subs * 3, 'SMALL']], column_names=FCOLS)

    @classmethod
    def seed(cls):
        for i, (e, (subs, people)) in enumerate(PAST.items()):
            open_at = OPEN + timedelta(days=i)
            cls.event(e, open_at)
            cls.forecast(e, open_at, 'SALE_REVIEW', subs * 9, at=open_at - timedelta(days=7))  # 화면 조회 줄은 쓰지 않는다
            cls.forecast(e, open_at, 'T_MINUS_30', subs)
            cls.entries(e, open_at, people, repeat_first=(e == P1))
        # 같은 T-30분 줄이 두 번 실려도(파일 다시 쓰기) 한 줄로 센다
        cls.forecast(P1, OPEN, 'T_MINUS_30', PAST[P1][0])
        old_open = NOW - timedelta(days=3 * 365)
        cls.event(OLD, old_open)
        cls.forecast(OLD, old_open, 'T_MINUS_30', 120)
        cls.entries(OLD, old_open, 200)
        cls.event(NO_T30, OPEN)
        cls.forecast(NO_T30, OPEN, 'SALE_REVIEW', 120, at=OPEN - timedelta(days=3))
        cls.entries(NO_T30, OPEN, 200)
        cls.event(ZERO, OPEN)
        cls.forecast(ZERO, OPEN, 'T_MINUS_30', 0)
        cls.entries(ZERO, OPEN, 50)
        cls.event(TARGET, OPEN + timedelta(days=10))
        cls.forecast(TARGET, OPEN + timedelta(days=10), 'T_MINUS_30', 100)
        cls.entries(TARGET, OPEN + timedelta(days=10), 10)

    def dbt(self, *args: str, run_id: str, stage: str = 'R1'):
        env = {**os.environ, 'PYTHONUTF8': '1', 'PEAKET_ANALYTICS_CLICKHOUSE_HOST': '127.0.0.1', 'PEAKET_ANALYTICS_CLICKHOUSE_PORT': str(self.port),
               'PEAKET_ANALYTICS_CLICKHOUSE_USER': USER, 'PEAKET_ANALYTICS_CLICKHOUSE_PASSWORD': PASSWORD}
        v = json.dumps({'event_id': None, 'run_id': run_id, 'stage': stage})
        r = subprocess.run([DBT, *args, '--profiles-dir', '.', '--vars', v], cwd=DATA, env=env, capture_output=True, text=True, encoding='utf-8')
        if r.returncode != 0:
            raise AssertionError(f'dbt {" ".join(args)} 실패\n{r.stdout[-6000:]}\n{r.stderr[-2000:]}')

    def q(self, sql: str, parameters: dict | None = None):
        return self.ch.query(sql, parameters=parameters).result_rows

    def test_1_gold_view_and_ops_read(self):
        self.dbt('seed', run_id=RUN1)
        self.dbt('build', run_id=RUN1)
        self.ch.insert('gold.current_run', [[e, RUN1, datetime.now(timezone.utc)] for e in ALL], column_names=['event_id', 'run_id', 'switched_at'])

        # A-T25 ⑦ 골드: T-30분 줄이 있는 회차만, 구독 수는 T-30분 값(화면 조회 줄이 아님), 진입은 사람 가명 중복을 뺀 수
        fct = {e: (s, n) for e, s, n in self.q('SELECT event_id, subscribers_30m, entrants FROM gold.fct_demand_forecast WHERE run_id = %(r)s', {'r': RUN1})}
        # 3년 전 회차(OLD)는 골드 TTL(오픈 + 2년)에 걸려 병합 때 지워질 수 있어 골드 비교에서 뺀다(뷰는 오픈 시각으로 다시 거른다)
        fct.pop(OLD, None)
        self.assertEqual(fct, {**{e: v for e, v in PAST.items()}, ZERO: (0, 50), TARGET: (100, 10)})
        self.assertNotIn(NO_T30, fct)

        # 뷰: 최근 2년·구독 수 > 0·현재 판만. 3년 전 회차와 구독 0 회차는 빠진다
        view = {e: (s, n) for e, s, n in self.q('SELECT event_id, subscribers_30m, entrants FROM gold.mtr_demand_ratio')}
        self.assertEqual(view, {**{e: v for e, v in PAST.items()}, TARGET: (100, 10)})
        self.assertEqual(self.q('SELECT count() FROM system.columns WHERE database = %(d)s AND table = %(t)s', {'d': 'gold', 't': 'mtr_demand_ratio'})[0][0], 4)

        # C-T43 ⑪ ops-svc 어댑터 SQL 그대로: 구독 100명 회차의 0.5~2배(50~200), 자기 회차(TARGET) 빼기 → P(100)·P(150)·P(200), 40·300은 범위 밖
        rows = self.q(ops_sql(), {'event_id': TARGET, 'low': 50, 'high': 200})
        self.assertEqual(sorted(rows), [(100, 250), (150, 300), (200, 100)])

        # 지표 31(현재 판 지표 뷰): P1은 진입 250 ÷ 예측 중앙 200 = 1.25, ÷ 상단 300, 상단을 넘지 않음
        mv = {(m, d): (v, ok) for m, d, v, ok in self.q('SELECT metric, dim, value, source_ok FROM gold.mtr_event_metric WHERE event_id = %(e)s AND metric = %(m)s', {'e': P1, 'm': 'demand_forecast_error'})}
        self.assertEqual(mv[('demand_forecast_error', 'median')], (1.25, 1))
        self.assertAlmostEqual(mv[('demand_forecast_error', 'upper')][0], 250 / 300, places=9)
        self.assertEqual(mv[('demand_forecast_error', 'over_upper')], (0.0, 1))
        # 구독 0명 회차는 예측 0명이라 비율은 값이 없고 상단을 넘었다(1). T-30분 예측이 없는 회차는 source_ok 0
        zero = {d: (v, ok) for d, v, ok in self.q('SELECT dim, value, source_ok FROM gold.mtr_event_metric WHERE event_id = %(e)s AND metric = %(m)s', {'e': ZERO, 'm': 'demand_forecast_error'})}
        self.assertEqual(zero, {'median': (None, 1), 'upper': (None, 1), 'over_upper': (1.0, 1)})
        no = {d: ok for d, _, ok in self.q('SELECT dim, value, source_ok FROM gold.mtr_event_metric WHERE event_id = %(e)s AND metric = %(m)s', {'e': NO_T30, 'm': 'demand_forecast_error'})}
        self.assertEqual(no, {'median': 0, 'upper': 0, 'over_upper': 0})
        print(f'[ADR-0416] 골드 {len(fct)}회차, 뷰 {len(view)}회차, ops 읽기 {sorted(rows)}')


if __name__ == '__main__':
    unittest.main()
