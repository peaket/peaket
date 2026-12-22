// '내 계정' 보안 카드의 한 줄. 시안과 실제 판이 함께 쓴다.
import type { ReactNode } from 'react';

/** 데스크톱은 왼쪽 설명 · 오른쪽 버튼, 휴대폰은 제목 줄 오른쪽에 버튼(같은 격자로 둘 다 맞는다) */
export function SecurityRow({ title, action, children, wideBody }: { title: string; action: ReactNode; children: ReactNode; wideBody?: boolean }) {
  return (
    <div
      className="grid items-start gap-x-4 gap-y-1"
      style={{ gridTemplateColumns: 'minmax(0,1fr) auto', padding: '14px 0', borderTop: '1px solid var(--border)' }}
    >
      <h3 className="t-md fw-b" style={{ gridColumn: 1 }}>
        {title}
      </h3>
      <div style={{ gridColumn: 2, gridRow: 1 }}>{action}</div>
      <div className={`col col-start-1 ${wideBody ? 'max-md:col-span-2 gap-2' : 'gap-1'}`} style={{ alignItems: 'flex-start' }}>
        {children}
      </div>
    </div>
  );
}
