// SCR-048 회차와 규모. 규모는 승인 전에는 고르고, 승인 뒤에는 올리기만 한다.
import { useState } from 'react';
import { isDecidable, type DemandForecastSummary, type SaleReviewDetail, type SaleReviewEvent } from '../model/sale-review';
import type { ApprovalDraft } from '../model/use-approval-draft';
import type { ReviewDesk } from '../model/use-review-desk';
import { useChosenRole } from '@/features/preview-host';
import { CancelExtraOpenDialog } from './CancelExtraOpenDialog';
import { DelayOpenDialog } from './DelayOpenDialog';
import { EventCard } from './EventCard';
import { RaiseScaleDialog, type RaiseTarget } from './RaiseScaleDialog';

export interface EventsSectionProps {
  detail: SaleReviewDetail;
  forecasts: Record<string, DemandForecastSummary | null>;
  canSeeForecast: boolean;
  draft: ApprovalDraft;
  desk: ReviewDesk;
}

export function EventsSection({ detail, forecasts, canSeeForecast, draft, desk }: EventsSectionProps) {
  const { setNotice, write, busy } = desk;
  const [raiseFor, setRaiseFor] = useState<RaiseTarget | null>(null);
  const [delayFor, setDelayFor] = useState<SaleReviewEvent | null>(null);
  const [cancelExtraFor, setCancelExtraFor] = useState<{ eventId: string; opensAt: string } | null>(null);
  // 역할을 모르면 막지 않고 서버에 맡긴다
  const isCommander = (useChosenRole() ?? 'commander') === 'commander';
  /** 한 번이라도 승인된 공연인가 */
  const wasApproved = detail.reapproval || detail.status === 'APPROVED' || detail.status === 'SUSPENDED';

  const raiseTargetOf = (e: SaleReviewEvent): RaiseTarget | null =>
    detail.status === 'APPROVED' && !e.added && e.status !== 'CANCELLED' && e.scale !== null && e.scale !== 'LARGE' ? { event: e, current: e.scale } : null;

  return (
    <>
      <p className="t-xs muted">수요 예측과 규모는 회차마다 따로 정합니다.</p>
      {detail.events.length === 0 ? <p className="t-sm muted">회차가 없습니다.</p> : null}
      {detail.events.map((e) => {
        const target = raiseTargetOf(e);
        return (
          <EventCard
            key={e.eventId}
            event={e}
            forecast={forecasts[e.eventId] ?? null}
            canSeeForecast={canSeeForecast}
            isPublished={wasApproved && !e.added}
            isChoosing={write && isDecidable(detail.status)}
            draft={draft}
            isLocked={!write || busy}
            canRaise={target !== null}
            onRaise={() => {
              setRaiseFor(target);
              setNotice(null);
            }}
            canDelay={isCommander && wasApproved && detail.status !== 'SUSPENDED' && !e.added && e.status !== 'CANCELLED'}
            onDelay={() => {
              setDelayFor(e);
              setNotice(null);
            }}
            canCancelExtraOpen={isCommander}
            onCancelExtraOpen={() => {
              if (e.extraOpenAt) setCancelExtraFor({ eventId: e.eventId, opensAt: e.extraOpenAt });
              setNotice(null);
            }}
          />
        );
      })}
      {delayFor !== null ? <DelayOpenDialog event={delayFor} desk={desk} onClose={() => setDelayFor(null)} /> : null}
      {cancelExtraFor !== null ? <CancelExtraOpenDialog {...cancelExtraFor} desk={desk} onClose={() => setCancelExtraFor(null)} /> : null}
      {raiseFor !== null ? <RaiseScaleDialog target={raiseFor} desk={desk} onClose={() => setRaiseFor(null)} /> : null}
    </>
  );
}
