// SCR-045 실제 경로: ops-svc CS 처리함에 연결한 화면(F-06-2 GAT-280, d5 §7.6, R-T51).
// 목록(종류·상태·기한 걸러 보기, 커서) · 상세 · 배정(나에게 배정·배정 풀기, cs_lead는 다른 담당자) · 진행 중 · 결과 메모로 해결.
// 갱신은 생성 호출(updateOpsCase)에 If-Match(판)를 싣고, 412면 다른 곳에서 먼저 고쳤다는 안내와 [다시 불러오기]를 보인다.
// 쓰던 메모는 화면 상태에만 두고 브라우저 저장소에 두지 않는다. 서버 글은 글자 노드로만 그린다. 데스크톱 배치이고 태블릿·휴대폰 배치는 GAT-340(F-05-8)이다.
// 추가 검증 이의(F-06-7 GAT-280, B-T28 ⑦, d5 §7.6): 이의 건은 '이의 심사' 패널(appealPanelOf 값)과 [이의 인정]·[이의 기각] → 확인 대화상자 →
// 이의 결정 생성 호출(If-Match·Idempotency-Key를 싣는다)이고 [일반 해결] 단추가 없다. 요청 키는 대화상자를 열 때 하나 만들고,
// 네트워크 실패·503·처리 중 뒤 다시 누르면 같은 키, 성공·그 밖 4xx 뒤에는 버린다(decisionKeyAfter). 202 뒤 상세를 다시 읽는다.
// 이 파일은 걸러 보기·목록·상세를 잇기만 한다. 건 하나의 처리는 CaseWorkspace와 그 패널들이 갖는다.
import { useState } from 'react';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams, useSearchParams } from 'react-router';
import { opsApiAvailable } from '@/shared/api';
import { useOpsSession } from '@/shared/api/session-query';
import { caseListChanged, casesQuery } from '../model/case-queries';
import { errorOf, hasUrgent, kindFilterOf } from '../model/live';
import { type CaseRead, useCaseRead } from '../model/use-case-read';
import { CaseFilter, type CaseFilterValue } from './CaseFilter';
import { CaseList } from './CaseList';
import { CaseWorkspace } from './CaseWorkspace';
import { NotificationDeliveriesPanel } from './NotificationDeliveriesPanel';
import { ViewerNotice } from './ViewerNotice';

const TITLE = 'CS 처리함';

const casesFilterOf = ({ kind, status, due }: CaseFilterValue) => ({
  ...(kind ? { kind } : {}),
  ...(status === 'OPEN' || status === 'IN_PROGRESS' || status === 'RESOLVED' ? ({ status } as const) : {}),
  ...(due !== '' ? { dueWithinDays: Number(due) } : {}),
});

/** 상세를 그릴 수 없을 때의 까닭 */
function CaseReadStatus({ caseId, read }: { caseId: string; read: CaseRead }) {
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
    <p className="t-sm" role="alert">
      {read.error?.text ?? '건을 읽지 못했습니다. 다시 불러와 주세요'}
    </p>
  );
}

export function ConnectedPage() {
  const { caseId = '' } = useParams<{ caseId: string }>();
  // /cs/inbox?kind=APPEAL 같은 링크는 첫 kind 값을 FILTER_KINDS 안에서만 받아 초기 종류 거르기로 쓴다(계획 §2.3).
  const [searchParams] = useSearchParams();
  const client = useQueryClient();
  const { result: session } = useOpsSession();
  const me = session?.kind === 'session' ? { accountId: session.session.adminAccountId, role: session.session.role } : null;
  const [filter, setFilter] = useState<CaseFilterValue>(() => ({ kind: kindFilterOf(searchParams.getAll('kind')), status: '', due: '' }));
  const [busy, setBusy] = useState(false);
  // 역할을 알 때까지 기다린다. viewer면 안내만 보이고 묻지 않는다
  const canRead = opsApiAvailable() && session !== null && me?.role !== 'viewer';
  const list = useInfiniteQuery({ ...casesQuery(casesFilterOf(filter)), enabled: canRead });
  const listError = list.error ? errorOf(list.error as never) : null;
  const read = useCaseRead(caseId, canRead);

  if (!opsApiAvailable()) {
    return (
      <section className="widget" role="alert">
        <h1 className="t-xl">{TITLE}</h1>
        <p className="t-sm muted">관제 API 주소가 설정되지 않아 CS 처리함을 부를 수 없습니다. 빌드의 `PEAKET_OPS_API_ORIGIN`을 확인해 주세요.</p>
      </section>
    );
  }
  const viewer = me?.role === 'viewer' || listError?.kind === 'forbidden' || read.error?.kind === 'forbidden';
  if (viewer) return <ViewerNotice />;

  const items = list.data ?? [];
  const role = me?.role ?? '';

  return (
    <>
      <div className="page-head">
        <div className="col" style={{ gap: 4 }}>
          <h1>{TITLE}</h1>
          <p className="t-sm muted">사람이 판단할 건을 기한과 함께 처리합니다. 기한은 영업일(공휴일 달력)로 세고 1영업일 전에 알립니다.</p>
        </div>
        <button className="btn btn-outline" type="button" onClick={() => void caseListChanged(client)} disabled={busy}>
          <i className="ic ic-refresh" aria-hidden="true" /> 새로 고침
        </button>
      </div>

      {hasUrgent(items) ? (
        <div className="banner banner-danger" role="alert">
          <div className="banner-body">
            <span className="banner-title">기한이 다가왔거나 지난 건이 있습니다</span>
            목록에서 '1영업일 안'·'기한 넘김' 배지가 붙은 건을 먼저 처리해 주세요.
          </div>
        </div>
      ) : null}

      <div className="cs-inbox-layout" data-cs-two-col>
        <CaseFilter filter={filter} onFilter={setFilter} />
        <CaseList
          items={list.data}
          selectedId={caseId}
          errorText={listError?.text ?? null}
          isLoading={list.isPending}
          hasMore={list.hasNextPage}
          isMoreDisabled={busy || list.isFetchingNextPage}
          onMore={() => void list.fetchNextPage({ cancelRefetch: false })}
        />
        <section className="widget cs-inbox-detail" aria-labelledby="h-detail">
          <div className="widget-head">
            <h2 className="t-sm fw-b" id="h-detail">
              건 상세
            </h2>
          </div>
          <div className="widget-body col" style={{ gap: 10 }}>
            <CaseReadStatus caseId={caseId} read={read} />
            <CaseWorkspace key={caseId} caseId={caseId} read={read} role={role} myId={me?.accountId.toLowerCase() ?? ''} busy={busy} setBusy={setBusy} />
          </div>
        </section>
      </div>

      <NotificationDeliveriesPanel role={role} />
    </>
  );
}
