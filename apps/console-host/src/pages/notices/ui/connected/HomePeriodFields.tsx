// 배너·테마의 노출 기간 칸 둘. KST로 보이고 받는다. 칸을 지우면 앞 값을 지킨다(빈 시각은 저장할 수 없다).
import { fromKstInput, toKstInput } from '@/shared/lib/kst-input';

type Period = { displayFrom: string; displayUntil: string };

export function HomePeriodFields({ name, period, onChange }: { name: string; period: Period; onChange(patch: Partial<Period>): void }) {
  const fields = [
    { key: 'displayFrom', id: 'from', label: '노출 시작 (KST)' },
    { key: 'displayUntil', id: 'until', label: '노출 끝 (KST)' },
  ] as const;
  const isReversed = !(Date.parse(period.displayUntil) > Date.parse(period.displayFrom));
  return (
    <div className="col" style={{ gap: 6 }}>
      <div className="row wrap" style={{ gap: 8 }}>
        {fields.map(({ key, id, label }) => (
          <label className="field" key={key}>
            <span className="label">{label}</span>
            <input
              className="input input-sm"
              name={`${name}-${id}`}
              type="datetime-local"
              value={toKstInput(period[key])}
              onChange={(e) => {
                const at = fromKstInput(e.target.value);
                if (at) onChange({ [key]: at });
              }}
            />
          </label>
        ))}
      </div>
      {isReversed ? <p className="error-msg">노출 끝은 시작 뒤여야 합니다.</p> : null}
    </div>
  );
}
