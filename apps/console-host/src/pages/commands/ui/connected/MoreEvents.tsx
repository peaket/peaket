// 판매 일시정지를 함께 걸 다른 회차(d5 §7.3 명령 3 '범위: 회차 하나 이상'). 지켜보는 회차는 위 칸이 정하고 여기서는 더하고 빼기만 한다.
import { useState } from 'react';
import { EventName, EventPickerDialog } from '@/features/event-picker';

export interface MoreEventsProps {
  /** 지켜보는 회차. 이미 들어 있어 다시 더하지 않는다 */
  eventId: string;
  value: readonly string[];
  onChange(eventIds: readonly string[]): void;
}

export function MoreEvents({ eventId, value, onChange }: MoreEventsProps) {
  const [isPicking, setPicking] = useState(false);
  return (
    <div className="field" role="group" aria-label="함께 멈출 회차">
      {value.length > 0 ? (
        <ul className="col" style={{ gap: 4 }}>
          {value.map((id) => (
            <li key={id} className="row between t-sm" style={{ gap: 8 }}>
              <EventName eventId={id} />
              <button className="btn btn-ghost btn-sm" type="button" onClick={() => onChange(value.filter((x) => x !== id))}>
                <EventName eventId={id} /> 빼기
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <button className="btn btn-outline btn-sm" type="button" style={{ alignSelf: 'flex-start' }} onClick={() => setPicking(true)}>
        함께 멈출 회차 더하기
      </button>
      {isPicking ? (
        <EventPickerDialog
          selectedId={null}
          onSelect={({ eventId: picked }) => {
            if (picked !== eventId && !value.includes(picked)) onChange([...value, picked]);
            setPicking(false);
          }}
          onClose={() => setPicking(false)}
        />
      ) : null}
    </div>
  );
}
