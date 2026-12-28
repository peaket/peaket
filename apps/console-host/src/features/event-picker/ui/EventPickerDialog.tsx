// 회차 고르기 창(ADR-0648). 위 상태 바의 회차 칩과 회차 칸이 연다
import { useId } from 'react';
import type { OpsEventItem } from '@peaket/api-client/model';
import { Overlay } from '@/shared/ui/Overlay';
import { EventChoices } from './EventChoices';

export interface EventPickerDialogProps {
  selectedId: string | null;
  onSelect(event: OpsEventItem): void;
  /** 주면 고른 회차를 푸는 단추를 둔다 */
  onClear?: () => void;
  onClose(): void;
}

export function EventPickerDialog({ selectedId, onSelect, onClear, onClose }: EventPickerDialogProps) {
  const titleId = useId();
  return (
    <Overlay onClose={onClose}>
      <section className="dialog event-picker" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <h2 className="dialog-title" id={titleId}>
          회차 고르기
        </h2>
        <EventChoices selectedId={selectedId} onSelect={onSelect} />
        <div className="dialog-actions">
          {selectedId && onClear ? (
            <button className="btn btn-ghost" type="button" onClick={onClear}>
              고른 회차 풀기
            </button>
          ) : null}
          <button className="btn btn-outline" type="button" onClick={onClose}>
            닫기
          </button>
        </div>
      </section>
    </Overlay>
  );
}
