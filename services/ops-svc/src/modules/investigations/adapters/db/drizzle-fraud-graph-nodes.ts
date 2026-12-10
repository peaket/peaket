// F-04-15-graph-source 연결 그래프 노드 ID 대응표(SCR-071, LCH-310).
// 정본: docs/data.md fraud_graph_node, docs/features/forensic-replay.md §6.7.8, ADR-0171, ops 0064.
// - 사건·종류·값이 같으면 한 행만 남고, IP는 대표 요청 ID(source_request_id)로 묶는다(부분 유일 인덱스).
// - sync는 이미 있는 행을 그대로 두고(ON CONFLICT DO NOTHING) 빠진 점만 더한다. 같은 값의 기존 nodeId는 list가 돌려준다.
// - listIps는 그 사건의 IP 점만 고른다(사건 간 IP 노드 ID 격리). 권한은 0064가 SELECT·INSERT만 주고 UPDATE·DELETE를 거둔다.
import type { UUID } from 'node:crypto';
import type { Database } from '@peaket/platform';
import type { FraudGraphNodeStore, GraphNodeRecord, StoredGraphNodeRecord } from '../../domain/ports.js';

interface Row {
  case_id: string;
  node_id: string;
  kind: string;
  ref_value: string;
  source_request_id: string | null;
}

const recordOf = (r: Row): StoredGraphNodeRecord => ({
  caseId: r.case_id,
  nodeId: r.node_id as UUID,
  kind: r.kind as GraphNodeRecord['kind'],
  refValue: r.ref_value,
  sourceRequestId: r.source_request_id ?? null,
});

/** 한 번에 넣는 점 상한. 응답 상한(2,000)과 같다 */
const SYNC_BATCH = 2_000;

export class DrizzleFraudGraphNodeStore implements FraudGraphNodeStore {
  constructor(private readonly database: Database) {}

  async list(caseId: string): Promise<readonly StoredGraphNodeRecord[]> {
    const result = await this.database.pool.query<Row>(
      `SELECT case_id, node_id, kind, ref_value, source_request_id
         FROM fraud_graph_node
        WHERE case_id = $1::uuid
        ORDER BY kind, ref_value, node_id`,
      [caseId],
    );
    return result.rows.map(recordOf);
  }

  async sync(caseId: string, nodes: readonly GraphNodeRecord[]): Promise<void> {
    for (let offset = 0; offset < nodes.length; offset += SYNC_BATCH) {
      const batch = nodes.slice(offset, offset + SYNC_BATCH);
      if (batch.length === 0) continue;
      await this.database.pool.query(
        `INSERT INTO fraud_graph_node (case_id, node_id, kind, ref_value, source_request_id, created_at)
         SELECT $1::uuid, n.node_id, n.kind, n.ref_value, n.source_request_id, $2::timestamptz
           FROM unnest($3::uuid[], $4::text[], $5::text[], $6::text[])
                AS n(node_id, kind, ref_value, source_request_id)
         ON CONFLICT DO NOTHING`,
        [
          caseId,
          new Date(),
          batch.map((n) => n.nodeId),
          batch.map((n) => n.kind),
          batch.map((n) => n.refValue),
          batch.map((n) => n.sourceRequestId),
        ],
      );
    }
  }

  async listIps(caseId: string, nodeIds: readonly string[]): Promise<readonly StoredGraphNodeRecord[]> {
    const wanted = [...new Set(nodeIds)];
    if (wanted.length === 0) return [];
    const result = await this.database.pool.query<Row>(
      `SELECT case_id, node_id, kind, ref_value, source_request_id
         FROM fraud_graph_node
        WHERE case_id = $1::uuid AND kind = 'IP' AND node_id = ANY($2::uuid[])
        ORDER BY node_id`,
      [caseId, wanted],
    );
    return result.rows.map(recordOf);
  }
}
