// 자동으로 풀 시각을 적는 칸. 비우면 직접 풀 때까지 유보한다.
import { Field, fieldControlProps } from '@peaket/ds/Field';
import { kstInputValue } from '@/shared/lib/kst';

const HINT = '비워 두면 직접 풀 때까지 유보합니다. 회차가 연기돼도 이 시각은 바뀌지 않습니다.';

export interface ReleaseTimeFieldProps {
  id: string;
  value: string;
  /** 공연 시작. 이보다 앞이어야 한다 */
  startsAt: string;
  onChange: (value: string) => void;
}

export function ReleaseTimeField({ id, value, startsAt, onChange }: ReleaseTimeFieldProps) {
  return (
    <Field id={id} label="자동으로 풀 시각(KST)" optional hint={HINT}>
      <input className="input" type="datetime-local" value={value} max={kstInputValue(startsAt)} onChange={(e) => onChange(e.target.value)} {...fieldControlProps({ id, hint: HINT })} />
    </Field>
  );
}
