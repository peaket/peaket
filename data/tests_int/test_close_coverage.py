"""마감 커버리지·사건 짝·값 범위 끝까지 시험(docs/features/analytics.md §7, A-T17, asvs analytics 1.4.2·2.2.3, CLEANUP-ops-4).

test_close_runner의 무대(실제 ClickHouse + dbt + 빌드한 마감 실행기)를 그대로 쓴다. 자기가 띄운 컨테이너만 지운다.

돌리기(data 폴더에서, Docker 잠금을 잡은 뒤, 먼저 `pnpm --filter @peaket/close-runner build`):
  PYTHONUTF8=1 .venv/Scripts/python -m unittest tests_int.test_close_coverage -v
"""
import json
import unittest
import uuid
from datetime import datetime, timedelta
from pathlib import Path

from tests_int import test_close_runner as stage

KST = stage.KST
OPEN = datetime(2026, 9, 7, 11, 0, tzinfo=KST)
AFTER = OPEN + timedelta(minutes=100)  # R0(오픈 + 90분)가 지난 때


class CloseCoverage(stage.CloseRunner):
    test_long_sale_through_r3_and_statement_mismatch = None

    @classmethod
    def write_refs(cls):
        for d in ('ref-event', 'ref-seat-map'):
            (Path(cls.intake) / d).mkdir()

    def event(self) -> str:
        """회차 하나. 앞 시험의 회차는 기준 자료를 지워 이 바퀴의 할 일에서 뺀다"""
        for t in ('brz_ref_event', 'brz_ref_seat_map'):
            self.ch.command(f'TRUNCATE TABLE bronze.{t}')
        self.ch.command('DROP TABLE IF EXISTS gold.dim_event')
        e = str(uuid.uuid4())
        self.ch.insert('bronze.brz_ref_event', [[e, 'prod', '합성 공연', 'CONCERT', 'v-1', '피켓 홀', OPEN + timedelta(days=30), OPEN, None, 10, '{}', '피켓 기획', 'SMALL']],
                       column_names=['event_id', 'production_id', 'production_name', 'genre', 'venue_id', 'venue_name', 'starts_at', 'open_at', 'sale_end_at', 'seat_count', 'sale_policy', 'promoter_name', 'size_grade'])
        self.ch.insert('bronze.brz_ref_seat_map', [[e, 1, 'S', 'S구역', 'S', 100_000, 10, 1, 10]],
                       column_names=['event_id', 'layout_version', 'section_id', 'section_name', 'tier_id', 'price', 'seat_count', 'seat_index_from', 'seat_index_to'])
        return e

    def close(self) -> tuple[int, dict]:
        code, lines = self.run_once(AFTER)
        runs = [l for l in lines if l.get('kind') == 'close-run']
        self.assertEqual(len(runs), 1, lines)
        return code, runs[0]

    def switched(self, e: str) -> int:
        return self.q(f"SELECT count() FROM gold.current_run WHERE event_id = '{e}'")[0][0] if self.q("EXISTS TABLE gold.current_run")[0][0] else 0

    def test_1_gap_holds_until_reloaded(self):
        """A-T17 적재 작업자가 중간 묶음 하나를 빠뜨리면 끝 위치가 같아도 마감을 보류하고, 그 구간을 다시 실으면 다음 실행이 마감한다"""
        e = self.event()
        self.sale(e, OPEN + timedelta(minutes=5), 'o1', 'S-1', 'TOSS')
        first = type(self).offset
        # 오류 주입: 위치 셋(판매 하나)을 싣지 않고 넘어간다
        type(self).offset += 3
        self.sale(e, OPEN + timedelta(minutes=9), 'o3', 'S-3', 'TOSS')
        last = type(self).offset

        code, run = self.close()
        self.assertEqual((code, run['result']), (1, 'FAILED'))
        self.assertIn('마감 보류', run['detail'])
        self.assertIn(f't/0 {first + 1}~{first + 3}', run['detail'])
        self.assertEqual(self.switched(e), 0)
        self.assertEqual(self.q(f"SELECT result FROM gold.close_run_log WHERE event_id = '{e}'"), [('FAILED',)])

        # 다시 적재: 하나는 거절됐어도 위치가 남으면 빈 구간이 아니다
        type(self).offset = first
        self.sale(e, OPEN + timedelta(minutes=7), 'o2', 'S-2', 'TOSS')
        type(self).offset = last
        self.ch.command(f'ALTER TABLE bronze.brz_offset DELETE WHERE offset = {first + 2} SETTINGS mutations_sync = 2')
        self.assertEqual(self.close()[1]['result'], 'FAILED')
        self.positions([first + 2], outcome='REJECTED')
        code, run = self.close()
        self.assertEqual((code, run['result']), (0, 'DONE'), run)
        self.assertEqual(self.q(f"SELECT sold_seats FROM gold.fct_event_summary WHERE event_id = '{e}'"), [(3,)])

    def test_1b_gap_past_retention_closes_with_failure(self):
        """A-T17 뒤 위치가 실린 지 7일이 지나 채울 수 없는 구간이면 마감하고, 리포트에 빠진 구간을 실패로 적고 판매 지표 판정을 보류한다. 7일이 안 지났으면 계속 보류한다"""
        e = self.event()
        self.sale(e, OPEN + timedelta(minutes=5), 'o1', 'S-1', 'TOSS')
        first = type(self).offset
        type(self).offset += 3
        self.sale(e, OPEN + timedelta(minutes=9), 'o3', 'S-3', 'TOSS')
        age = lambda d: self.ch.command(f'ALTER TABLE bronze.brz_offset UPDATE loaded_at = now64(3) - INTERVAL {d} WHERE offset > {first} SETTINGS mutations_sync = 2')
        age('167 HOUR')
        self.assertEqual(self.close()[1]['result'], 'FAILED')
        age('169 HOUR')
        code, run = self.close()
        self.assertEqual((code, run['result']), (0, 'DONE'), run)
        lost = f't/0 {first + 1}~{first + 3}'
        self.assertIn(lost, run['detail'])
        rows = self.q(f"SELECT status, failed_count, detail, has(affects, 'sales_amount') FROM gold.mtr_data_quality WHERE event_id = '{e}' AND check_name = 'coverage'")
        self.assertEqual(rows, [('FAIL', 1, f'채울 수 없는 빈 구간 1개: {lost}', 1)])
        self.assertEqual(self.q(f"SELECT quality_coverage_ok, quality_coverage_detail FROM gold.mtr_event_report WHERE event_id = '{e}'"), [(0, f'채울 수 없는 빈 구간 1개: {lost}')])
        # 판정을 보류할 지표 목록에 판매 지표가 있다
        self.assertEqual(self.q(f"SELECT has(quality_failed_metrics, 'sale_rate_60m') FROM gold.mtr_event_report WHERE event_id = '{e}'"), [(1,)])

    def test_2_event_combo_is_reported(self):
        """[ASVS v5.0.0-2.2.3] 승인 없는 확정 주문, 주문 없는 판매 좌석, 확정 주문 없는 발권의 수가 리포트 데이터 품질에 남고 마감은 막지 않는다"""
        e = self.event()
        at = OPEN + timedelta(minutes=5)
        self.sale(e, at, 'ok', 'S-1', 'TOSS')
        self.rows('brz_ticket_event', 'TicketEvent', [(e, at, {'ticketId': 't-ok', 'orderId': 'ok', 'type': 'ISSUED'}), (e, at, {'ticketId': 't-bad', 'orderId': 'ghost', 'type': 'ISSUED'})])
        self.rows('brz_order_event', 'OrderEvent', [(e, at, {'orderId': 'unpaid', 'type': 'CONFIRMED', 'amount': 100_000, 'items': [{'seatId': 'S-2', 'tierId': 'S', 'sectionId': 'S', 'price': 100_000}], 'firstInStage': True}),
                                                    (e, at, {'orderId': 'free', 'type': 'CONFIRMED', 'amount': 0, 'items': [], 'firstInStage': True})])
        self.rows('brz_seat_event', 'SeatEvent', [(e, at, {'seatId': 'S-9', 'tierId': 'S', 'sectionId': 'S', 'type': 'SOLD'})])
        self.assertEqual(self.close()[1]['result'], 'DONE')
        self.assertEqual(self.q(f"SELECT status, failed_count, detail, affects FROM gold.mtr_data_quality WHERE event_id = '{e}' AND check_name = 'event_combo'"),
                         [('WARN', 3, '승인 없는 확정 주문 1, 주문 없는 판매 좌석 1, 확정 주문 없는 발권 1', [])])

    def test_3_negative_amount_fails_the_build(self):
        """[ASVS v5.0.0-1.4.2] 음수 금액이 섞이면 빌드가 실패하고 판을 바꾸지 않는다"""
        e = self.event()
        at = OPEN + timedelta(minutes=5)
        self.sale(e, at, 'ok', 'S-1', 'TOSS')
        self.rows('brz_payment_event', 'PaymentEvent', [(e, at, {'orderId': 'ok', 'pg': 'TOSS', 'type': 'PARTIAL_CANCELED', 'amount': -1, 'payMethodCategory': 'CARD'})])
        code, run = self.close()
        self.assertEqual((code, run['result']), (1, 'FAILED'))
        self.assertIn('value_range', run['detail'] + json.dumps(run))
        self.assertEqual(self.switched(e), 0)


if __name__ == '__main__':
    unittest.main()
