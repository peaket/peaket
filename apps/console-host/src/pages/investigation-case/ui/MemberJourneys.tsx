// SCR-071 ⑨에서 펼친 계정 하나: 여정마다의 단계 사건과 화면별 행동 요약. 펼칠 때만 읽는다(접속기록이 남는다).
// 행동 요약은 세션 하나가 사람 입력인지 보는 데만 쓰고, 계정끼리 나란히 놓지 않는다(ADR-0173 결정 5).
import { useQuery } from '@tanstack/react-query';
import { Skeleton } from '@peaket/ds/Skeleton';
import { memberJourneysQuery } from '../model/case-queries';
import { workbenchProblem } from '../model/investigation-case';
import { eventLabel, offsetText, resultLabel, screenLabel, type ScreenBehavior, type Journey } from '../model/step-times';

export interface MemberJourneysProps {
  caseId: string;
  accountId: string;
}

export function MemberJourneys({ caseId, accountId }: MemberJourneysProps) {
  const read = useQuery(memberJourneysQuery(caseId, accountId));
  if (read.isLoadingError) {
    return (
      <p className="t-sm" role="alert">
        여정을 불러오지 못했습니다. {workbenchProblem(read.error)} <button className="btn btn-text btn-sm" type="button" onClick={() => void read.refetch()}>다시 시도</button>
      </p>
    );
  }
  if (!read.data) return <Skeleton height={96} />;
  const { journeys, behaviorAvailable } = read.data;
  if (journeys.length === 0) return <p className="t-sm muted">이 계정의 여정 기록이 없습니다.</p>;
  return (
    <div className="col" style={{ gap: 12 }}>
      {journeys.map((journey, i) => <JourneyDetail key={i} journey={journey} number={i + 1} behaviorAvailable={behaviorAvailable} />)}
      <p className="t-xs muted">{behaviorAvailable ? '행동 요약은 이 세션이 사람 입력인지 보는 데만 씁니다. 다른 계정과 견주지 않습니다' : '화면별 행동 요약은 보존 기간이 지나 지웠습니다'}</p>
    </div>
  );
}

function JourneyDetail({ journey, number, behaviorAvailable }: { journey: Journey; number: number; behaviorAvailable: boolean }) {
  return (
    <section className="col" style={{ gap: 6 }} aria-label={`여정 ${number}`}>
      <h4 className="t-sm fw-b">여정 {number} <span className="muted">· 좌석 잡기 {journey.holdTryCount}번</span></h4>
      <ol className="col t-sm" style={{ gap: 2 }}>
        {journey.events.map((e, i) => <li key={i}><span className="mono">{offsetText(e.atMs)}</span> {eventLabel(e.step)}{e.result ? ` · ${resultLabel(e.result)}` : ''}</li>)}
      </ol>
      {behaviorAvailable ? <Behaviors behaviors={journey.behaviors} /> : null}
    </section>
  );
}

function Behaviors({ behaviors }: { behaviors: readonly ScreenBehavior[] }) {
  if (behaviors.length === 0) return <p className="t-xs muted">이 여정에는 행동 요약이 없습니다.</p>;
  return (
    <div className="table-wrap table-scroll">
      <table className="table">
        <caption className="sr-only">화면별 행동 요약</caption>
        <thead>
          <tr>
            <th scope="col">화면</th>
            <th scope="col">시각</th>
            <th scope="col" className="r">포인터 움직임</th>
            <th scope="col" className="r">움직임의 고르지 않은 정도</th>
            <th scope="col" className="r">입력 간격(평균 ± 흩어짐)</th>
            <th scope="col" className="r">스크롤</th>
          </tr>
        </thead>
        <tbody>
          {behaviors.map((b, i) => (
            <tr key={i}>
              <td>{screenLabel(b.screen)}</td>
              <td className="mono">{offsetText(b.atMs)}</td>
              <td className="r">{b.pointerMoves ?? 0}번</td>
              <td className="r">{typeof b.pointerEntropy === 'number' ? b.pointerEntropy.toFixed(2) : '알 수 없음'}</td>
              <td className="r">{Math.round(b.inputIntervalMeanMs ?? 0)} ± {Math.round(b.inputIntervalStdMs ?? 0)}ms</td>
              <td className="r">{b.scrollEvents ?? 0}번</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
