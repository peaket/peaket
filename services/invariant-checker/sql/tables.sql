-- 검사 연결의 임시 표(pg_temp). 연결이 끝나면 사라져 검사 DB에 아무것도 남기지 않는다(openspec 변경 add-invariant-checker-and-pg-simulator 결정 1).
-- 원본 표의 칸은 src/tables.ts의 고정 목록과 같아야 한다. 형은 docs/data.md의 정본 형이다(금액은 bigint로 넓혀 받는다).
CREATE TEMP TABLE inv_params (as_of timestamptz NOT NULL, enqueue_within interval NOT NULL, issue_deadline interval NOT NULL);

CREATE TEMP TABLE purchase_order (id uuid, account_id uuid, event_id uuid, status text, amount bigint, created_at timestamptz);
CREATE TEMP TABLE order_event (order_id uuid, seq int, to_status text, occurred_at timestamptz, from_status text);
CREATE TEMP TABLE order_item (order_id uuid, line_no int, seat_id uuid, ticket_id uuid);
-- refund_amount: 빈 시험 표에서 NULL이 올 수 있어 nullable, P7 SQL이 coalesce로 합산한다
CREATE TEMP TABLE order_cancellation (id uuid, order_id uuid, ticket_id uuid, status text, refund_amount bigint);
CREATE TEMP TABLE seat_sale (event_id uuid, seat_id uuid, order_id uuid, status text);
CREATE TEMP TABLE purchase_quota (account_id uuid, event_id uuid, used int, limit_count int);
CREATE TEMP TABLE event_sale (event_id uuid, sellable_seats int);
CREATE TEMP TABLE ticket_issue_job (order_id uuid, event_id uuid, issue_due_at timestamptz, created_at timestamptz);
-- 매표소 판매(ADR-0648). 표가 없는 무대(v0)에서는 빈 채라 P3·P5의 매표소 조건이 아무 행도 바꾸지 않는다
CREATE TEMP TABLE walkup_sale (id uuid, status text, amount bigint, refund_amount bigint, refund_status text);
CREATE TEMP TABLE walkup_sale_item (sale_id uuid, seat_id uuid, ticket_id uuid);
-- 초대권(ADR-0712). 표가 없는 무대에서는 빈 채라 P5가 달라지지 않는다
CREATE TEMP TABLE invitation (id uuid, reservation_id uuid, status text, ticket_id uuid);

-- order_kind: 결제 원장의 주문 종류(TICKET·MERCH, payment-svc 0022). 칸 없이 넣은 행은 TICKET이다(P3·P4는 TICKET만, ADR-0299 결정 1)
-- P7은 TICKET만, P8은 DEPOSIT_CANCELED를 뺀 모든 order_kind를 본다. cancelled_amount는 결제 원장 누적 취소액, failure_category는 입금 전 취소 제외에 쓴다
CREATE TEMP TABLE payment (id uuid, order_id uuid, event_id uuid, pg text, amount bigint, status text, approved_at timestamptz, order_kind text NOT NULL DEFAULT 'TICKET', cancelled_amount bigint NOT NULL DEFAULT 0, failure_category text);
CREATE TEMP TABLE payment_event (payment_id uuid, seq bigint, type text, occurred_at timestamptz);
CREATE TEMP TABLE payment_cancel (id uuid, payment_id uuid, amount bigint, status text, canceled_at timestamptz);
CREATE TEMP TABLE settlement_statement (id uuid, kind text, event_id uuid, pg text, gross_amount bigint, refund_amount bigint, payout_amount bigint, revision int, excluded_payments jsonb, status text);
CREATE TEMP TABLE statement_source (statement_id uuid, source_id uuid, kind text, payment_id uuid, amount bigint);
CREATE TEMP TABLE payout (id uuid, statement_id uuid, amount bigint, status text);
CREATE TEMP TABLE partner_receivable (id uuid, amount bigint, remaining bigint);
CREATE TEMP TABLE receivable_movement (id uuid, receivable_id uuid, kind text, amount bigint);
CREATE TEMP TABLE reconciliation_run (id uuid, pg text, recon_date date, status text);

CREATE TEMP TABLE ticket (id uuid, event_id uuid, seat_id uuid, status text);

CREATE TEMP TABLE rec_queue_entry (event_id uuid, account_ref text, request_id text, result text, seq bigint, generation bigint, started_at timestamptz, ended_at timestamptz);
CREATE TEMP TABLE rec_queue_admit (event_id uuid, account_ref text, request_id text, result text, seq bigint, generation bigint, started_at timestamptz, ended_at timestamptz);
CREATE TEMP TABLE rec_queue_serving (event_id uuid, serving bigint, observed_at timestamptz);
CREATE TEMP TABLE rec_pg_charge (pg text, payment_ref text, order_ref text, amount bigint, status text, approved_at timestamptz, canceled_amount bigint);
