// SCR-071 ② 연결 그래프: 그림이나 표, 고른 점의 정보, IP 원문 열기(UI-03), 계정 더하기·빼기.
// 연 IP 원문은 이 부품의 상태에만 있다. 숨기거나 사건을 옮기거나 화면을 떠나면 사라진다.
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Skeleton } from '@peaket/ds/Skeleton';
import { Widget } from '@peaket/ds/Widget';
import { NODE_KIND_LABEL } from '@/entities/fraud-case';
import { BigScreenNote } from '@/features/screen-access';
import { failureOf } from '@/shared/api/ops-read';
import { kstDateTime } from '@/shared/lib/kst';
import { fraudCaseGraphQuery } from '../model/case-queries';
import { canChangeMembers, namedGraph, workbenchProblem, type CaseDetail, type GraphNode, type GraphView } from '../model/investigation-case';
import type { CaseDesk } from '../model/use-case-desk';
import type { PatchCase } from '../model/use-case-patch';
import { IpRevealDialog } from './IpRevealDialog';
import { LegendShape, LinkGraph, LinkTable } from './LinkGraph';
import { MemberChangeDialog, type MemberChange } from './MemberChangeDialog';

export interface CaseGraphSectionProps {
  detail: CaseDetail;
  desk: CaseDesk;
  isPhone: boolean;
  patch: PatchCase;
}

const KINDS = ['ACCOUNT', 'DEVICE', 'PAYMENT_METHOD', 'CONTACT', 'IP', 'ASN'] as const;
const NOTHING_SELECTED = () => undefined;

export function CaseGraphSection({ detail, desk, isPhone, patch }: CaseGraphSectionProps) {
  const read = useQuery(fraudCaseGraphQuery(detail.caseId));
  const [isTable, setTable] = useState(false);
  const title = isPhone ? '연결 표' : '연결 그래프';

  if (read.isLoadingError) {
    // 보존 기간이 지난 기록(410)은 다시 읽어도 같다
    const isExpired = failureOf(read.error).status === 410;
    return (
      <Widget title={title}>
        <div className="banner banner-warning" role="alert">
          <div className="banner-body">연결 그래프를 불러오지 못했습니다. {workbenchProblem(read.error)}</div>
          {isExpired ? null : <button className="btn btn-outline btn-sm" type="button" onClick={() => void read.refetch()}>다시 시도</button>}
        </div>
      </Widget>
    );
  }
  if (!read.data) return <Widget title={title}><Skeleton height={300} /></Widget>;

  const graph = namedGraph(read.data, detail.members);
  if (graph.nodes.length === 0) {
    return <Widget title={title}><p className="t-sm muted">이 사건의 계정들을 잇는 연결 기록이 없습니다.</p></Widget>;
  }
  if (isPhone) {
    return (
      <Widget title={title}>
        <p className="t-xs muted">휴대폰에서는 그래프 대신 연결 값 표를 봅니다. IP는 앞부분만 보입니다.</p>
        <LinkTable graph={graph} selectedId={null} onSelect={NOTHING_SELECTED} interactive={false} />
        <BigScreenNote what="연결 그래프, IP 원문 열기, 계정 빼기·더하기는 태블릿이나 데스크톱에서 합니다" />
      </Widget>
    );
  }
  return (
    <Widget
      title={title}
      bodyGap={12}
      actions={<button className="btn btn-text btn-sm" type="button" aria-pressed={isTable} onClick={() => setTable((v) => !v)}>{isTable ? '그림으로 보기' : '표로 보기'}</button>}
    >
      <GraphExplorer detail={detail} graph={graph} accountIdOf={accountIdsByNode(read.data)} isTable={isTable} desk={desk} patch={patch} />
    </Widget>
  );
}

/** 이름으로 바꾸기 전 그래프에서 계정 점의 계정 ID를 찾는다 */
function accountIdsByNode(raw: GraphView): (nodeId: string) => string {
  const ids = new Map(raw.nodes.filter((n) => n.kind === 'ACCOUNT').map((n) => [n.nodeId, n.label]));
  return (nodeId) => ids.get(nodeId) ?? '';
}

interface GraphExplorerProps {
  detail: CaseDetail;
  graph: GraphView;
  accountIdOf: (nodeId: string) => string;
  isTable: boolean;
  desk: CaseDesk;
  patch: PatchCase;
}

function GraphExplorer({ detail, graph, accountIdOf, isTable, desk, patch }: GraphExplorerProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<ReadonlyMap<string, string>>(new Map());
  const [isRevealing, setRevealing] = useState(false);
  const [change, setChange] = useState<MemberChange | null>(null);
  const selected = graph.nodes.find((n) => n.nodeId === selectedId) ?? null;
  const outside = graph.nodes.filter((n) => n.kind === 'ACCOUNT' && !n.inCluster);
  const canChange = canChangeMembers(detail);
  const View = isTable ? LinkTable : LinkGraph;

  return (
    <>
      {graph.truncated ? (
        <div className="banner banner-warning" role="status">
          <i className="ic ic-alert" aria-hidden="true" />
          <div className="banner-body">연결이 너무 많아 앞부분만 그렸습니다(점 2,000개). 묶음을 나눠 보세요</div>
        </div>
      ) : null}
      {outside.length > 0 && canChange ? (
        <div className="banner banner-info" role="note">
          <i className="ic ic-info" aria-hidden="true" />
          <div className="banner-body">이 묶음에 이어진 묶음 밖 계정이 {outside.length}개 있습니다. 확인하고 더할 수 있습니다</div>
        </div>
      ) : null}
      <ul className="legend" aria-label="점 종류">
        {KINDS.map((k) => <li className="legend-item" key={k}><LegendShape kind={k} />{NODE_KIND_LABEL[k]}</li>)}
        <li className="legend-item"><LegendShape kind="ACCOUNT" dashed />묶음 밖 계정(점선 테두리)</li>
      </ul>
      <View graph={graph} selectedId={selectedId} onSelect={setSelectedId} interactive />
      <p className="t-xs muted">{graph.nodes.some((n) => n.kind === 'IP' && !n.ipAvailable) ? '공연일에서 30일이 지나 원래 IP는 지웠습니다. 같은 IP였는지만 볼 수 있습니다' : 'IP는 앞부분만 보입니다. 원문은 사유를 적고 열 때만 보이고, 연 기록은 접속기록에 남습니다'}</p>
      {selected ? (
        <NodeInfo
          node={selected}
          graph={graph}
          ip={revealed.get(selected.nodeId) ?? null}
          canChange={canChange && !desk.isBusy}
          onReveal={() => setRevealing(true)}
          onHide={() => setRevealed(new Map())}
          onChange={() => setChange({ kind: selected.inCluster ? 'remove' : 'add', accountId: accountIdOf(selected.nodeId), label: selected.label })}
        />
      ) : (
        <p className="t-sm muted">점을 고르면 자세히 봅니다. 표로 보기에서도 고를 수 있습니다.</p>
      )}
      {isRevealing && selected ? (
        <IpRevealDialog
          desk={desk}
          nodes={graph.nodes.filter((n) => n.kind === 'IP' && !revealed.has(n.nodeId))}
          initialId={selected.nodeId}
          onRevealed={(items) => setRevealed((old) => new Map([...old, ...items]))}
          onClose={() => setRevealing(false)}
        />
      ) : null}
      {change ? <MemberChangeDialog change={change} isBusy={desk.isBusy} patch={patch} onChanged={desk.reload.graph} onClose={() => setChange(null)} /> : null}
    </>
  );
}

interface NodeInfoProps {
  node: GraphNode;
  graph: GraphView;
  /** 연 원문 IP. 열지 않았으면 null */
  ip: string | null;
  canChange: boolean;
  onReveal(): void;
  onHide(): void;
  onChange(): void;
}

function NodeInfo({ node, graph, ip, canChange, onReveal, onHide, onChange }: NodeInfoProps) {
  const edges = graph.edges.filter((e) => e.from === node.nodeId || e.to === node.nodeId);
  const first = edges.map((e) => e.firstSeenAt).filter(Boolean).sort()[0];
  const last = edges.map((e) => e.lastSeenAt).filter(Boolean).sort().at(-1);
  const isAccount = node.kind === 'ACCOUNT';
  return (
    <section className="card-flat pad col" style={{ gap: 8 }} aria-label="점 정보" aria-live="polite">
      <h3 className="eyebrow">점 정보</h3>
      <dl className="kv">
        <dt>종류</dt>
        <dd>{NODE_KIND_LABEL[node.kind]}{isAccount && !node.inCluster ? '(묶음 밖)' : ''}</dd>
        <dt>표시값</dt>
        <dd className={isAccount ? undefined : 'mono'}>{node.label}</dd>
        {ip ? <><dt>원문 IP</dt><dd className="mono">{ip}</dd></> : null}
        <dt>이어진 점</dt>
        <dd>{edges.length}개</dd>
        {first ? <><dt>처음 본 때</dt><dd>{kstDateTime(first)}</dd><dt>마지막으로 본 때</dt><dd>{kstDateTime(last)}</dd></> : null}
      </dl>
      {ip ? <p className="t-xs tx-warning">이 화면을 떠나면 지웁니다. 원문은 저장하지 않았고, 연 기록과 사유는 접속기록에 남았습니다</p> : null}
      <div className="row wrap" style={{ gap: 8 }}>
        {node.kind === 'IP' && node.ipAvailable && !ip ? <button className="btn btn-secondary btn-sm" type="button" onClick={onReveal}><i className="ic ic-eye" aria-hidden="true" />원문 열기</button> : null}
        {ip ? <button className="btn btn-outline btn-sm" type="button" onClick={onHide}><i className="ic ic-eye-off" aria-hidden="true" />원문 숨기기</button> : null}
        {isAccount && canChange ? <button className="btn btn-outline btn-sm" type="button" onClick={onChange}>{node.inCluster ? '묶음에서 빼기' : '묶음에 더하기'}</button> : null}
      </div>
    </section>
  );
}
