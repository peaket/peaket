// SCR-049 ① 지급일 탭: 고른 날 앞뒤로 지급 묶음이 있는 날들과 바로 앞뒤 지급일. 먼 날은 옆의 날짜 칸에서 고른다.
import { payoutDaysAround, type PayoutDay } from '../model/payout-days';
import { formatDateKst, payoutDateBeside } from '../model/settlement-payout';
import { todayKst } from '../model/use-payout-selection';

/** days는 묶음이 있는 날. 아직 받지 못했으면 undefined다 */
export function PayoutDateTabs({ payoutDate, days, onChange }: { payoutDate: string; days: readonly PayoutDay[] | undefined; onChange(date: string): void }) {
  const today = todayKst();
  return (
    <div className="row between" style={{ gap: 8, alignItems: 'flex-end' }}>
      <div className="tabs" role="tablist" aria-label="지급이 있는 날" style={{ flex: 1 }}>
        {payoutDaysAround(days ?? [], payoutDate, [today, payoutDateBeside(payoutDate, -1), payoutDateBeside(payoutDate, 1)]).map(({ date, count, awaiting }) => (
          <button key={date} className={`tab${date === payoutDate ? ' is-active' : ''}`} type="button" role="tab" aria-selected={date === payoutDate} onClick={() => onChange(date)}>
            {formatDateKst(date)}
            {date === today ? ' · 오늘' : ''}
            {days ? <span className="t-xs muted"> {count}건</span> : null}
            {awaiting > 0 ? <span className="badge badge-warning"> 승인 대기 {awaiting}</span> : null}
          </button>
        ))}
      </div>
      {payoutDate === today ? null : <button className="btn btn-ghost btn-sm" type="button" onClick={() => onChange(today)}>오늘로</button>}
    </div>
  );
}
