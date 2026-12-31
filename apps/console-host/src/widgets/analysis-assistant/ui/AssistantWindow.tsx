// 분석 도우미의 창(d5 §7.2): 머리의 단추들과 지금 보는 것 하나. 처음 열 때 늦게 받는다.
import { useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { AnalysisAssistant } from '@peaket/api-client/model';
import { EventStart } from '@/features/event-picker';
import { assistantQuery } from '../model/assistant-queries';
import { assistant, useAssistantStore } from '../model/assistant-store';
import { Chat } from './Chat';
import { History } from './History';
import { ReviewDesk } from './ReviewDesk';
import { SettingsForm } from './SettingsForm';

const CLOSED_TEXT: Readonly<Record<string, readonly [string, string]>> = {
  NOT_OPENED: ['분석 도우미를 아직 켜지 않았습니다', '총괄 책임자가 켜면 여기에서 물을 수 있습니다. 공연 리포트는 그대로 볼 수 있습니다.'],
  LIMIT_REACHED: ['물을 수 있는 횟수를 다 썼습니다', '하루 횟수는 내일 0시에, 한 달 사용료는 다음 달에 다시 채워집니다. 고정한 차트는 그대로 볼 수 있습니다.'],
};

function Unavailable({ state }: { state: string }) {
  const [title, detail] = CLOSED_TEXT[state] ?? ['지금은 분석 도우미를 쓸 수 없습니다', '리포트와 고정한 차트는 그대로 볼 수 있습니다.'];
  return (
    <div className="assistant-scroll" role="status">
      <h3 className="t-lg">{title}</h3>
      <p className="t-sm muted">{detail}</p>
    </div>
  );
}

function Body({ screenEventId, status }: { screenEventId: string | null; status: AnalysisAssistant }) {
  const view = useAssistantStore((s) => s.view);
  if (view === 'history') return <History />;
  if (view === 'reviews' && status.isReviewer) return <ReviewDesk />;
  if (view === 'settings' && status.canManage) return <SettingsForm />;
  if (status.state !== 'READY') return <Unavailable state={status.state} />;
  if (!screenEventId) return <div className="assistant-scroll"><EventStart title="먼저 회차를 골라 주세요" /></div>;
  return <Chat screenEventId={screenEventId} status={status} />;
}

export interface AssistantWindowProps {
  screenEventId: string | null;
}

export function AssistantWindow({ screenEventId }: AssistantWindowProps) {
  const isWide = useAssistantStore((s) => s.isWide);
  const { data: status, isPending, refetch } = useQuery(assistantQuery);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);
  return (
    <aside
      className={`assistant-window${isWide ? ' is-wide' : ''}`}
      aria-labelledby="assistant-title"
      onKeyDown={(e) => {
        if (e.key === 'Escape') assistant.close();
      }}
    >
      <header className="assistant-head">
        <h2 className="t-md fw-b" id="assistant-title" tabIndex={-1} ref={heading}>분석 도우미</h2>
        <div className="row wrap" style={{ gap: 4 }}>
          <button className="btn btn-ghost btn-sm" type="button" onClick={() => assistant.startOver(null)}>새 대화</button>
          <button className="btn btn-ghost btn-sm" type="button" onClick={() => assistant.show('history')}>지난 대화</button>
          {status?.isReviewer ? <button className="btn btn-ghost btn-sm" type="button" onClick={() => assistant.show('reviews')}>확인할 답</button> : null}
          {status?.canManage ? <button className="btn btn-ghost btn-sm" type="button" onClick={() => assistant.show('settings')}>설정</button> : null}
          <button className="btn btn-ghost btn-sm" type="button" aria-pressed={isWide} onClick={assistant.toggleWide}>{isWide ? '작게 보기' : '넓게 보기'}</button>
          <button className="btn btn-ghost btn-sm" type="button" onClick={assistant.close}>접기</button>
        </div>
      </header>
      {isPending ? <p className="assistant-scroll t-sm" role="status">불러오는 중입니다…</p> : null}
      {!isPending && !status ? (
        <div className="assistant-scroll">
          <p className="t-sm" role="alert">분석 도우미에 닿지 못했습니다</p>
          <button className="btn btn-outline btn-sm" type="button" onClick={() => void refetch()}>다시 시도</button>
        </div>
      ) : null}
      {status ? <Body screenEventId={screenEventId} status={status} /> : null}
    </aside>
  );
}
