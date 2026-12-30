// 명령과 경보의 시간순 기록(analytics §8.2 8번, C-10). 판을 만들 때의 기록이고, 전체 기록은 감사 로그 화면에 있다.
import type { EventReport, OpsTimelineEntry } from '@peaket/api-client/model';
import { Link } from 'react-router';
import { typeLabel } from '@/entities/command';
import { kstDateTime } from '@/shared/lib/kst';
import { commandStageLabel } from '../../../model/report-sections';
import { SectionFrame } from './SectionFrame';

const titleOf = (line: OpsTimelineEntry): string => (line.kind === 'ALERT' ? (line.title ?? '이름 없는 경보') : `${typeLabel(line.commandType ?? '')} · ${commandStageLabel(line.stage)}`);

function Line({ line }: { line: OpsTimelineEntry }) {
  const isAlert = line.kind === 'ALERT';
  return (
    <li className="row wrap" style={{ gap: '4px 10px' }}>
      <time className="num muted" dateTime={line.at}>
        {kstDateTime(line.at)}
      </time>
      <span className={isAlert ? 'badge badge-warning' : 'badge badge-outline'}>{isAlert ? `경보 ${line.severity ?? ''}` : '명령'}</span>
      <span>{titleOf(line)}</span>
      {line.endedAt ? <span className="muted">{`${kstDateTime(line.endedAt)}에 풀림`}</span> : null}
    </li>
  );
}

export function TimelineSection({ timeline, isTruncated }: { timeline: EventReport['timeline']; isTruncated: boolean }) {
  return (
    <SectionFrame id="rep-timeline" title="명령과 경보의 시간순 기록">
      {timeline === undefined ? <p className="t-sm muted">이 판에는 시간순 기록이 없습니다. 판매 시각을 알 수 없었습니다.</p> : null}
      {timeline?.length === 0 ? <p className="t-sm muted">판매하는 동안 낸 명령과 울린 경보가 없습니다.</p> : null}
      {timeline && timeline.length > 0 ? (
        <ol className="col t-sm dash-timeline" style={{ gap: 6 }}>
          {timeline.map((line, i) => (
            <Line key={`${line.at}-${i}`} line={line} />
          ))}
        </ol>
      ) : null}
      {isTruncated ? <p className="t-xs muted">줄이 많아 앞의 것만 보입니다.</p> : null}
      <p className="t-xs muted">
        여정마다의 목표와 허용 실패는 회차별 기록이 아직 없어 이 리포트에 싣지 않습니다. 나머지 기록은 <Link to="/audit">감사 로그</Link>에서 봅니다.
      </p>
    </SectionFrame>
  );
}
