// 로비 개방(오픈 몇 분 전). 등록 화면과 등록 정보 고치기가 함께 쓴다.
import { errorAttrs, FieldMessage } from './fields';

export interface LobbyMinutesFieldProps {
  id: string;
  value: number | '';
  error: string | undefined;
  disabled?: boolean;
  onChange: (value: number | '') => void;
}

export function LobbyMinutesField({ id, value, error, disabled, onChange }: LobbyMinutesFieldProps) {
  return (
    <div className="field">
      <label className="label" htmlFor={id}>
        로비 개방
      </label>
      <div className={error ? 'input-group input-group-sm is-error' : 'input-group input-group-sm'}>
        <input
          id={id}
          type="text"
          inputMode="numeric"
          value={String(value)}
          disabled={disabled}
          onChange={(e) => {
            const v = e.target.value.trim();
            if (v === '' || /^\d{1,3}$/.test(v)) onChange(v === '' ? '' : Number(v));
          }}
          {...errorAttrs(id, error, `${id}-h`)}
        />
        <span className="t-sm muted nowrap">분 전</span>
      </div>
      <span className="hint" id={`${id}-h`}>
        기본 10분 · 하이브리드·사전 셔플 공연에서 씁니다
      </span>
      <FieldMessage id={id} error={error} />
    </div>
  );
}
