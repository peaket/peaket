// SCR-049 ① 지급일 탭: 앞 지급일 · 고른 날 · 뒤 지급일. 먼 날은 옆의 날짜 칸에서 고른다.
import { formatDateKst, payoutDateBeside } from '../model/settlement-payout';
import { todayKst } from '../model/use-payout-selection';

export function PayoutDateTabs({ payoutDate, onChange }: { payoutDate: string; onChange(date: string): void }) {
  const today = todayKst();
  const dates = [payoutDateBeside(payoutDate, -1), payoutDate, payoutDateBeside(payoutDate, 1)];
  return (
    <div className="row between" style={{ gap: 8, alignItems: 'flex-end' }}>
      <div className="tabs" role="tablist" aria-label="지급일" style={{ flex: 1 }}>
        {dates.map((d) => (
          <button key={d} className={`tab${d === payoutDate ? ' is-active' : ''}`} type="button" role="tab" aria-selected={d === payoutDate} onClick={() => onChange(d)}>
            {formatDateKst(d)}{d === today ? ' · 오늘' : ''}
          </button>
        ))}
      </div>
      {payoutDate === today ? null : <button className="btn btn-ghost btn-sm" type="button" onClick={() => onChange(today)}>오늘로</button>}
    </div>
  );
}
