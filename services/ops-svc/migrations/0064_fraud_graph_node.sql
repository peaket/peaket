-- peaket:no-transaction
-- F-04-15-graph-source(SCR-071, LCH-310): 연결 그래프 노드 ID 대응표 docs/data.md fraud_graph_node.
-- 정본: docs/data.md fraud_graph_node, docs/features/forensic-replay.md §6.7.8, docs/api/openapi.yaml FraudCaseGraph, ADR-0171.
-- 점 ID는 무작위 UUIDv4이고 값에서 계산하지 않는다. 같은 사건·같은 값(IP는 대표 요청)은 한 행만 남는다.
-- IP는 가린 값을 저장하지 않으므로 ref_value가 비고 대표 요청 ID가 필수이며, 그 밖은 값이 있고 요청 ID가 없다.
-- 사건을 지우면 그 사건의 점만 CASCADE로 함께 지운다.
CREATE TABLE IF NOT EXISTS fraud_graph_node (
  case_id uuid NOT NULL REFERENCES fraud_case (id) ON DELETE CASCADE,
  node_id uuid NOT NULL,
  kind text NOT NULL,
  ref_value text NOT NULL DEFAULT '',
  source_request_id text,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (case_id, node_id),
  CONSTRAINT fraud_graph_node_kind_check CHECK (kind IN ('ACCOUNT', 'DEVICE', 'PAYMENT_METHOD', 'CONTACT', 'IP', 'ASN')),
  CONSTRAINT fraud_graph_node_ref_check CHECK (
    (kind = 'IP' AND ref_value = '' AND source_request_id IS NOT NULL)
    OR (kind <> 'IP' AND ref_value <> '' AND source_request_id IS NULL)
  )
);
--> statement-breakpoint
-- 같은 사건의 같은 종류·값은 한 행이다. IP는 가린 값이 늘 같으므로 대표 요청 ID로 묶는다.
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS fraud_graph_node_kind_value_key ON fraud_graph_node (case_id, kind, ref_value) WHERE kind <> 'IP';
--> statement-breakpoint
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS fraud_graph_node_ip_request_key ON fraud_graph_node (case_id, source_request_id) WHERE kind = 'IP';
--> statement-breakpoint
-- 앱은 노드 대응표를 읽고 새 점을 넣기만 한다. 0015의 ALTER DEFAULT PRIVILEGES가 연 UPDATE·DELETE는 거둔다(RV-09).
GRANT SELECT, INSERT ON fraud_graph_node TO ops_app;
--> statement-breakpoint
REVOKE UPDATE, DELETE ON fraud_graph_node FROM ops_app;
