// 리포트 판 고르기(R0~R3). 나오지 않은 판은 언제 나오는지 적고 누를 수 없다.
import { kstDateTime } from '@/shared/lib/kst';
import { STAGE_TEXT, type ReportStage, type ReportVersion } from '../../../model/report-view';

function statusLine(version: ReportVersion): string {
  if (version.status === 'pending') return `${STAGE_TEXT[version.stage].when}에 나옵니다`;
  if (version.status === 'delayed') return version.closedAt ? `마지막 마감 ${kstDateTime(version.closedAt)}` : '아직 마감하지 못했습니다';
  return `${kstDateTime(version.closedAt)} 마감 · 걸림 ${version.triggered ?? 0} · 보류 ${version.deferred ?? 0}`;
}

function VersionBadge({ version }: { version: ReportVersion }) {
  if (version.status === 'delayed') return <span className="badge badge-warning">마감 지연</span>;
  if (version.status === 'pending') return <span className="badge">예정</span>;
  return <span className={version.stage === 'R0' ? 'badge badge-outline' : 'badge badge-success'}>{STAGE_TEXT[version.stage].name}</span>;
}

export interface ReportVersionsProps {
  versions: readonly ReportVersion[];
  selected: ReportStage | null;
  onSelect(stage: ReportStage): void;
}

export function ReportVersions({ versions, selected, onSelect }: ReportVersionsProps) {
  return (
    <ul className="dash-versions" aria-label="리포트 판">
      {versions.map((version) => (
        <li key={version.stage}>
          <button className="event-choice" type="button" aria-pressed={version.stage === selected} disabled={version.status !== 'done'} onClick={() => onSelect(version.stage)}>
            <span className="col" style={{ gap: 2, minWidth: 0 }}>
              <span className="t-sm fw-b">
                {version.stage} · {STAGE_TEXT[version.stage].settles}
              </span>
              <span className="t-xs muted">{statusLine(version)}</span>
              {version.hasQualityProblem ? <span className="t-xs">데이터 품질 검사에 걸린 것이 있습니다</span> : null}
            </span>
            <VersionBadge version={version} />
          </button>
        </li>
      ))}
    </ul>
  );
}
