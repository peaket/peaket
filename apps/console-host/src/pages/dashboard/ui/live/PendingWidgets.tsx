// 아직 값이 오지 않는 지표를 맨 아래 접힌 묶음 하나로 모은다. 실제 값 카드 사이에 빈 카드로 늘어놓지 않는다.
export interface PendingItem {
  title: string;
  /** 그동안 볼 수 있는 곳 */
  instead?: string | undefined;
}

export function PendingWidgets({ items }: { items: readonly PendingItem[] }) {
  if (items.length === 0) return null;
  return (
    <details className="widget" data-source="unavailable">
      <summary className="widget-head">
        <span>아직 준비 중인 지표</span>
        <span className="fold-meta">
          {items.length}개
          <i className="ic ic-chevron-down fold-ic" aria-hidden="true" />
        </span>
      </summary>
      <ul className="widget-body t-sm" style={{ gap: 6 }}>
        {items.map(({ title, instead }) => (
          <li key={title}>
            {title}
            {instead ? <span className="muted">{` · ${instead}`}</span> : null}
          </li>
        ))}
      </ul>
    </details>
  );
}
