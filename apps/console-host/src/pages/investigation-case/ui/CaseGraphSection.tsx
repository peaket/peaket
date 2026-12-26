// SCR-071 연결 그래프의 점·선 수와 IP 점, 사유를 적고 여는 IP 원문(UI-03).
import { nodeText, revealableNodeIds, type GraphView } from '../model/investigation-case';
import type { IpReveal } from '../model/use-ip-reveal';

export interface CaseGraphSectionProps {
  /** 읽지 못했으면 null이고 까닭이 notice에 있다 */
  graph: GraphView | null;
  notice: string;
  reveal: IpReveal;
}

function graphSizeText(graph: GraphView | null): string {
  if (!graph) return '그래프 없음';
  return `${graph.nodes.length}개 점 · ${graph.edges.length}개 선${graph.truncated ? ' · 묶음을 나눠 보세요' : ''}`;
}

export function CaseGraphSection({ graph, notice, reveal }: CaseGraphSectionProps) {
  const ipNodes = (graph?.nodes ?? []).filter((n) => n.kind === 'IP');
  return (
    <section className="widget">
      <h2 className="t-sm fw-b">연결 그래프</h2>
      {notice ? <p className="banner banner-warning">{notice}</p> : null}
      <p className="t-sm">{graphSizeText(graph)}</p>
      <ul className="col" style={{ gap: 4 }}>
        {ipNodes.map((n) => (
          <li key={n.nodeId} className="row" style={{ gap: 8 }}>
            <label className="check-row">
              <input className="cb" type="checkbox" checked={reveal.selected.includes(n.nodeId)} onChange={(e) => reveal.select(n.nodeId, e.target.checked)} />
              {nodeText(n)}
            </label>
          </li>
        ))}
      </ul>
      {reveal.revealed !== null && reveal.revealed.length > 0 ? (
        <div className="col" style={{ gap: 6 }}>
          <ul className="col" style={{ gap: 4 }}>
            {reveal.revealed.map((x) => <li key={x.nodeId} className="mono">{x.nodeId} · {x.ip}</li>)}
          </ul>
          <button className="btn btn-ghost btn-sm" type="button" onClick={reveal.hide}>원문 숨기기</button>
        </div>
      ) : (
        <div className="col" style={{ gap: 6 }}>
          <input className="input" value={reveal.reason} onChange={(e) => reveal.setReason(e.target.value)} placeholder="IP 원문을 여는 사유" aria-label="IP 원문 사유" />
          <button className="btn btn-secondary btn-sm" type="button" onClick={() => void reveal.open()}>IP 원문 열기</button>
        </div>
      )}
      <p className="t-xs muted">{revealableNodeIds(graph ?? { nodes: [], edges: [], truncated: false }).length}개 IP 점</p>
    </section>
  );
}
