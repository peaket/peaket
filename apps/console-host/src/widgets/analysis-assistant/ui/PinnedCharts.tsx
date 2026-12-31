// 리포트 맨 아래의 고정한 차트(d5 §7.2). AI를 부르지 않고 이 회차의 값으로 다시 셈한다. 만든 사람에게만 보인다.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { AnalysisPin, AnalysisPinView } from '@peaket/api-client/model';
import { pinViewQuery, pinsQuery, reload, send } from '../model/assistant-queries';
import { AnswerBlock } from './AnswerBlock';
import { ProvenanceLine } from './ProvenanceLine';
import '../assistant.css';

const brokenText = ({ state, missingName }: AnalysisPinView): string => (state === 'NAME_NOT_IN_EVENT' ? `이 회차에는 '${missingName}'이(가) 없습니다` : '지금 자료로 그릴 수 없습니다');

function Drawn({ view }: { view: AnalysisPinView }) {
  if (view.state !== 'READY' || !view.block || !view.table || !view.provenance) return <p className="t-sm">{brokenText(view)}</p>;
  if (view.table.rows.length === 0) return <p className="t-sm">조건에 맞는 기록이 없습니다</p>;
  return (
    <div className={`assistant-answer${view.provenance.source === 'AI_SQL' ? ' is-ai-query' : ''}`}>
      <ProvenanceLine provenance={view.provenance} />
      <AnswerBlock block={view.block} table={view.table} />
    </div>
  );
}

function PinnedChart({ eventId, pin }: { eventId: string; pin: AnalysisPin }) {
  const client = useQueryClient();
  const { data, isPending } = useQuery(pinViewQuery(eventId, pin.pinId));
  const unpin = async () => {
    await send.unpin(pin.pinId).catch(() => undefined);
    await reload.pins(client);
  };
  return (
    <section className="widget" aria-label={`고정한 차트: ${pin.title}`}>
      <div className="widget-head wrap">
        <h3 className="t-sm fw-b">{pin.title}</h3>
        <button className="btn btn-ghost btn-sm" type="button" onClick={() => void unpin()}>고정 풀기</button>
      </div>
      <div className="widget-body">
        {isPending ? <p className="t-sm" role="status">계산하는 중입니다…</p> : null}
        {!isPending && !data ? <p className="t-sm" role="alert">지금은 계산하지 못했습니다. 잠시 뒤 다시 열어 주세요</p> : null}
        {data ? <Drawn view={data} /> : null}
      </div>
    </section>
  );
}

export interface PinnedChartsProps {
  eventId: string;
}

export function PinnedCharts({ eventId }: PinnedChartsProps) {
  const { data = [] } = useQuery(pinsQuery);
  if (data.length === 0) return null;
  return (
    <div className="col" style={{ gap: 12 }}>
      <h2 className="t-md fw-b">고정한 차트</h2>
      {data.map((pin) => <PinnedChart key={pin.pinId} eventId={eventId} pin={pin} />)}
    </div>
  );
}
