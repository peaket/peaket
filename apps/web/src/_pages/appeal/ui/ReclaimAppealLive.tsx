'use client';
// SCR-042 받은 표의 회수 예고(FR-059, POL-038 ③, ADR-0623, d5 §5.24). 소명을 내기 전의 작성·기한 지남과, 소명 없이 끝난 결과를 보인다.
// 소명을 낸 뒤의 상태와 결과는 RestrictionAppealLive가 예매 제한과 함께 그린다.
import Link from 'next/link';
import { AppealCaseCard, AppealForm } from '@peaket/ds/AppealForm';
import { loginHrefAfterRefresh } from '@/shared/lib/token-refresh';
import { APPEAL_MAX_LENGTH } from '../model/content';
import { appealResultBadge, appealResultText, RECLAIM_SCHEDULE_TEXT, reclaimScreenMode, remainingHoursText, type ReclaimRequestLive } from '../model/restriction-live';
import { useAppealSubmit } from './use-appeal-submit';

const TITLE = '양도 회수 예고';

export function ReclaimAppealLive({ request, offline }: { request: ReclaimRequestLive; offline: boolean }) {
  const { busy, message, login, submit } = useAppealSubmit({ kind: 'RECLAIM', targetId: request.requestId, dueAtMs: request.dueAtMs }, offline);
  const mode = reclaimScreenMode(request, Date.now());
  const target = request.seatLabel ?? undefined;

  if (login) {
    return (
      <p className="state">
        로그인한 뒤 다시 시도해 주세요. <Link href={loginHrefAfterRefresh(`/my/appeals/${encodeURIComponent(request.requestId)}`)}>로그인</Link>
      </p>
    );
  }

  const notice = message || (offline ? '연결이 끊겼습니다. 연결을 확인한 뒤 다시 시도해 주세요' : '');
  return (
    <div className="col" style={{ gap: 20 }}>
      <header className="col" style={{ gap: 4 }}>
        <h1 className="t-xl">소명 제출</h1>
        <p className="t-sm muted">받으신 표가 허락 없이 넘어왔다는 신고를 확인하고 있습니다. 표를 받은 사정을 알려 주세요</p>
      </header>
      {notice ? (
        <p className="banner banner-warning" role="alert">
          {notice}
        </p>
      ) : null}
      {mode === 'result' ? (
        <ReclaimResult request={request} />
      ) : (
        <AppealForm
          idPrefix="ap-live"
          variant="reclaim"
          state={mode === 'form' ? 'default' : 'overdue'}
          title={TITLE}
          target={target}
          deadlineText={request.dueText}
          remainingText={mode === 'form' ? remainingHoursText(request.remainingHours) : undefined}
          scheduleText={RECLAIM_SCHEDULE_TEXT}
          hint="언제, 누구에게서, 어떻게 받았는지 적어 주세요. 건강 정보 같은 민감한 내용은 적지 않아도 됩니다"
          maxLength={APPEAL_MAX_LENGTH}
          submitLabel={busy ? '보내는 중…' : '제출'}
          onSubmit={(text) => void submit(text)}
          overdue={{
            message: '기한이 지났습니다. 고객센터로 문의해 주세요',
            action: (
              <Link className="btn btn-primary btn-lg btn-block" href="/help/inquiries/new">
                문의하기
              </Link>
            ),
          }}
        />
      )}
    </div>
  );
}

function ReclaimResult({ request }: { request: ReclaimRequestLive }) {
  const decided = { status: 'DECIDED', result: request.outcome } as const;
  const badge = appealResultBadge(decided);
  return (
    <>
      <AppealCaseCard headingId="ap-live-h" variant="reclaim" title={TITLE} target={request.seatLabel ?? undefined} deadline={{ text: request.dueText }} />
      <section className="card col gap-3 px-4 py-5 md:px-5 md:py-6" role="status" aria-labelledby="ap-live-res-h">
        <h2 id="ap-live-res-h" className="t-lg">
          검토 결과
        </h2>
        {badge ? <span className={`badge badge-${badge.tone}`}>{badge.text}</span> : null}
        <p className="t-sm">{appealResultText(decided)}</p>
        <Link className="btn btn-secondary btn-block" href="/my/tickets">
          마이 티켓
        </Link>
      </section>
    </>
  );
}
