// 회차의 시각 칸 넷과 판매 종료 안내(등록·등록 정보 고치기 공통, ADR-0507 결정 1·2).
import { kstStamp } from '@/shared/lib/kst';
import { ROUND_TIME_FIELDS, saleEndOf, toInstant, type RoundTimeField, type RoundTimes } from '../../model/round-times';
import { errorAttrs, FieldLabel, FieldMessage } from './fields';

const LABEL: Record<RoundTimeField, string> = {
  startsAt: '공연 시작(KST)',
  endsAt: '공연 종료 예정(KST)',
  entryOpensAt: '입장 시작(KST)',
  openAt: '오픈 시각(KST)',
};

/** '2026. 12. 31. 오후 08:00'이 잘리지 않는 너비. 자리가 모자라면 줄을 바꾼다 */
const TIME_GRID = { gap: '14px 16px', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))' } as const;

export interface RoundTimeFieldsProps {
  idOf: (field: RoundTimeField) => string;
  times: RoundTimes;
  errorOf: (field: RoundTimeField) => string | undefined;
  /** 오픈한 뒤라 바꿀 수 없는 칸 */
  locked?: readonly string[];
  disabled?: boolean;
  onChange: (field: RoundTimeField, value: string) => void;
}

export function RoundTimeFields({ idOf, times, errorOf, locked = [], disabled, onChange }: RoundTimeFieldsProps) {
  const saleEndId = `${idOf('openAt')}-sale-end`;
  const saleEnd = saleEndOf(times.startsAt);
  return (
    <div className="col" style={{ gap: 8 }}>
      <div className="grid items-start" style={TIME_GRID}>
        {ROUND_TIME_FIELDS.map((field) => {
          const id = idOf(field);
          const error = errorOf(field);
          return (
            <div key={field} className="field" style={{ minWidth: 0 }}>
              <FieldLabel htmlFor={id} required>
                {LABEL[field]}
              </FieldLabel>
              <div className={error ? 'input-group input-group-sm is-error' : 'input-group input-group-sm'}>
                <i className="ic ic-calendar" aria-hidden="true" />
                <input
                  id={id}
                  type="datetime-local"
                  max="9999-12-31T23:59"
                  value={times[field]}
                  disabled={disabled || locked.includes(field)}
                  onChange={(e) => onChange(field, e.target.value)}
                  {...errorAttrs(id, error, field === 'openAt' ? saleEndId : undefined)}
                />
              </div>
              <FieldMessage id={id} error={error} />
            </div>
          );
        })}
      </div>
      <p className="hint" id={saleEndId}>
        판매 종료(공연 시작 24시간 전): {saleEnd ? kstStamp(toInstant(saleEnd)) : '공연 시작을 넣으면 정해집니다'}
      </p>
    </div>
  );
}
