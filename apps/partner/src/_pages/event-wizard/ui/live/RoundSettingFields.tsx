// 회차의 시각 아닌 칸: 로비 개방, 대기열 정렬 방식, 좌석 배정, 1인 한도, 가상계좌(등록 정보 고치기, ADR-0696).
import type { RoundEditDraft, RoundEditField } from '../../model/edit-rounds';
import { FIFO_WARNING, queueModes } from '../../model/fixtures';
import type { QueueOrder, SeatAssignment } from '../../model/form';
import { LimitStepper } from '../parts/LimitStepper';
import { SEAT_CHOICES } from '../parts/policy-choices';
import { FieldMessage } from './fields';
import { LobbyMinutesField } from './LobbyMinutesField';
import { VirtualAccountField } from './VirtualAccountField';

export interface RoundSettingFieldsProps {
  idOf: (field: RoundEditField) => string;
  draft: RoundEditDraft;
  errorOf: (field: RoundEditField) => string | undefined;
  /** 오픈한 뒤라 바꿀 수 없는 칸 */
  locked?: readonly RoundEditField[];
  disabled?: boolean;
  onChange: (patch: Partial<RoundEditDraft>) => void;
}

const QUEUE_CHOICES = queueModes.map((m) => ({ value: m.value, title: m.label }));

export function RoundSettingFields({ idOf, draft, errorOf, locked = [], disabled = false, onChange }: RoundSettingFieldsProps) {
  const limitId = idOf('perPersonLimit');
  return (
    <div className="grid items-start" style={{ gap: '14px 16px', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))' }}>
      <LobbyMinutesField id={idOf('lobbyMinutes')} value={draft.lobbyMinutes} error={errorOf('lobbyMinutes')} disabled={disabled} onChange={(lobbyMinutes) => onChange({ lobbyMinutes })} />
      <SelectField
        id={idOf('queueOrder')}
        label="대기열 정렬 방식"
        choices={QUEUE_CHOICES}
        value={draft.queueOrder}
        disabled={disabled || locked.includes('queueOrder')}
        hint={draft.queueOrder === 'FIFO' ? FIFO_WARNING : undefined}
        onChange={(queueOrder) => onChange({ queueOrder: queueOrder as QueueOrder })}
      />
      <SelectField
        id={idOf('seatAssignment')}
        label="좌석 배정 방식"
        choices={SEAT_CHOICES}
        value={draft.seatAssignment}
        disabled={disabled || locked.includes('seatAssignment')}
        onChange={(seatAssignment) => onChange({ seatAssignment: seatAssignment as SeatAssignment })}
      />
      <div className="field">
        <span className="label" id={limitId} tabIndex={-1}>
          1인 한도
        </span>
        <LimitStepper labelId={limitId} defaultValue={4} value={draft.perPersonLimit} disabled={disabled} onValueChange={(perPersonLimit) => onChange({ perPersonLimit })} />
        <FieldMessage id={limitId} error={errorOf('perPersonLimit')} />
      </div>
      <VirtualAccountField id={idOf('virtualAccountAllowed')} checked={draft.virtualAccountAllowed} disabled={disabled} onChange={(virtualAccountAllowed) => onChange({ virtualAccountAllowed })} />
    </div>
  );
}

interface SelectFieldProps {
  id: string;
  label: string;
  choices: readonly { value: string; title: string }[];
  value: string;
  disabled: boolean;
  hint?: string | undefined;
  onChange: (value: string) => void;
}

function SelectField({ id, label, choices, value, disabled, hint, onChange }: SelectFieldProps) {
  return (
    <div className="field">
      <label className="label" htmlFor={id}>
        {label}
      </label>
      <div className={disabled ? 'input-group input-group-sm is-disabled' : 'input-group input-group-sm'}>
        <select id={id} value={value} disabled={disabled} aria-describedby={hint ? `${id}-h` : undefined} onChange={(e) => onChange(e.target.value)}>
          {choices.map((c) => (
            <option key={c.value} value={c.value}>
              {c.title}
            </option>
          ))}
        </select>
        <i className="ic ic-chevron-down" aria-hidden="true" />
      </div>
      {hint ? (
        <span className="hint" id={`${id}-h`}>
          {hint}
        </span>
      ) : null}
    </div>
  );
}
