// 양식의 회차 칸. 회차 ID를 손으로 적지 않고 고르기 창에서 고른다(ADR-0650)
import { useId, useState } from 'react';
import { useEventLabel } from './EventName';
import { EventPickerDialog } from './EventPickerDialog';

export interface EventFieldProps {
  label?: string;
  /** 고른 회차 ID. 비었으면 '' */
  value: string;
  onChange(eventId: string): void;
  isDisabled?: boolean;
}

export function EventField({ label = '회차', value, onChange, isDisabled = false }: EventFieldProps) {
  const labelId = useId();
  const valueId = useId();
  const [isOpen, setOpen] = useState(false);
  const name = useEventLabel(value || null);

  return (
    <div className="field">
      <span className="field-label" id={labelId}>
        {label}
      </span>
      <button className="input event-field" type="button" aria-haspopup="dialog" aria-labelledby={`${labelId} ${valueId}`} disabled={isDisabled} onClick={() => setOpen(true)}>
        <span id={valueId} className={name ? undefined : 'muted'}>
          {name ?? '회차를 골라 주세요'}
        </span>
        <i className="ic ic-chevron-down" aria-hidden="true" />
      </button>
      {isOpen ? (
        <EventPickerDialog
          selectedId={value || null}
          onSelect={(event) => {
            onChange(event.eventId);
            setOpen(false);
          }}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </div>
  );
}
