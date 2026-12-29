// 회차마다 값이 다른 화면에서, 회차를 고르기 전에 화면 대신 보이는 자리. 고르면 그 화면이 그 회차로 열린다(ADR-0650·0662)
import { useId } from 'react';
import { useChooseEvent } from '../model/use-selected-event';
import { EventChoices } from './EventChoices';

export interface EventStartProps {
  title: string;
  /** 어떤 회차를 골라야 하는지 */
  guide?: string;
}

export function EventStart({ title, guide }: EventStartProps) {
  const titleId = useId();
  const chooseEvent = useChooseEvent();
  return (
    <section className="widget" aria-labelledby={titleId}>
      <div className="widget-head">
        <h2 className="t-sm fw-b" id={titleId}>
          {title}
        </h2>
      </div>
      <div className="widget-body">
        {guide ? <p className="t-sm muted">{guide}</p> : null}
        <EventChoices selectedId={null} onSelect={({ eventId }) => chooseEvent(eventId)} />
      </div>
    </section>
  );
}
