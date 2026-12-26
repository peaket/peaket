// SCR-048 회차와 규모. 규모는 승인 전에는 고르고, 승인 뒤에는 올리기만 한다.
import { useState } from 'react';
import type { DemandForecastSummary, SaleReviewDetail, SaleReviewEvent } from '../model/sale-review';
import type { ApprovalDraft } from '../model/use-approval-draft';
import type { ReviewDesk } from '../model/use-review-desk';
import { EventCard } from './EventCard';
import { RaiseScaleDialog, type RaiseTarget } from './RaiseScaleDialog';

export interface EventsSectionProps {
  detail: SaleReviewDetail;
  forecasts: Record<string, DemandForecastSummary | null>;
  draft: ApprovalDraft;
  desk: ReviewDesk;
}

export function EventsSection({ detail, forecasts, draft, desk }: EventsSectionProps) {
  const { setNotice, write, busy } = desk;
  const [raiseFor, setRaiseFor] = useState<RaiseTarget | null>(null);

  const raiseTargetOf = (e: SaleReviewEvent): RaiseTarget | null =>
    detail.status === 'APPROVED' && e.status !== 'CANCELLED' && e.scale !== null && e.scale !== 'LARGE' ? { eventId: e.eventId, current: e.scale } : null;

  return (
    <div className="col" style={{ gap: 10 }}>
      <h4 className="eyebrow">회차와 규모</h4>
      <p className="t-xs muted">수요 예측과 규모는 회차마다 따로 정합니다.</p>
      {detail.events.length === 0 ? <p className="t-sm muted">회차가 없습니다.</p> : null}
      {detail.events.map((e) => {
        const target = raiseTargetOf(e);
        return (
          <EventCard
            key={e.eventId}
            event={e}
            forecast={forecasts[e.eventId] ?? null}
            draft={draft}
            isLocked={!write || busy}
            canRaise={target !== null}
            onRaise={() => {
              setRaiseFor(target);
              setNotice(null);
            }}
          />
        );
      })}
      {raiseFor !== null ? <RaiseScaleDialog target={raiseFor} desk={desk} onClose={() => setRaiseFor(null)} /> : null}
    </div>
  );
}
