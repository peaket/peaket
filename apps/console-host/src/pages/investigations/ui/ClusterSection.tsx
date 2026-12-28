// SCR-070 ② 후보 묶음: 정렬과 표, 후보 계산의 상태(아직 없음·다시 하는 중·실패·원천 만료).
import { useState } from 'react';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import { CaseStatusBadge } from '@peaket/ds/CaseStatusBadge';
import { toast } from '@peaket/ds/Toast';
import { Widget } from '@peaket/ds/Widget';
import { candidateRetryText, caseName, linkKindsText, purchaseVsLimit, signalsText } from '@/entities/fraud-case';
import { BigScreenNote } from '@/features/screen-access';
import { failureOf } from '@/shared/api/ops-read';
import { clustersRestarted, fraudClustersQuery } from '../model/investigation-queries';
import { canRerun, isSourceExpired, type ClusterRow, type ClusterSort, type InvestigationsOverview } from '../model/investigations';
import { investigations, type InvestigationDesk } from '../model/use-investigation-desk';
import { ListReading } from './ListReading';

export interface ClusterSectionProps {
  eventId: string;
  overview: InvestigationsOverview | null;
  now: string;
  desk: InvestigationDesk;
  isPhone: boolean;
  onCreateCase(cluster: ClusterRow): void;
}

const SORTS: readonly { value: ClusterSort; label: string }[] = [
  { value: 'SCORE_DESC', label: '점수 범주 높은 순' },
  { value: 'PURCHASE_RATIO_DESC', label: '구매 수 대 한도 큰 순' },
  { value: 'LATEST', label: '최신 순' },
];

export function ClusterSection({ eventId, overview, now, desk, isPhone, onCreateCase }: ClusterSectionProps) {
  const client = useQueryClient();
  const [sort, setSort] = useState<ClusterSort>('SCORE_DESC');
  const read = useInfiniteQuery(fraudClustersQuery(eventId, sort));
  const clusters = read.data ?? [];

  /** 넘기는 사이 새 판의 후보가 나오면 앞 판의 커서는 쓸 수 없다. 섞어 보이지 않게 첫 쪽부터 다시 읽는다 */
  const loadMore = async () => {
    const { error, isFetchNextPageError } = await read.fetchNextPage({ cancelRefetch: false });
    if (!isFetchNextPageError || failureOf(error).type !== 'invalid-cursor') return;
    await clustersRestarted(client);
    toast.info('후보 묶음이 새로 계산되어 처음부터 다시 불러왔습니다');
  };

  if (overview && isSourceExpired(overview, now)) {
    return <Widget title="후보 묶음"><p className="t-sm">이 회차의 조사용 기록은 보존 기간이 지났습니다. 증거 묶음만 볼 수 있습니다</p></Widget>;
  }
  return (
    <Widget
      title="후보 묶음"
      bodyGap={12}
      actions={
        <label className="row" style={{ gap: 6 }}>
          <span className="t-xs muted">정렬</span>
          <select className="input input-sm" value={sort} onChange={(e) => setSort(e.target.value as ClusterSort)}>
            {SORTS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
          </select>
        </label>
      }
    >
      <RunState eventId={eventId} overview={overview} desk={desk} isPhone={isPhone} />
      <ListReading label="후보 묶음" read={read} onMore={() => void loadMore()}>
        {clusters.length === 0 ? <EmptyClusters overview={overview} /> : null}
        {clusters.length > 0 && isPhone ? <ClusterCards clusters={clusters} /> : null}
        {clusters.length > 0 && !isPhone ? <ClusterTable clusters={clusters} isBusy={desk.isBusy} onCreateCase={onCreateCase} /> : null}
      </ListReading>
      {clusters.length > 0 ? <p className="t-xs muted">점수 원값과 가중치는 보이지 않습니다. 범주는 묶음에 나타난 근거 신호와 구매 수 대 한도로 정합니다.</p> : null}
    </Widget>
  );
}

/** 후보 계산이 도는 중이거나 실패한 상태와 [다시 돌리기] */
function RunState({ eventId, overview, desk, isPhone }: Pick<ClusterSectionProps, 'eventId' | 'overview' | 'desk' | 'isPhone'>) {
  const [error, setError] = useState('');
  const run = overview?.latestRun;
  if (!overview || !run || run.status === 'DONE') return null;
  if (run.status === 'RUNNING') return <p className="banner banner-info" role="status">후보 묶음을 계산하고 있습니다. 잠시 뒤 새로 고쳐 주세요</p>;
  const retrying = candidateRetryText(run.autoRetriesLeft);
  if (retrying) return <p className="banner banner-info" role="status">{retrying}</p>;

  const rerun = async () => {
    setError('');
    const result = await desk.run(async (send) => {
      const { createOpsEventFraudClusterRun } = await investigations();
      return send(['cluster-run', eventId], (key) => createOpsEventFraudClusterRun(eventId, { headers: { 'Idempotency-Key': key } }));
    });
    if (!result.isDone) return setError(result.message);
    toast.success('후보 묶음을 다시 계산합니다');
    await desk.reload('overview', 'clusters');
  };

  return (
    <div className="banner banner-danger" role="alert">
      <i className="ic ic-alert-circle" aria-hidden="true" />
      <div className="banner-body col" style={{ gap: 6 }}>
        <span className="banner-title">후보 묶음을 만들지 못했습니다</span>
        <span>자동으로 세 번 다시 했지만 실패해 운영 경보로 알렸습니다</span>
        {error ? <span className="error-msg">{error}</span> : null}
        {canRerun(overview) && !isPhone ? <button className="btn btn-secondary btn-sm" type="button" disabled={desk.isBusy} style={{ alignSelf: 'flex-start' }} onClick={() => void rerun()}>다시 돌리기</button> : null}
        {canRerun(overview) && isPhone ? <BigScreenNote what="다시 돌리기는 태블릿이나 데스크톱에서 합니다" /> : null}
      </div>
    </div>
  );
}

function EmptyClusters({ overview }: { overview: InvestigationsOverview | null }) {
  // 계산이 끝났는데 비었으면 '아직'이 아니라 후보가 없는 것이다
  if (overview?.latestRun?.status === 'DONE') return <p className="t-sm muted">이 회차에서는 부정 예매 후보로 묶인 계정이 없습니다</p>;
  if (overview?.latestRun) return null;
  return <p className="t-sm muted">이 회차의 후보 묶음은 온세일 윈도우가 끝난 뒤 2시간 안에 나옵니다</p>;
}

function CaseLink({ caseId }: { caseId: string }) {
  return <Link className="link-more" to={`/investigations/${caseId}`}>{caseName(caseId)}<i className="ic ic-chevron-right" aria-hidden="true" /></Link>;
}

function ClusterTable({ clusters, isBusy, onCreateCase }: { clusters: readonly ClusterRow[]; isBusy: boolean; onCreateCase(cluster: ClusterRow): void }) {
  return (
    <div className="table-wrap table-scroll">
      <table className="table" style={{ minWidth: 720 }}>
        <caption className="sr-only">후보 묶음. 점수 원값과 가중치는 싣지 않고 범주만 보입니다</caption>
        <thead>
          <tr>
            <th scope="col">점수 범주</th>
            <th scope="col" className="r">계정</th>
            <th scope="col">구매 대 한도</th>
            <th scope="col">공유 속성</th>
            <th scope="col">근거 신호</th>
            <th scope="col">사건</th>
          </tr>
        </thead>
        <tbody>
          {clusters.map((c) => (
            <tr key={c.clusterId}>
              <td><CaseStatusBadge variant="score" value={c.scoreBand} /></td>
              <td className="r">{c.accountCount}</td>
              <td className="nowrap">{purchaseVsLimit(c.purchaseCount, c.limitPerPerson)}</td>
              <td>{linkKindsText(c.sharedAttributes)}</td>
              <td>{signalsText(c.signals)}</td>
              <td>{c.caseId ? <CaseLink caseId={c.caseId} /> : <button className="btn btn-secondary btn-sm" type="button" disabled={isBusy} onClick={() => onCreateCase(c)}>사건 만들기</button>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ClusterCards({ clusters }: { clusters: readonly ClusterRow[] }) {
  return (
    <>
      <ul className="col" style={{ gap: 8 }} aria-label="후보 묶음">
        {clusters.map((c) => (
          <li key={c.clusterId} className="card-flat pad col" style={{ gap: 6 }}>
            <span className="row between" style={{ gap: 8 }}>
              <span className="t-sm fw-b">계정 {c.accountCount}개 · {purchaseVsLimit(c.purchaseCount, c.limitPerPerson)}</span>
              <CaseStatusBadge variant="score" value={c.scoreBand} />
            </span>
            {c.caseId ? <CaseLink caseId={c.caseId} /> : <span className="t-xs muted">아직 사건 없음</span>}
          </li>
        ))}
      </ul>
      <BigScreenNote what="사건 만들기는 태블릿이나 데스크톱에서 합니다" />
    </>
  );
}
