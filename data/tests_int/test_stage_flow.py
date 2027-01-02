"""단계별로 남은 수와 걸러낸 수, 분 흐름, 파트너 공연 결과의 데이터 시험(F-04-25 A-T28, F-07-17·19 A-T12, docs/features/analytics.md §8.2·§8.4).
답을 아는 회차를 실제 ClickHouse에 넣고 마감과 같은 dbt 빌드를 돌린다. 자기가 띄운 컨테이너만 지운다.

돌리기(data 폴더에서): PYTHONUTF8=1 .venv/Scripts/python -m unittest tests_int.test_stage_flow -v
"""
import json
import os
import subprocess
import time
import unittest
import uuid
from datetime import datetime, timedelta, timezone

import clickhouse_connect

from tests_int.test_dbt_models import DATA, DBT, IMAGE, PASSWORD, USER, free_port, make_assistant_owner, ms, named, statements

OPEN = datetime(2026, 8, 3, 11, 0, tzinfo=timezone.utc)
FULL, NO_HOLD = str(uuid.uuid4()), str(uuid.uuid4())
RUN, RUN_R3 = str(uuid.uuid4()), str(uuid.uuid4())
# 답: 산 사람 8명(그 가운데 봇 2명, 판정과 이어지지 않은 1명), 입장만 한 3명, 아홉 번 들어온 1명, 추가 검증에 떨어진 4명, 차례를 놓친 2명
BUYERS, BOT_BUYERS, LOOKERS, FAILED_CHALLENGE, MISSED_TURN = 8, 2, 3, 4, 2


class StageFlow(unittest.TestCase):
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
        cls.addClassCleanup(subprocess.run, ['docker', 'rm', '-f', '-v', cls.container], capture_output=True)
        end = time.time() + 120
        while cls.ch is None:
            try:
                cls.ch = clickhouse_connect.get_client(host='127.0.0.1', port=cls.port, username=USER, password=PASSWORD)
            except Exception:
                if time.time() > end:
                    raise
                time.sleep(0.5)
        make_assistant_owner(cls.ch)
        for f in sorted((DATA / 'clickhouse' / 'bronze').glob('*.sql')):
            for s in statements(f.read_text(encoding='utf-8')):
                cls.ch.command(s)
        for event in (FULL, NO_HOLD):
            cls.reference(event)
        cls.seed_full()
        cls.seed_without_holds()
        cls.dbt('seed', 'R2', RUN)
        cls.dbt('build', 'R2', RUN)
        cls.swap(RUN)

    @classmethod
    def dbt(cls, command: str, stage: str, run: str, **extra):
        env = {**os.environ, 'PYTHONUTF8': '1', 'PEAKET_ANALYTICS_CLICKHOUSE_HOST': '127.0.0.1', 'PEAKET_ANALYTICS_CLICKHOUSE_PORT': str(cls.port),
               'PEAKET_ANALYTICS_CLICKHOUSE_USER': USER, 'PEAKET_ANALYTICS_CLICKHOUSE_PASSWORD': PASSWORD}
        v = json.dumps({'run_id': run, 'stage': stage, 'reconciliation': {'seats': 0, 'sales_won': 0, 'funnel_ratio': 0.0}, **extra})
        r = subprocess.run([DBT, command, '--profiles-dir', '.', '--vars', v], cwd=DATA, env=env, capture_output=True, text=True, encoding='utf-8')
        if r.returncode != 0:
            raise AssertionError(f'dbt {command} 실패\n{r.stdout[-5000:]}\n{r.stderr[-2000:]}')

    @classmethod
    def swap(cls, run: str):
        for event in (FULL, NO_HOLD):
            cls.ch.insert('gold.current_run', [[event, run, datetime.now(timezone.utc)]], column_names=['event_id', 'run_id', 'switched_at'])

    # ---- 합성 브론즈 ----
    @classmethod
    def row(cls, table: str, record: str, event: str, at: datetime, payload: dict, key: str | None = None):
        cls.offset += 1
        cls.ch.insert(f'bronze.{table}', [[event, key or str(uuid.uuid4()), record, at, 'local-v1', 1, json.dumps({'eventId': event, **payload}), 't', 0, cls.offset, at]],
                      column_names=['event_id', 'event_key', 'record', 'occurred_at', 'key_version', 'schema_id', 'payload', 'kafka_topic', 'kafka_partition', 'kafka_offset', 'kafka_ts'])

    @classmethod
    def reference(cls, event: str):
        cls.ch.insert('bronze.brz_ref_event', [[event, 'prod-1', '흐름 공연', 'CONCERT', 'v-1', '피켓 아레나', OPEN + timedelta(days=20), OPEN, None, 40, '{}', '피켓 기획', 'SMALL']],
                      column_names=['event_id', 'production_id', 'production_name', 'genre', 'venue_id', 'venue_name', 'starts_at', 'open_at', 'sale_end_at', 'seat_count', 'sale_policy', 'promoter_name', 'size_grade'])
        cls.ch.insert('bronze.brz_ref_seat_map', [[event, 1, 'A', 'A구역', 'R', 'R석', 150_000, 40, 1, 40]],
                      column_names=['event_id', 'layout_version', 'section_id', 'section_name', 'tier_id', 'tier_name', 'price', 'seat_count', 'seat_index_from', 'seat_index_to'])

    @classmethod
    def verdict(cls, event: str, entry: str, category: str, source: str, at: datetime, **extra) -> str:
        key = str(uuid.uuid4())
        cls.row('brz_trust_verdict', 'TrustVerdict', event, at, {'queueEntryId': entry, 'category': category, 'action': 'ALLOW', 'source': source, 'shadow': False, **extra}, key=key)
        return key

    @classmethod
    def queue(cls, event: str, entry: str, person: str, at: datetime, admitted: datetime | None = None, removed: str | None = None):
        cls.row('brz_queue_entry', 'QueueEntryRecord', event, at, {
            'queueEntryId': entry, 'pid': person, 'number': 1, 'entryMode': 'AFTER_OPEN', 'enteredAt': ms(at), 'firstEtaSec': 60, 'turnAt': ms(admitted or at) if removed == 'NO_CONFIRM' or admitted else None,
            'admittedAt': ms(admitted) if admitted else None, 'admissionJti': f'jti-{entry}' if admitted else None, 'removedAt': ms(at) if removed else None, 'removeReason': removed, 'verifyRoute': 'DIRECT'})

    @classmethod
    def session(cls, event: str, entry: str, at: datetime, admission: str | None = None):
        cls.row('brz_purchase_session', 'PurchaseSessionStarted', event, at, {'purchaseSessionId': f's-{entry}', 'admissionJti': admission or f'jti-{entry}', 'startedAt': ms(at), 'maxStayUntil': ms(at)})

    @classmethod
    def hold(cls, event: str, entry: str, at: datetime, result: str, retry: int = 0):
        cls.row('brz_hold_attempt', 'HoldAttempt', event, at, {'purchaseSessionId': f's-{entry}', 'mode': 'PICK', 'tierId': 'R', 'sectionId': 'A', 'seatIds': [f'seat-{entry}'], 'result': result, 'retryNo': retry, 'latencyMs': 40, 'heldAt': ms(at) if result == 'HELD' else None})

    @classmethod
    def buy(cls, event: str, entry: str, at: datetime, paid: bool = True):
        item = [{'seatId': f'seat-{entry}', 'tierId': 'R', 'sectionId': 'A', 'price': 150_000}]
        base = {'orderId': f'o-{entry}', 'accountId': f'a-{entry}', 'amount': 150_000, 'items': item, 'seatIds': [f'seat-{entry}'], 'seatAssignment': 'PICK'}
        cls.row('brz_seat_event', 'SeatEvent', event, at, {'seatId': f'seat-{entry}', 'tierId': 'R', 'sectionId': 'A', 'type': 'HELD', 'holdId': f'h-{entry}'})
        cls.row('brz_order_event', 'OrderEvent', event, at + timedelta(seconds=10), {**base, 'type': 'CREATED', 'purchaseSessionId': f's-{entry}'})
        cls.row('brz_order_event', 'OrderEvent', event, at + timedelta(seconds=20), {**base, 'type': 'ACCEPTED'})
        if not paid:
            cls.row('brz_payment_event', 'PaymentEvent', event, at + timedelta(seconds=25), {'orderId': f'o-{entry}', 'pg': 'TOSS', 'type': 'FAILED', 'amount': 150_000, 'payMethodCategory': 'CARD', 'failureCategory': 'CARD_DECLINED', 'latencyMs': 800})
            return
        cls.row('brz_payment_event', 'PaymentEvent', event, at + timedelta(seconds=25), {'orderId': f'o-{entry}', 'pg': 'TOSS', 'type': 'APPROVED', 'amount': 150_000, 'payMethodCategory': 'CARD', 'latencyMs': 300})
        cls.row('brz_order_event', 'OrderEvent', event, at + timedelta(seconds=30), {**base, 'type': 'APPROVED'})
        cls.row('brz_order_event', 'OrderEvent', event, at + timedelta(seconds=32), {**base, 'type': 'CONFIRMED'})
        cls.row('brz_seat_event', 'SeatEvent', event, at + timedelta(seconds=32), {'seatId': f'seat-{entry}', 'tierId': 'R', 'sectionId': 'A', 'type': 'SOLD'})
        cls.row('brz_ticket_event', 'TicketEvent', event, at + timedelta(seconds=32), {'ticketId': f't-{entry}', 'orderId': f'o-{entry}', 'accountId': f'a-{entry}', 'type': 'ISSUED'})

    @classmethod
    def seed_full(cls):
        minute = lambda n: OPEN + timedelta(minutes=n)
        for n in range(BUYERS):
            entry, at = f'buy{n}', minute(2 + n * 3)
            cls.queue(FULL, entry, f'p-{entry}', at, admitted=at + timedelta(seconds=30))
            applied = cls.verdict(FULL, entry, 'PASS', 'REALTIME', at)
            # 그림자 판은 모두에게 돌고 첫 사람에게만 다른 판정을 낸다
            cls.verdict(FULL, entry, 'CHALLENGED' if n == 0 else 'PASS', 'REALTIME', at, shadow=True, pairedEventKey=applied)
            if n < BOT_BUYERS:
                cls.verdict(FULL, entry, 'LABELED_BOT', 'SAMPLE_REVIEW' if n == 0 else 'POST_LABEL', at + timedelta(days=2))
            started = at + timedelta(seconds=40)
            # 마지막 사람은 입장 토큰이 달라 판정과 이어지지 않는다
            cls.session(FULL, entry, started, admission='jti-other' if n == BUYERS - 1 else None)
            if n < 3:
                cls.hold(FULL, entry, started + timedelta(seconds=5), 'CONFLICT')
            cls.hold(FULL, entry, started + timedelta(seconds=20), 'HELD', retry=1 if n < 3 else 0)
            cls.buy(FULL, entry, started + timedelta(seconds=20))
        for n in range(LOOKERS):
            entry, at = f'look{n}', minute(4)
            cls.queue(FULL, entry, f'p-{entry}', at, admitted=at + timedelta(seconds=30))
            cls.verdict(FULL, entry, 'PASS', 'REALTIME', at)
            cls.session(FULL, entry, at + timedelta(seconds=40))
        # 첫 구경꾼은 1인 한도에 걸리고, 둘째는 좌석을 잡았지만 결제가 거절된다
        cls.hold(FULL, 'look0', minute(5), 'LIMIT')
        cls.hold(FULL, 'look1', minute(5), 'HELD')
        cls.buy(FULL, 'look1', minute(5), paid=False)
        # 한 사람이 아홉 번 들어왔다 나간다
        for n in range(9):
            cls.queue(FULL, f'again{n}', 'p-again', minute(1), removed='LEFT')
        for n in range(FAILED_CHALLENGE):
            entry = f'fail{n}'
            cls.queue(FULL, entry, f'p-{entry}', minute(3), removed='BLOCKED')
            cls.verdict(FULL, entry, 'CHALLENGED', 'REALTIME', minute(3))
            cls.verdict(FULL, entry, 'CHALLENGE_FAILED', 'REALTIME', minute(3) + timedelta(seconds=30))
        for n in range(MISSED_TURN):
            cls.queue(FULL, f'miss{n}', f'p-miss{n}', minute(70), removed='NO_CONFIRM')
        cls.ch.insert('bronze.brz_ops_command', [
            [FULL, 'cmd-1', 1, 'KILL_SWITCH', 'CREATED', 'commander', '', minute(9), '', 0], [FULL, 'cmd-1', 2, 'KILL_SWITCH', 'ACKED', 'SYSTEM', '', minute(9), 'ACKED', 0],
            [FULL, 'cmd-2', 1, 'ADMISSION_TARGET', 'CREATED', 'operator', '', minute(8), '', 0]],
            column_names=['event_id', 'command_id', 'seq', 'command_kind', 'type', 'actor_role', 'reason_code', 'occurred_at', 'result', 'dry_run'])
        # 이의 셋: 하나 인정, 하나 기각, 하나는 아직 열려 있다. 먼저 실린 줄(열림)은 다시 실린 줄에 진다
        # 실린 때는 지금에 가깝게 둔다. 브론즈는 실린 지 90일이 지난 줄을 지워, 오픈 때의 시각을 쓰면 시험이 읽기 전에 사라질 수 있다
        loaded = lambda n: datetime.now(timezone.utc) - timedelta(hours=1) + timedelta(seconds=n)
        case = ['event_id', 'case_id', 'kind', 'status', 'reason_code', 'opened_at', 'closed_at', 'outcome', 'loaded_at']
        cls.ch.insert('bronze.brz_ops_case', [[FULL, 'case-1', 'VERIFICATION_APPEAL', 'OPEN', '', minute(10), None, '', loaded(1)]], column_names=case)
        cls.ch.insert('bronze.brz_ops_case', [
            [FULL, 'case-1', 'VERIFICATION_APPEAL', 'RESOLVED', '', minute(10), minute(100), 'ACCEPTED', loaded(2)], [FULL, 'case-2', 'VERIFICATION_APPEAL', 'RESOLVED', '', minute(10), minute(100), 'REJECTED', loaded(2)],
            [FULL, 'case-3', 'VERIFICATION_APPEAL', 'OPEN', '', minute(10), None, '', loaded(2)],
            # 이의가 아닌 CS 건 둘. 뒤엣것은 다시 실려 한 번만 센다(ADR-0726)
            [FULL, 'case-4', 'INQUIRY', 'OPEN', 'ENTRY', minute(20), None, '', loaded(2)], [FULL, 'case-5', 'TICKET_NOT_ISSUED', 'OPEN', 'STOPPED', minute(21), None, '', loaded(2)],
            [FULL, 'case-5', 'TICKET_NOT_ISSUED', 'RESOLVED', 'STOPPED', minute(21), minute(60), '', loaded(3)]], column_names=case)
        # 좌석 잡기는 10,000건에 실패 2건(목표 99.95%가 허용하는 5건의 0.4), 대기열은 1,000건에 실패 3건(99.9%가 허용하는 1건의 3배). 먼저 실린 줄은 진다
        slo = ['event_id', 'journey', 'window_from', 'window_to', 'requests', 'errors', 'target', 'loaded_at']
        cls.ch.insert('bronze.brz_slo_snapshot', [
            [FULL, 'hold', minute(-10), minute(60), 10_000, 9_000, 0.9995, loaded(1)], [FULL, 'hold', minute(-10), minute(60), 10_000, 2, 0.9995, loaded(2)],
            [FULL, 'queue_entry', minute(-10), minute(60), 1_000, 3, 0.999, loaded(2)], [FULL, 'payment_confirm', minute(-10), minute(60), 0, 0, 0.9995, loaded(2)]], column_names=slo)

    @classmethod
    def seed_without_holds(cls):
        """좌석은 잡혔는데 홀드 시도 기록이 한 줄도 없는 회차"""
        at = OPEN + timedelta(minutes=2)
        cls.queue(NO_HOLD, 'x', 'p-x', at, admitted=at)
        cls.verdict(NO_HOLD, 'x', 'PASS', 'REALTIME', at)
        cls.session(NO_HOLD, 'x', at)
        cls.buy(NO_HOLD, 'x', at + timedelta(seconds=20))

    # ---- 읽기 ----
    def one(self, sql: str):
        rows = self.ch.query(sql).result_rows
        self.assertEqual(len(rows), 1, sql)
        return rows[0]

    def flow(self, event: str) -> dict:
        return {r[0]: (r[1], r[2]) for r in self.ch.query(f"SELECT line, n, source_ok FROM gold.mtr_stage_flow WHERE event_id = '{event}'").result_rows}

    def test_a_t28_1_stages_and_reasons(self):
        """A-T28 ① 단계 여섯과 걸러낸 까닭 여섯이 정답과 같고, 아홉 번 들어온 사람은 한 명이다."""
        people = BUYERS + LOOKERS + 1 + FAILED_CHALLENGE + MISSED_TURN
        self.assertEqual({k: v[0] for k, v in self.flow(FULL).items()}, {
            'ENTERED': people, 'ADMITTED': BUYERS + LOOKERS, 'FIRST_HOLD': BUYERS + 1, 'PAYMENT_ACCEPTED': BUYERS + 1, 'APPROVED': BUYERS, 'ISSUED': BUYERS,
            'CHALLENGE_FAILED': FAILED_CHALLENGE, 'TURN_MISSED': MISSED_TURN, 'SEAT_CONFLICT': 3, 'LIMIT_REJECTED': 1, 'PAYMENT_FAILED': 1, 'BOT_ORDER': BOT_BUYERS})
        seconds = self.one(f"SELECT seconds_sum, seconds_n FROM gold.mtr_stage_flow WHERE event_id = '{FULL}' AND line = 'APPROVED'")
        self.assertEqual(seconds, (30 * BUYERS, BUYERS))

    def test_a_t28_2_minutes_add_up(self):
        """A-T28 ② 분 흐름의 합이 회차 전체와 같고, 오픈 60분 뒤는 한 줄로 모인다."""
        rows = self.ch.query(f"SELECT open_minute, entries, admissions, approved FROM gold.mtr_minute_flow WHERE event_id = '{FULL}' ORDER BY open_minute").result_rows
        self.assertEqual([sum(r[i] for r in rows) for i in (1, 2, 3)], [BUYERS + LOOKERS + 9 + FAILED_CHALLENGE + MISSED_TURN, BUYERS + LOOKERS, BUYERS])
        self.assertEqual(rows[-1][:2], (61, MISSED_TURN))

    def test_a_t28_3_bot_orders_and_unlinked(self):
        """A-T28 ③ 이어지지 않은 세션은 '모름'이고 그 수가 데이터 품질에 나온다. 봇이 산 주문은 근거마다 F6에 있다."""
        self.assertEqual(self.one(f"SELECT status, failed_count FROM gold.mtr_data_quality WHERE event_id = '{FULL}' AND check_name = 'bot_link'"), ('WARN', 1))
        self.assertEqual(self.one(f"SELECT sum(admitted) FROM gold.fct_funnel_cohort WHERE event_id = '{FULL}' AND run_id = '{RUN}' AND bot_class = 'UNKNOWN'")[0], 1)
        self.assertEqual(self.one(f"SELECT sum(orders) FROM gold.fct_bot_outcome WHERE event_id = '{FULL}' AND run_id = '{RUN}' AND basis = 'POST_LABEL'")[0], 1)
        bot = {r[0]: r[1:] for r in self.one(f"SELECT bot FROM gold.mtr_event_report WHERE event_id = '{FULL}'")[0]}
        self.assertEqual({k: bot[k] for k in ['BOT_SAMPLED', 'POST_LABEL_BOT', 'SHADOW_COMPARED', 'SHADOW_DISAGREED']}, {'BOT_SAMPLED': (1, 1), 'POST_LABEL_BOT': (1, 1), 'SHADOW_COMPARED': (BUYERS, 1), 'SHADOW_DISAGREED': (1, 1)})

    def test_a_t28_4_missing_source_is_not_zero(self):
        """A-T28 ④ 홀드 시도 원천이 없으면 0이 아니라 source_ok 거짓이다. 정말 없는 일은 0이다."""
        flow = self.flow(NO_HOLD)
        self.assertEqual((flow['FIRST_HOLD'], flow['SEAT_CONFLICT'], flow['LIMIT_REJECTED']), ((None, 0), (None, 0), (None, 0)))
        self.assertEqual((flow['APPROVED'], flow['PAYMENT_FAILED'], flow['CHALLENGE_FAILED']), ((1, 1), (0, 1), (0, 1)))

    def test_a_t28_5_small_challenge_minutes_are_hidden(self):
        """A-T28 ⑤ 추가 검증이 1~4건인 분은 수를 비운다."""
        self.assertEqual(self.one(f"SELECT challenged, challenged_hidden FROM gold.mtr_minute_flow WHERE event_id = '{FULL}' AND open_minute = 3"), (None, 1))
        self.assertEqual(self.one(f"SELECT challenged, challenged_hidden FROM gold.mtr_minute_flow WHERE event_id = '{FULL}' AND open_minute = 1"), (0, 0))

    def test_a_t28_6_commands_and_appeals(self):
        """A-T28 ⑥ 명령은 종류마다 한 번 세고, 이의 인용률은 결론이 난 이의로 센다(가장 늦게 실린 줄, ADR-0703)."""
        value = lambda metric, dim='': self.one(f"SELECT value FROM gold.mtr_event_metric WHERE event_id = '{FULL}' AND metric = '{metric}' AND dim = '{dim}'")[0]
        self.assertEqual((value('ops_commands'), value('ops_commands', 'KILL_SWITCH')), (2, 1))
        self.assertEqual(value('appeal_upheld_rate'), 0.5)
        self.assertEqual(value('bot_order_share_low'), BOT_BUYERS / BUYERS)

    def test_a_t28_9_cs_cases_and_stage_targets(self):
        """A-T28 ⑨ CS 건은 종류마다 한 번 세고, 단계별 목표는 쓴 몫이 가장 큰 단계가 회차 값이다. 실리지 않은 회차와 요청이 없던 단계는 0이 아니라 모르는 값이다(ADR-0726)."""
        rows = lambda event: {(m, d): v for m, d, v in self.ch.query(f"SELECT metric, dim, value FROM gold.mtr_event_metric WHERE event_id = '{event}' AND metric IN ('cs_count', 'slo_good_rate', 'error_budget_used')").result_rows}
        full = rows(FULL)
        self.assertEqual({k: full[k] for k in full if k[0] == 'cs_count'}, {('cs_count', ''): 5, ('cs_count', 'VERIFICATION_APPEAL'): 3, ('cs_count', 'INQUIRY'): 1, ('cs_count', 'TICKET_NOT_ISSUED'): 1})
        self.assertEqual({k[1] for k in full if k[0] == 'error_budget_used'}, {'', 'hold', 'queue_entry'})
        for key, want in {('slo_good_rate', ''): 10_995 / 11_000, ('slo_good_rate', 'hold'): 0.9998, ('error_budget_used', 'hold'): 0.4, ('error_budget_used', 'queue_entry'): 3, ('error_budget_used', ''): 3}.items():
            self.assertAlmostEqual(full[key], want, places=6, msg=str(key))
        self.assertEqual(rows(NO_HOLD), {('cs_count', ''): None, ('slo_good_rate', ''): None, ('error_budget_used', ''): None})

    def test_a_t28_4b_ops_records_not_loaded_is_not_zero(self):
        """A-T28 ④ 운영 기록이 한 줄도 실리지 않은 회차의 명령 수와 이의 수는 0이 아니라 모르는 값이다(ADR-0703 결정 2)."""
        bot = {r[0]: r[1:] for r in self.one(f"SELECT bot FROM gold.mtr_event_report WHERE event_id = '{NO_HOLD}'")[0]}
        self.assertEqual([bot[k] for k in ['APPEAL_OPENED', 'APPEAL_DECIDED', 'APPEAL_UPHELD']], [(0, 0)] * 3)
        self.assertEqual(self.one(f"SELECT value, source_ok FROM gold.mtr_event_metric WHERE event_id = '{NO_HOLD}' AND metric = 'ops_commands' AND dim = ''"), (None, 0))
        bot = {r[0]: r[1:] for r in self.one(f"SELECT bot FROM gold.mtr_event_report WHERE event_id = '{FULL}'")[0]}
        self.assertEqual(bot['APPEAL_OPENED'][1], 1)

    def test_a_t12_open_result_then_final(self):
        """A-T12 ①③④ R2까지는 오픈 결과, R3 뒤에는 최종 결과다. 원한 사람은 사람 수이고, 5석 미만의 칸은 옆 칸과 합친다."""
        read = lambda: self.one(f"SELECT edition, quality_ok, seat_count, stages, tier_pace FROM gold.partner_sales_gold WHERE event_id = '{FULL}'")
        edition, quality_ok, seat_count, stages, pace = read()
        self.assertEqual((edition, quality_ok, seat_count), ('OPEN', 1, 40))
        wanted = BUYERS + LOOKERS + 1 + MISSED_TURN
        self.assertEqual([(s[1], s[2]) for s in stages], [('WANTED', wanted), ('ADMITTED', BUYERS + LOOKERS), ('FIRST_HOLD', BUYERS + 1), ('PAYMENT_ACCEPTED', BUYERS + 1), ('ISSUED', BUYERS)])
        # 10분 칸마다 3·3·2석이 팔렸다: 5석이 넘는 20분에 첫 점, 남은 2석은 그 점에 합쳐 30분 8석
        self.assertEqual(pace, [('R', [(30, BUYERS)])])
        self.dbt('build', 'R3', RUN_R3, onsale_run=RUN)
        self.swap(RUN_R3)
        self.assertEqual(read()[0], 'FINAL')
        self.assertEqual(self.flow(FULL)['BOT_ORDER'], (BOT_BUYERS, 1), 'R2에서 얼린 수가 R3 판에 그대로 있어야 한다')


if __name__ == '__main__':
    unittest.main()
