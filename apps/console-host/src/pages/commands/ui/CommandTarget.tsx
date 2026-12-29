// 새 명령을 걸 회차(ADR-0662). 고르지 않았으면 무엇을 낼 수 없는지 알리고 그 자리에서 고르게 한다.
import { useState } from 'react';
import { EventName, EventPickerDialog } from '@/features/event-picker';

export interface CommandTargetProps {
  eventId: string | null;
  onChoose(eventId: string): void;
}

export function CommandTarget({ eventId, onChoose }: CommandTargetProps) {
  const [isPicking, setPicking] = useState(false);
  return (
    <>
      <div className={`banner ${eventId ? 'banner-info' : 'banner-warning'}`} role="group" aria-label="새 명령을 걸 회차">
        <div className="banner-body">
          <span className="banner-title">{eventId ? <>새 명령을 걸 회차: <EventName eventId={eventId} /></> : '회차를 아직 고르지 않았습니다'}</span>
          {eventId ? '대상이 ‘고른 회차’인 명령은 이 회차에만 걸립니다.' : '대상이 ‘고른 회차’인 명령은 회차를 골라야 낼 수 있습니다. ‘모든 공연’ 명령은 지금도 낼 수 있습니다.'}
        </div>
        <button className={`btn ${eventId ? 'btn-outline' : 'btn-primary'} btn-sm`} type="button" aria-haspopup="dialog" onClick={() => setPicking(true)}>
          {eventId ? '다른 회차 고르기' : '회차 고르기'}
        </button>
      </div>
      {isPicking ? (
        <EventPickerDialog
          selectedId={eventId}
          onSelect={(event) => {
            setPicking(false);
            onChoose(event.eventId);
          }}
          onClose={() => setPicking(false)}
        />
      ) : null}
    </>
  );
}
