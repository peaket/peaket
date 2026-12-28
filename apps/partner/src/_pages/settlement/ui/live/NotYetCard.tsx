'use client';
// SCR-027 하위 탭이 아직 볼 때가 되지 않은 회차의 자리: 지금 상태와 언제부터 볼 수 있는지. 이때는 서버에 묻지 않는다.
import type { ReactNode } from 'react';
import { saleNotStartedText, type SaleNotStarted } from '@/shared/lib/sale-start';
import { StateCard } from '../parts';

/** when은 언제부터인지의 한 문장, children은 그때 무엇을 보이는지다 */
export function NotYetCard({ title, when, children }: { title: string; when: string; children?: ReactNode }) {
  return (
    <StateCard icon="ic-clock" title={title} titleClass="t-lg">
      <p className="t-md fw-b md:max-w-[560px] lg:max-w-[640px]">{when}</p>
      {children ? <p className="t-sm muted md:max-w-[560px] lg:max-w-[600px]">{children}</p> : null}
    </StateCard>
  );
}

/** 판매를 시작하지 않은 회차 */
export function SaleNotStartedCard({ notStarted, children }: { notStarted: SaleNotStarted; children: ReactNode }) {
  return <NotYetCard {...saleNotStartedText(notStarted)}>{children}</NotYetCard>;
}
