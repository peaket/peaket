// 선택 동의 아래에 늘 보이는 고지 넷(목적·항목·보유 기간·거부할 권리, ADR-0550). 접지 않는다.
import type { ConsentNotice } from '../model';

export function OptionalNotice({ items }: { items: ConsentNotice }) {
  return (
    <dl className="col t-xs muted" style={{ gap: 2, margin: 0, paddingLeft: 32 }}>
      {items.map((it) => (
        <div key={it.term} className="row" style={{ gap: 8, alignItems: 'baseline' }}>
          <dt className="fw-b" style={{ flex: '0 0 72px' }}>
            {it.term}
          </dt>
          <dd style={{ margin: 0 }}>{it.desc}</dd>
        </div>
      ))}
    </dl>
  );
}
