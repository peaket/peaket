// SCR-067 봇 판정 표본 검토 연결 화면(FR-049, BAT-197 BOT-080, d5 §7.15).
// 회차는 화면끼리 이어 쓰는 고른 회차(?event=, ADR-0650), 표본 종류는 ?reviewKind=(기본 PASSED_SAMPLE)로 받는다. 디자인 보드(ui/Page.tsx)는 ?state= 미리보기에 남긴다.
// 서버가 섞은 순서를 그대로 쓰고(sampleId로 다시 정렬하지 않는다), 표본마다 한 번만 기록한다.
// 세션 가명·범주·타임라인은 글자 노드로만 그린다(ASVS 3.2.2). 판정·표본을 localStorage·sessionStorage에 두지 않는다.
import { useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';
import { EventField, useChooseEvent, useSelectedEvent } from '@/features/event-picker';
import { NoAccess } from '@/features/screen-access';
import { useChosenRole } from '@/features/preview-host';
import { parseReviewKind, REVIEW_KINDS, reviewKindIntro, reviewKindLabel, type ReviewKind } from '../model/review';
import { botReviewChanged } from '../model/review-queries';
import { useReviewLoad } from '../model/use-review-load';
import { useSampleJudgement } from '../model/use-sample-judgement';
import { JudgementPanel } from './JudgementPanel';
import { LoadNotice } from './LoadNotice';
import { ReviewProgressPanel } from './ReviewProgressPanel';
import { SampleCard } from './SampleCard';

const TITLE = '봇 판정 표본 검토';

export function ConnectedPage() {
  const chosen = useChosenRole();
  const [sp, setSp] = useSearchParams();
  const eventId = useSelectedEvent('bot-review') ?? '';
  const chooseEvent = useChooseEvent();
  const reviewKind = parseReviewKind(sp.get('reviewKind'));
  const client = useQueryClient();
  // CS 두 역할만 쓴다. 다른 역할이면 권한 안내만 보이고 묻지 않는다
  const isOtherRole = chosen !== null && chosen !== 'cs_agent' && chosen !== 'cs_lead';
  const read = useReviewLoad({ eventId, reviewKind, isAllowed: !isOtherRole });
  const judgement = useSampleJudgement(eventId, reviewKind);
  const load = judgement.refused ?? read;
  const samples = load.kind === 'ready' ? load.samples : [];
  const sample = samples[0] ?? null;
  const progress = load.kind === 'ready' ? load.progress : null;

  const refresh = () => botReviewChanged(client, eventId, reviewKind);

  const changeKind = (kind: ReviewKind) => {
    const next = new URLSearchParams(sp);
    next.set('reviewKind', kind);
    setSp(next, { replace: true });
  };

  if (isOtherRole) {
    return <NoAccess title={TITLE} role={chosen} who="CS 담당자·CS 책임자" />;
  }
  if (load.kind === 'no-access') {
    return <NoAccess title={TITLE} role={chosen ?? 'viewer'} who="CS 담당자·CS 책임자" />;
  }

  return (
    <>
      <div className="page-head">
        <div className="col" style={{ gap: 4 }}>
          <h1>{TITLE}</h1>
          <p className="t-sm muted">{reviewKindIntro(reviewKind)}</p>
        </div>
        {/* 표본 종류는 회차마다 값이 다르다. 회차를 고른 뒤에만 고르게 한다 */}
        {eventId ? (
          <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
            {REVIEW_KINDS.map((kind) => (
              <button
                key={kind}
                type="button"
                className={reviewKind === kind ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm'}
                aria-pressed={reviewKind === kind}
                onClick={() => changeKind(kind)}
              >
                {reviewKindLabel(kind)}
              </button>
            ))}
            <button className="btn btn-outline" type="button" onClick={() => void refresh()} disabled={judgement.isBusy}>
              <i className="ic ic-refresh" aria-hidden="true" /> 새로 고침
            </button>
          </div>
        ) : null}
      </div>

      {eventId ? (
        <div style={{ maxWidth: 480, marginTop: 16 }}>
          <EventField value={eventId} onChange={chooseEvent} isDisabled={judgement.isBusy} />
        </div>
      ) : null}

      <LoadNotice load={load} onRetry={() => void refresh()} />

      {progress ? <ReviewProgressPanel progress={progress} /> : null}

      {!sample && progress && progress.targetCount > 0 ? (
        <section className="widget" style={{ marginTop: 16 }}>
          <div className="state" role="status">
            <h2 className="t-lg">이 회차의 표본 검토를 마쳤습니다</h2>
            <p className="t-sm muted">{progress.reviewedCount}건을 기록했습니다. 결과는 대시보드의 종료 후 탭에서 봅니다.</p>
          </div>
        </section>
      ) : null}

      {sample ? (
        <div className="grid-12" style={{ rowGap: 16, alignItems: 'start', marginTop: 16 }}>
          <SampleCard sample={sample} />
          <JudgementPanel key={`${eventId}/${reviewKind}/${sample.sampleId}`} sample={sample} reviewKind={reviewKind} isBusy={judgement.isBusy} onJudge={judgement.judge} />
        </div>
      ) : null}

      <div className="pointer-events-none fixed inset-x-0 bottom-6 z-[101] flex justify-center px-4" role="status" aria-live="polite">
        {judgement.notice ? (
          <div className="toast">
            <i className="ic ic-info" aria-hidden="true" />
            <span>{judgement.notice}</span>
          </div>
        ) : null}
      </div>
    </>
  );
}
