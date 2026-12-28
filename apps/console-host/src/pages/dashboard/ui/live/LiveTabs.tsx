// 온세일 단계 탭. 고른 탭은 주소(?tab=)에 있고, '지금' 배지는 고른 탭이 아니라 서버가 정한 단계의 탭에 붙는다.
import { Link, useLocation } from 'react-router';
import { DASHBOARD_TABS, type TabKey } from '../../model/live-stage';

export function LiveTabs({ selected, now }: { selected: TabKey | null; now: TabKey | null }) {
  const { pathname, search } = useLocation();
  const hrefOf = (tab: TabKey) => {
    const params = new URLSearchParams(search);
    params.set('tab', tab);
    return `${pathname}?${params.toString()}`;
  };
  return (
    <div className="tabs" role="tablist" aria-label="온세일 단계">
      {DASHBOARD_TABS.map(({ key, label }) => (
        <Link key={key} className={key === selected ? 'tab is-active' : 'tab'} role="tab" to={hrefOf(key)} id={`tab-${key}`} aria-selected={key === selected} aria-controls={`panel-${key}`}>
          {label}
          {key === now ? <span className="badge badge-primary">지금</span> : null}
        </Link>
      ))}
    </div>
  );
}
