// SCR-045 실제 경로: ops-svc CS 처리함에 연결한 화면(F-06-2 GAT-280, d5 §7.6, R-T51).
// 목록(종류·상태·기한 걸러 보기, 커서) · 상세 · 배정(나에게 배정·배정 풀기, cs_lead는 다른 담당자) · 진행 중 · 결과 메모로 해결.
// 갱신은 생성 호출(updateOpsCase)에 If-Match(판)를 싣고, 412면 다른 곳에서 먼저 고쳤다는 안내와 [다시 불러오기]를 보인다.
// 쓰던 메모는 화면 상태에만 두고 브라우저 저장소에 두지 않는다. 서버 글은 글자 노드로만 그린다. 휴대폰은 보기만 한다(d5 §3.9).
// 추가 검증 이의(F-06-7 GAT-280, B-T28 ⑦, d5 §7.6): 이의 건은 '이의 심사' 패널(appealPanelOf 값)과 [이의 인정]·[이의 기각] → 확인 대화상자 →
// 이의 결정 생성 호출(If-Match·Idempotency-Key를 싣는다)이고 [일반 해결] 단추가 없다. 요청 키는 대화상자를 열 때 하나 만들고,
// 네트워크 실패·503·처리 중 뒤 다시 누르면 같은 키, 성공·그 밖 4xx 뒤에는 버린다(decisionKeyAfter). 202 뒤 상세를 다시 읽는다.
// 이 파일은 걸러 보기·목록·상세를 잇기만 한다. 건 하나의 처리는 CaseWorkspace와 그 패널들이 갖는다.
import { useState } from 'react';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams, useSearchParams } from 'react-router';
import { opsApiAvailable } from '@/shared/api';
import { useOpsSession } from '@/shared/api/session-query';
import { useLayout } from '@/shared/lib/layout';
import { ScreenGuide } from '@/shared/ui/ScreenGuide';
import { caseChanged, caseListChanged, casesQuery } from '../model/case-queries';
import { errorOf, filterKindsFor, hasUrgent, kindFilterOf } from '../model/live';
import { type CaseRead, useCaseRead } from '../model/use-case-read';
import { BookingRestrictionsPanel } from './BookingRestrictionsPanel';
import { CaseFilter, NO_FILTER, type CaseFilterValue } from './CaseFilter';
import { CaseList } from './CaseList';
import { CaseWorkspace } from './CaseWorkspace';
import { GroupReplyPanel } from './GroupReplyPanel';
import { NotificationDeliveriesPanel } from './NotificationDeliveriesPanel';
import { PaperTicketPanel } from './PaperTicketPanel';
import { ViewerNotice } from './ViewerNotice';

const TITLE = 'CS 처리함';

const casesFilterOf = ({ kind, status, due }: CaseFilterValue) => ({
  ...(kind ? { kind } : {}),
  ...(status === 'OPEN' || status === 'IN_PROGRESS' || status === 'RESOLVED' ? ({ status } as const) : {}),
  ...(due !== '' ? { dueWithinDays: Number(due) } : {}),
});

/** 상세를 그릴 수 없을 때의 까닭 */
function CaseReadStatus({ caseId, read, onRetry }: { caseId: string; read: CaseRead; onRetry(): void }) {
  if (caseId === '') return <p className="t-sm muted">목록에서 건을 골라 주세요.</p>;
  if (read.isLoading) return <p className="t-sm muted">불러오는 중…</p>;
  if (read.error?.kind === 'not-found') {
    return (
      <div className="state" role="status">
        <h3 className="t-lg">없는 건입니다</h3>
        <p className="t-sm muted">접수 번호를 확인해 주세요.</p>
        <Link to="/cs/inbox" className="btn btn-outline">
          건 목록으로
        </Link>
      </div>
    );
  }
  if (!read.error && !read.isUnreadable) return null;
  return (
    <div className="banner banner-warning" role="alert">
      <div className="banner-body">
        {read.error?.text ?? '건을 읽지 못했습니다'}{' '}
        <button className="btn btn-outline btn-sm" type="button" onClick={onRetry}>
          다시 시도
        </button>
      </div>
    </div>
  );
}

export function ConnectedPage() {
  const { caseId = '' } = useParams<{ caseId: string }>();
  // /cs/inbox?kind=APPEAL 같은 링크는 첫 kind 값을 FILTER_KINDS 안에서만 받아 초기 종류 거르기로 쓴다(계획 §2.3).
  const [searchParams] = useSearchParams();
  const client = useQueryClient();
  const { result: session } = useOpsSession();
  const me = session?.kind === 'session' ? { accountId: session.session.adminAccountId, role: session.session.role } : null;
  const [picked, setFilter] = useState<CaseFilterValue>(() => ({ ...NO_FILTER, kind: kindFilterOf(searchParams.getAll('kind')) }));
  const [busy, setBusy] = useState(false);
  const role = me?.role ?? '';
  // 주소의 종류가 이 역할의 목록에 없는 것이면 모든 종류로 본다
  const filter = filterKindsFor(role).includes(picked.kind) ? picked : { ...picked, kind: '' };
  // 역할을 알 때까지 기다린다. viewer면 안내만 보이고 묻지 않는다
  const canRead = opsApiAvailable() && session !== null && me?.role !== 'viewer';
  const list = useInfiniteQuery({ ...casesQuery(casesFilterOf(filter)), enabled: canRead });
  const listError = list.error ? errorOf(list.error as never) : null;
  const read = useCaseRead(caseId, canRead);
  const isPhone = useLayout() === 'phone';

  if (!opsApiAvailable()) {
    return (
      <section className="widget" role="alert">
        <h1 className="t-xl">{TITLE}</h1>
        <p className="t-sm muted">관제 서버 주소가 설정되지 않아 CS 처리함을 열 수 없습니다. 콘솔 관리자에게 알려 주세요.</p>
      </section>
    );
  }
  const viewer = me?.role === 'viewer' || listError?.kind === 'forbidden' || read.error?.kind === 'forbidden';
  if (viewer) return <ViewerNotice />;

  const items = list.data ?? [];
  // 휴대폰은 한 열이라, 건을 열면 목록을 접어 상세가 맨 위에 오게 한다
  const isDetailOnly = isPhone && caseId !== '';

  return (
    <>
      <div className="page-head">
        <div className="col" style={{ gap: 4 }}>
          <h1>{TITLE}</h1>
          <p className="t-sm muted">고객 문의, 환불 실패, 신고처럼 사람이 직접 살펴봐야 하는 일을 한곳에 모은 할 일 목록입니다. 기한은 영업일로 셉니다.</p>
        </div>
        <button className="btn btn-outline" type="button" onClick={() => void caseListChanged(client)} disabled={busy}>
          <i className="ic ic-refresh" aria-hidden="true" /> 새로 고침
        </button>
      </div>

      <ScreenGuide
        title="여기에는 무엇이 들어오나요?"
        steps={[
          { title: '팬이 보낸 것', text: '1:1 문의, 분쟁 접수, 부정 예매 소명, 후기 신고, 미성년자 계약 취소입니다. 목록에는 종류와 끝 번호만 보이고, 누르면 제목과 대화가 열려 거기서 답합니다.' },
          { title: '시스템이 찾은 것', text: '결제는 됐는데 표가 안 나온 주문, 실패한 환불, 끝내 닿지 않은 알림, 취소된 표로 들어온 입장처럼 자동으로 풀지 못한 일입니다.' },
          { title: '파트너와 정산에서 온 것', text: '정산 이의, 지급 실패, 판매자 확인 필요입니다. 운영자와 총괄 책임자에게만 보입니다.' },
          { title: '처리', text: '담당자를 정하면 진행 중이 되고, 결과를 적어 해결로 바꾸면 끝납니다. 돈이 움직여야 하면 여기서 승인 업무를 만듭니다.' },
        ]}
      />
      {hasUrgent(items) ? (
        <div className="banner banner-danger" role="alert">
          <div className="banner-body">
            <span className="banner-title">기한이 다가왔거나 지난 건이 있습니다</span>
            목록에서 '1영업일 안'·'기한 넘김' 배지가 붙은 건을 먼저 처리해 주세요.
          </div>
        </div>
      ) : null}

      <div className="cs-inbox-layout" data-cs-two-col>
        {isDetailOnly ? null : (
          <>
            <CaseFilter filter={filter} role={role} onFilter={setFilter} />
            <CaseList
              items={list.data}
              selectedId={caseId}
              errorText={listError?.text ?? null}
              isLoading={list.isPending}
              isFiltered={Object.values(filter).some((v) => v !== '')}
              hasMore={list.hasNextPage}
              isMoreDisabled={busy || list.isFetchingNextPage}
              onMore={() => void list.fetchNextPage({ cancelRefetch: false })}
              onRetry={() => void list.refetch()}
              onClearFilter={() => setFilter(NO_FILTER)}
            />
          </>
        )}
        <section className="widget cs-inbox-detail" aria-labelledby="h-detail">
          <div className="widget-head">
            <h2 className="t-sm fw-b" id="h-detail">
              건 상세
            </h2>
            {isDetailOnly ? (
              <Link className="link-more" to="/cs/inbox">
                건 목록으로
              </Link>
            ) : null}
          </div>
          <div className="widget-body col" style={{ gap: 10 }}>
            <CaseReadStatus caseId={caseId} read={read} onRetry={() => void caseChanged(client, caseId)} />
            <CaseWorkspace key={caseId} caseId={caseId} read={read} role={role} myId={me?.accountId.toLowerCase() ?? ''} busy={busy} setBusy={setBusy} />
          </div>
        </section>
      </div>

      <GroupReplyPanel role={role} />
      <BookingRestrictionsPanel role={role} />
      <PaperTicketPanel role={role} />
      <NotificationDeliveriesPanel role={role} />
    </>
  );
}
