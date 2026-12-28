// 결정 기록 목록(/dashboard/decisions, d5 §7.2, FR-068, POL-040). 회차를 넘어 보고, 확인 결과·파트너 응답·철회를 정한다(commander).
import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import type { DecisionRecord } from '@peaket/api-client/model';
import { Link } from 'react-router';
import { useHost } from '@/features/preview-host';
import { NoAccess } from '@/features/screen-access';
import { opsApiAvailable } from '@/shared/api';
import { useLayout } from '@/shared/lib/layout';
import { useDocumentTitle } from '@/shared/lib/title';
import { PhoneScopeCard } from '@/shared/ui/PhoneScopeCard';
import { decisionsQuery, type DecisionFilter } from '../../model/decision-queries';
import { canReadReports } from '../../model/report-queries';
import { useDecisionFilter } from '../../model/use-decision-filter';
import { ReadFailed, ReadPending } from '../ReadState';
import { DecisionCard, type DecisionChange } from './DecisionCard';
import { DecisionChangeDialog } from './DecisionChangeDialog';
import { DecisionFilterBar } from './DecisionFilterBar';

type SavedDecision = DecisionRecord & { decisionId: string };
const isSaved = (d: DecisionRecord): d is SavedDecision => typeof d.decisionId === 'string';

function DecisionList({ filter, canChange }: { filter: DecisionFilter; canChange: boolean }) {
  const { data, isPending, isFetchingNextPage, isFetchNextPageError, hasNextPage, fetchNextPage, refetch } = useInfiniteQuery({ ...decisionsQuery(filter), enabled: opsApiAvailable() });
  const [open, setOpen] = useState<{ decision: SavedDecision; change: DecisionChange } | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  if (isPending) return <ReadPending text="결정 기록을 불러오는 중입니다…" />;
  if (!data) return <ReadFailed text="결정 기록을 불러오지 못했습니다." onRetry={() => void refetch()} />;
  const isFiltered = Boolean(filter.eventId || filter.status || filter.checkResult);
  return (
    <>
      <div role="status" aria-live="polite">
        {message ? <div className="banner banner-success">{message}</div> : null}
      </div>
      {data.length === 0 ? (
        <section className="widget">
          <div className="state" style={{ padding: '40px 24px' }}>
            <h2 className="t-lg">{isFiltered ? '조건에 맞는 결정이 없습니다' : '아직 남긴 결정이 없습니다'}</h2>
            <p className="t-sm muted">{isFiltered ? '거르기 조건을 바꿔 보세요.' : '대시보드의 [종료 후] 탭에서 걸린 규칙을 보고 결정을 남깁니다.'}</p>
          </div>
        </section>
      ) : null}
      {data.filter(isSaved).map((decision) => (
        <DecisionCard
          key={decision.decisionId}
          decision={decision}
          onChange={
            canChange
              ? (change) => {
                  setMessage(null);
                  setOpen({ decision, change });
                }
              : null
          }
        />
      ))}
      {isFetchNextPageError ? <ReadFailed text="다음 결정을 불러오지 못했습니다." onRetry={() => void fetchNextPage()} /> : null}
      {hasNextPage && !isFetchNextPageError ? (
        <button className="btn btn-outline" type="button" disabled={isFetchingNextPage} onClick={() => void fetchNextPage()}>
          {isFetchingNextPage ? '불러오는 중…' : '더 보기'}
        </button>
      ) : null}
      {open ? (
        <DecisionChangeDialog
          {...open}
          onClose={() => setOpen(null)}
          onDone={(done) => {
            setOpen(null);
            setMessage(done);
          }}
        />
      ) : null}
    </>
  );
}

const TITLE = '결정 기록 목록';

export function DecisionsPage() {
  useDocumentTitle(TITLE);
  const { role } = useHost().session;
  const isPhone = useLayout() === 'phone';
  const [filter, setFilter] = useDecisionFilter();
  if (!canReadReports(role)) return <NoAccess title={TITLE} role={role} who="viewer·operator·commander" />;

  const isCommander = role === 'commander';
  return (
    <div className="col" style={{ gap: 12 }}>
      <div className="row between wrap" style={{ gap: '12px 24px', alignItems: 'flex-end' }}>
        <div className="col" style={{ gap: 4 }}>
          <h1 className="t-xl">{TITLE}</h1>
          <p className="t-sm muted">공연 리포트에서 걸린 규칙을 보고 남긴 결정과, 다음 회차에서 확인한 결과입니다.</p>
        </div>
        <Link className="link-more" to="/dashboard?tab=after">
          공연 리포트로
          <i className="ic ic-chevron-right" aria-hidden="true" />
        </Link>
      </div>
      <DecisionFilterBar filter={filter} onChange={setFilter} />
      {isCommander && isPhone ? <PhoneScopeCard title="확인 결과·파트너 응답·철회" /> : null}
      <DecisionList key={JSON.stringify(filter)} filter={filter} canChange={isCommander && !isPhone} />
    </div>
  );
}
