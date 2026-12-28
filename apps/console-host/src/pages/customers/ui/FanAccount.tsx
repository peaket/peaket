// SCR-066 계정 하나: 요약, 열람, 이력. 계정이 바뀌면 부르는 쪽의 key가 이 부품을 새로 만들어 앞 계정의 열람 값과 연 탭을 버린다.
import { useQuery } from '@tanstack/react-query';
import { useOpsSession } from '@/shared/api/session-query';
import { useLayout } from '@/shared/lib/layout';
import { problemOf, problemText } from '../model/fans';
import { fanQuery } from '../model/fans-api';
import { revealStateOf } from '../model/reveal';
import { useFanReveal } from '../model/use-fan-reveal';
import { RetentionNotice } from './AccountReveal';
import { AccountSummary } from './AccountSummary';
import { BookingRestrictionNotice } from './BookingRestrictionNotice';
import { FanHistory } from './FanHistory';
import { MissedFan } from './MissedFan';
import { RevealDialog } from './RevealDialog';
import { RevealLog } from './RevealLog';

/** 계정을 읽지 못한 까닭 */
function FanReadFailure({ error, onRetry }: { error: unknown; onRetry(): void }) {
  const { status, type } = problemOf(error);
  if (status === 404) return <MissedFan why="not-found" />;
  if (status === 403) return <MissedFan why="forbidden" />;
  return (
    <section className="widget" role="alert">
      <p className="t-sm">{problemText(status, type)}</p>
      <button className="btn btn-outline" type="button" onClick={onRetry}>
        다시 불러오기
      </button>
    </section>
  );
}

export function FanAccount({ accountId }: { accountId: string }) {
  const { result: session } = useOpsSession();
  const isPhone = useLayout() === 'phone';
  const signedRole = session?.kind === 'session' ? session.session.role : '';
  const fan = useQuery(fanQuery(accountId));
  const detail = fan.data;
  const reveal = useFanReveal(detail);
  const { revealed, revealGone } = reveal;

  if (!detail) {
    if (!fan.isPending) return <FanReadFailure error={fan.error} onRetry={() => void fan.refetch()} />;
    return (
      <section className="widget" role="status">
        <p className="t-sm muted" style={{ padding: 16 }}>
          계정을 불러오는 중…
        </p>
      </section>
    );
  }

  const revealState = revealStateOf(detail, revealGone);
  return (
    <>
      <div className="col" style={{ gap: 16 }}>
        {revealed ? <RevealLog revealed={revealed} /> : null}
        <RetentionNotice state={revealState} />
        {detail.bookingRestriction ? <BookingRestrictionNotice restriction={detail.bookingRestriction} /> : null}
        <AccountSummary d={detail} revealed={revealed} revealState={revealState} onReveal={isPhone ? null : reveal.openAccountReveal} />
        <FanHistory detail={detail} role={session === null ? null : signedRole} isPhone={isPhone} orderRevealed={reveal.orderRevealed} onRevealOrder={reveal.openOrderReveal} />
      </div>
      {reveal.dialog ? <RevealDialog dialog={reveal.dialog} setDialog={reveal.setDialog} onSubmit={() => void reveal.submitReveal()} /> : null}
    </>
  );
}
