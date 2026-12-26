// SCR-070 후보 묶음 표. 사건이 있으면 그 사건으로, 없으면 [사건 만들기]로 잇는다.
import { Link } from 'react-router';
import { scoreBandText, type ClusterRow } from '../model/investigations';
import type { LoadMore } from '../model/use-load-more';
import { MoreButton } from './MoreButton';

export interface ClusterSectionProps {
  clusters: readonly ClusterRow[];
  more: LoadMore;
  onCreateCase: (cluster: ClusterRow) => void;
}

export function ClusterSection({ clusters, more, onCreateCase }: ClusterSectionProps) {
  return (
    <section className="widget">
      <h2 className="t-sm fw-b">후보 묶음</h2>
      <table className="table">
        <thead><tr><th>점수 범주</th><th>묶음</th><th>계정</th><th>공유 속성</th><th>사건</th></tr></thead>
        <tbody>
          {clusters.map((c) => (
            <tr key={c.clusterId}>
              <td>{scoreBandText(c.scoreBand)}</td>
              <td className="mono t-xs">{c.clusterId}</td>
              <td>{c.accountCount}</td>
              <td>{c.sharedAttributes.join('·') || '없음'}</td>
              <td>{c.caseId ? <Link to={`/investigations/${c.caseId}`}>{c.caseId}</Link> : <button className="btn btn-secondary btn-sm" type="button" onClick={() => onCreateCase(c)}>사건 만들기</button>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <MoreButton list="clusters" label="후보 묶음" more={more} />
    </section>
  );
}
