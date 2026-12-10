// F-04-15-graph-source 메모리 대역(local·ci·단위 시험).
// - 노드 표는 DB 대신 프로세스 메모리에 둔다(파드 하나 시험 전용). 같은 사건·같은 값은 한 행만 남는다.
// - 원천은 빈 그래프다. 실제 inv 읽기는 ClickHouse 어댑터 몫이고, local·ci는 자격이 없으면 이 대역으로 돈다.
// - IP 원문은 메모리 원천에서 열지 않는다(빈 그래프라 IP 점이 없고, 열려도 대표 요청이 없어 만료다).
import { FraudGraphExpiredError } from '../domain/fraud-graph.js';
import type { FraudGraphNodeStore, FraudGraphScope, FraudGraphSource, FraudGraphView, GraphNodeRecord, StoredGraphNodeRecord } from '../domain/ports.js';
import type { UUID } from 'node:crypto';

const keyOf = (r: GraphNodeRecord): string =>
  `${r.caseId}|${r.kind}|${r.kind === 'IP' ? `src:${r.sourceRequestId ?? ''}` : `ref:${r.refValue}`}`;

export class MemoryFraudGraphNodeStore implements FraudGraphNodeStore {
  readonly #rows = new Map<string, StoredGraphNodeRecord>();

  async list(caseId: string): Promise<readonly StoredGraphNodeRecord[]> {
    return [...this.#rows.values()].filter((r) => r.caseId === caseId);
  }

  async sync(caseId: string, nodes: readonly GraphNodeRecord[]): Promise<void> {
    for (const node of nodes) {
      const record: StoredGraphNodeRecord = {
        caseId,
        nodeId: node.nodeId as UUID,
        kind: node.kind,
        refValue: node.refValue,
        sourceRequestId: node.sourceRequestId,
      };
      const key = keyOf(record);
      if (!this.#rows.has(key)) this.#rows.set(key, record);
    }
  }

  async listIps(caseId: string, nodeIds: readonly string[]): Promise<readonly StoredGraphNodeRecord[]> {
    const wanted = new Set(nodeIds);
    return [...this.#rows.values()].filter((r) => r.caseId === caseId && r.kind === 'IP' && wanted.has(r.nodeId));
  }
}

/** local·ci의 빈 그래프. 원천 행이 없으면 활성 계정이 있어도 빈 그래프다(계획 §3.1·§3.3) */
export class MemoryFraudGraphSource implements FraudGraphSource {
  async graph(_scope: FraudGraphScope): Promise<FraudGraphView> {
    return { nodes: [], edges: [], truncated: false };
  }

  async revealIps(_scope: FraudGraphScope, _nodeIds: readonly string[]): Promise<readonly { nodeId: string; ip: string }[]> {
    throw new FraudGraphExpiredError();
  }
}
