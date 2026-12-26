// SCR-030 고른 명령의 되돌리기·사후 검토 대화상자. 탭과 상관없이 화면 끝에 그린다.
import type { CommandDetail } from '../model/command-actions';
import type { ConsoleLayoutKind, ConsoleRole } from '../model/command-form';
import type { CommandDecisions } from '../model/use-command-decisions';
import type { PostReview } from '../model/use-post-review';
import { PostReviewDialog, type PostReviewLoad } from './connected/PostReviewDialog';
import { RevertDialog } from './connected/RevertDialog';

export interface CommandDialogsProps {
  detail: CommandDetail;
  role: ConsoleRole;
  layout: ConsoleLayoutKind;
  myAccountId: string | null;
  busy: boolean;
  decisions: CommandDecisions;
  review: PostReview;
}

function reviewLoadOf({ error, raw }: PostReview): PostReviewLoad {
  if (error) return 'error';
  return raw ? 'ready' : 'loading';
}

export function CommandDialogs({ detail, role, layout, myAccountId, busy, decisions, review }: CommandDialogsProps) {
  return (
    <>
      {decisions.isRevertOpen ? <RevertDialog detail={detail} busy={busy} onClose={decisions.closeRevert} onConfirm={decisions.revert} /> : null}
      {review.isOpen ? (
        <PostReviewDialog
          detail={detail}
          raw={review.raw}
          load={reviewLoadOf(review)}
          error={review.error}
          role={role}
          layout={layout}
          myAccountId={myAccountId}
          busy={busy}
          onSubmit={(body) => void review.submit(body)}
          onConfirm={(body) => void review.confirm(body)}
          onReload={review.reload}
          onClose={review.close}
        />
      ) : null}
    </>
  );
}
