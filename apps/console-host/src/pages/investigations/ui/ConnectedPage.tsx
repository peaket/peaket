// SCR-070 부정 거래 조사 사건 목록(d5 §7.18). 실제 조사 API만 부르고, 디자인 보드는 Page.tsx의 ?state= 미리보기에만 남긴다.
// 이 파일은 회차 고르기와 배치만 한다. 목록마다 따로 읽어, 하나를 읽지 못해도 나머지는 그대로 쓴다.
import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Toaster } from '@peaket/ds/Toast';
import { useNowIso } from '@/entities/fraud-case';
import { EventChoices, useChooseEvent, useSelectedEvent } from '@/features/event-picker';
import { InvestigatorDenied } from '@/features/screen-access';
import { opsApiAvailable } from '@/shared/api';
import { failureOf } from '@/shared/api/ops-read';
import { useLayout } from '@/shared/lib/layout';
import { fraudOverviewQuery } from '../model/investigation-queries';
import { isSourceExpired, type ClusterRow } from '../model/investigations';
import { useInvestigationDesk } from '../model/use-investigation-desk';
import { CaseSection } from './CaseSection';
import { ClusterSection } from './ClusterSection';
import { CreateCaseDialog } from './CreateCaseDialog';
import { EventRecordSection } from './EventRecordSection';
import { ExternalPostSection } from './ExternalPostSection';
import { SummaryTiles } from './SummaryTiles';

export function ConnectedPage() {
  const eventId = useSelectedEvent('investigations');
  const chooseEvent = useChooseEvent();
  if (!opsApiAvailable()) return <p className="state">관제 API 주소가 설정되지 않아 조사 화면을 열 수 없습니다.</p>;
  if (eventId) return <EventInvestigation eventId={eventId} />;
  return (
    <div className="col" style={{ gap: 16 }}>
      <PageHead />
      <section className="widget" aria-labelledby="fraud-pick-h">
        <div className="widget-head"><h2 className="t-sm fw-b" id="fraud-pick-h">조사할 회차 고르기</h2></div>
        <div className="widget-body"><EventChoices selectedId={null} onSelect={(event) => chooseEvent(event.eventId)} /></div>
      </section>
    </div>
  );
}

function PageHead({ children }: { children?: ReactNode }) {
  return (
    <div className="row between wrap" style={{ alignItems: 'flex-end', gap: 16 }}>
      <div className="col" style={{ gap: 4 }}>
        <h1 className="t-xl">부정 거래 조사</h1>
        <p className="t-sm muted">판매가 끝난 뒤 실제 기록으로 부정 예매 후보를 묶어 보고, 사건을 만들어 조사합니다.</p>
      </div>
      {children}
    </div>
  );
}

function EventInvestigation({ eventId }: { eventId: string }) {
  const layout = useLayout();
  const now = useNowIso();
  const desk = useInvestigationDesk();
  const overviewRead = useQuery(fraudOverviewQuery(eventId));
  const [creatingFrom, setCreatingFrom] = useState<ClusterRow | null>(null);
  const isPhone = layout === 'phone';
  const overview = overviewRead.data ?? null;

  // 지정 확인은 요청마다 서버가 한다. 첫 조회가 거절되면 화면 전체를 권한 안내로 바꾼다
  if (overviewRead.isLoadingError && failureOf(overviewRead.error).status === 403) return <InvestigatorDenied />;

  const lists = (
    <>
      <ClusterSection key={`clusters-${eventId}`} eventId={eventId} overview={overview} now={now} desk={desk} isPhone={isPhone} onCreateCase={setCreatingFrom} />
      <CaseSection key={`cases-${eventId}`} eventId={eventId} overview={overview} now={now} isPhone={isPhone} />
    </>
  );
  // 회차를 바꾸면 쓰던 게시물도 비운다(다른 회차에 잘못 등록하지 않게)
  const posts = <ExternalPostSection key={`posts-${eventId}`} eventId={eventId} isExpired={overview !== null && isSourceExpired(overview, now)} desk={desk} isPhone={isPhone} />;

  return (
    <div className="col" style={{ gap: 16 }}>
      <PageHead>
        <button className="btn btn-outline" type="button" disabled={desk.isBusy || overviewRead.isFetching} onClick={() => void desk.reload()}>
          <i className="ic ic-refresh" aria-hidden="true" />
          새로 고침
        </button>
      </PageHead>
      <EventRecordSection eventId={eventId} read={overviewRead} now={now} />
      {overview ? <SummaryTiles overview={overview} isPhone={isPhone} /> : null}
      <div className="banner banner-info" role="note">
        <i className="ic ic-info" aria-hidden="true" />
        <div className="banner-body">후보 묶음은 조치가 아닙니다. 사건을 만들어 조사하세요</div>
      </div>
      {layout === 'desktop' ? (
        <div className="grid-12" style={{ alignItems: 'start' }}>
          <div className="span-8 col" style={{ gap: 16, minWidth: 0 }}>{lists}</div>
          <div className="span-4 col" style={{ gap: 16, minWidth: 0 }}>{posts}</div>
        </div>
      ) : <>{lists}{posts}</>}
      {creatingFrom ? <CreateCaseDialog cluster={creatingFrom} desk={desk} onClose={() => setCreatingFrom(null)} /> : null}
      <Toaster />
    </div>
  );
}
