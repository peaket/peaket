// F-04-15 SCR-070 부정 거래 조사 사건 목록 운영 연결(동결 로컬, LCH-310).
// 실제 조사 API만 부르고, 디자인 보드는 Page.tsx의 ?state= 미리보기에만 남긴다.
// 이 파일은 회차 열기와 배치만 한다. 읽기와 쓰기는 대상마다의 훅(model/use-*)이 갖는다.
// 훅을 구역이 아니라 여기서 부르는 까닭: 회차를 바꾸거나 읽지 못한 목록을 다시 읽는 동안 화면이 '불러오는 중'으로 바뀐다.
// 구역이 상태를 가지면 그때 쓰던 게시물과 고른 캡처가 사라진다.
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { opsApiAvailable } from '@/shared/api';
import { failureOf } from '@/shared/api/ops-read';
import { eventIdOf, investigationsProblem, type CaseFilter } from '../model/investigations';
import { useCaseCreation } from '../model/use-case-creation';
import { useExternalPostForm } from '../model/use-external-post-form';
import { useInvestigationDesk } from '../model/use-investigation-desk';
import { useInvestigationRead } from '../model/use-investigation-read';
import { useLoadMore } from '../model/use-load-more';
import { usePostCapture } from '../model/use-post-capture';
import { CaseSection } from './CaseSection';
import { ClusterSection } from './ClusterSection';
import { CreateCaseDialog } from './CreateCaseDialog';
import { ExternalPostSection } from './ExternalPostSection';
import { OverviewSection } from './OverviewSection';

const TITLE = '부정 거래 조사';

export function ConnectedPage() {
  const [sp, setSp] = useSearchParams();
  const eventId = eventIdOf(sp);
  const [eventDraft, setEventDraft] = useState(eventId);
  const [filter, setFilter] = useState<CaseFilter>('ALL');
  const { overview, lists, clusters, cases, posts, loadError, refetchError, isLoading } = useInvestigationRead(eventId, filter);
  const desk = useInvestigationDesk();
  const { message, setMessage, busy } = desk;
  const more = useLoadMore(lists, setMessage);
  const creation = useCaseCreation(desk);
  const postForm = useExternalPostForm(eventId, desk);
  const postCapture = usePostCapture(setMessage);

  const openEvent = () => {
    const next = eventIdOf(new URLSearchParams({ event: eventDraft }));
    if (next === '') {
      setMessage('회차 ID 모양이 맞지 않습니다. 판매 승인에서 공연을 고른 뒤 그 회차의 [부정 거래 조사]로 열 수 있습니다');
      return;
    }
    setMessage('');
    setSp({ event: next });
  };

  if (!opsApiAvailable()) return <p className="state">관제 API 주소가 설정되지 않았습니다.</p>;
  if (loadError && failureOf(loadError).status === 403) {
    return (
      <section className="state" role="alert">
        <h1 className="t-lg">이 화면을 볼 권한이 없습니다</h1>
        <p className="t-sm muted">부정 거래 조사관 지정이 있는 commander·cs_lead만 엽니다. 지정은 commander가 계정·세션에서 합니다.</p>
        <Link className="btn btn-outline" to="/dashboard">대시보드로 가기</Link>
      </section>
    );
  }
  if (isLoading) return <p className="state">불러오는 중입니다</p>;

  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="page-head">
        <h1>{TITLE}</h1>
        <form
          className="row wrap"
          style={{ gap: 8 }}
          onSubmit={(e) => {
            e.preventDefault();
            openEvent();
          }}
        >
          <input className="input input-sm" value={eventDraft} onChange={(e) => setEventDraft(e.target.value)} placeholder="회차 ID" aria-label="회차 ID" style={{ minWidth: 300 }} />
          <button className="btn btn-secondary btn-sm" type="submit">회차 열기</button>
        </form>
      </div>
      <p className="t-sm muted">후보 묶음은 조치가 아닙니다. 사건을 만들어 조사하세요.</p>
      {message || loadError || refetchError ? <p className="banner banner-warning" role="alert">{message || investigationsProblem(loadError ?? refetchError).message}</p> : null}
      {eventId === '' ? <p className="banner banner-info" role="note">회차를 열면 그 회차의 후보 묶음과 사건이 보입니다.</p> : null}
      {creation.cluster ? <CreateCaseDialog cluster={creation.cluster} creation={creation} busy={busy} /> : null}
      {overview ? <OverviewSection overview={overview} eventId={eventId} desk={desk} /> : null}
      <ClusterSection clusters={clusters} more={more} onCreateCase={creation.open} />
      <CaseSection cases={cases} filter={filter} onFilter={setFilter} more={more} />
      <ExternalPostSection posts={posts} canRegister={!busy && eventId !== ''} form={postForm} more={more} captureUrl={postCapture.captureUrl} onOpenCapture={(postId) => void postCapture.open(postId)} />
    </div>
  );
}
