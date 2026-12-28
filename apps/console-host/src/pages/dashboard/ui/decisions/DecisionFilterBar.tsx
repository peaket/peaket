// 결정 기록 거르기: 회차, 상태, 확인 결과(d5 §7.2 '/dashboard/decisions').
import { EventField } from '@/features/event-picker';
import type { DecisionFilter } from '../../model/decision-queries';
import { keysOf, RESULT_TEXT, STATUS_TEXT } from '../../model/decision-text';

interface ChoiceProps<K extends string> {
  label: string;
  texts: Record<K, string>;
  value: K | null;
  onChange(value: K | null): void;
}

function Choice<K extends string>({ label, texts, value, onChange }: ChoiceProps<K>) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      <select className="input" value={value ?? ''} onChange={(e) => onChange((e.currentTarget.value || null) as K | null)}>
        <option value="">모두</option>
        {keysOf(texts).map((key) => (
          <option key={key} value={key}>
            {texts[key]}
          </option>
        ))}
      </select>
    </label>
  );
}

export function DecisionFilterBar({ filter, onChange }: { filter: DecisionFilter; onChange(change: Partial<DecisionFilter>): void }) {
  return (
    <section className="widget" aria-label="결정 기록 거르기">
      <div className="widget-body dash-form">
        <div className="col" style={{ gap: 6 }}>
          <EventField value={filter.eventId ?? ''} onChange={(eventId) => onChange({ eventId })} />
          {filter.eventId ? (
            <button className="btn btn-text btn-sm" type="button" style={{ alignSelf: 'flex-start' }} onClick={() => onChange({ eventId: null })}>
              모든 회차 보기
            </button>
          ) : (
            <span className="t-xs muted">고르지 않으면 모든 회차를 보입니다</span>
          )}
        </div>
        <Choice label="상태" texts={STATUS_TEXT} value={filter.status} onChange={(status) => onChange({ status })} />
        <Choice label="확인 결과" texts={RESULT_TEXT} value={filter.checkResult} onChange={(checkResult) => onChange({ checkResult })} />
      </div>
    </section>
  );
}
