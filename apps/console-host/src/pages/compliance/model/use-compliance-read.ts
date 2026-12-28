// SCR-032 법정 조치의 읽기: 탭마다의 목록, 고른 건의 상세, 점검 보고 요약. 조회마다 접속기록이 남아 지금 보이는 것만 묻는다.
import { useMemo, useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { opsApiAvailable } from '@/shared/api';
import { accessReviewSummaryOf, type SummaryLoad } from './access-summary';
import { canReadTab, requestListPlan, TODO_FILTER, type ComplianceTab } from './compliance';
import { findingsOf, mergeLists } from './compliance-list';
import { accessReviewsQuery, accessReviewSummaryQuery, dataRequestQuery, dataRequestsQuery, incidentQuery, incidentsQuery, noticeQuery, noticesQuery, type ListSort } from './compliance-queries';
import { obj, text } from './raw-values';

/** 통보·자료 요청 탭에서 고른 건의 ID는 앞에 종류를 붙인다(N: 통보, D: 자료 요청) */
const KIND_PREFIX_LENGTH = 2;
const isNoticeId = (id: string | null): id is string => id?.startsWith('N:') === true;
/** 처음 거르는 값. 통보·자료 요청은 할 일이 남은 건부터 보인다 */
const defaultStatusOf = (tab: ComplianceTab): string => (tab === 'requests' ? TODO_FILTER : '');
const isDataRequestId = (id: string | null): id is string => id?.startsWith('D:') === true;

export function useComplianceRead({ tab, role }: { tab: ComplianceTab; role: string | null }) {
  // 탭마다 상태 값과 건이 다르다. 고른 것을 그 탭과 함께 들어, 탭을 바꾸면 거르기와 고른 건이 풀리게 한다
  const [filter, setFilter] = useState<{ tab: ComplianceTab; status: string } | null>(null);
  const statusFilter = filter?.tab === tab ? filter.status : defaultStatusOf(tab);
  const [sort, setSort] = useState<ListSort>('DUE_ASC');
  const [selection, setSelection] = useState<{ tab: ComplianceTab; id: string } | null>(null);
  const selectedId = selection?.tab === tab ? selection.id : null;

  // 역할을 읽기 전이나 볼 수 없는 탭에서는 부르지 않는다. 부르면 403이다(ASVS 8.1.2). '보전 표시' 탭은 자기 패널이 읽는다
  const canRead = opsApiAvailable() && role !== null && tab !== 'holds' && canReadTab(tab, role);
  // 통보와 자료 요청은 상태 값이 서로 다르다. 고른 상태를 가진 쪽만 부른다(모르는 값을 보내면 400이다)
  const plan = requestListPlan(statusFilter);
  const notices = useInfiniteQuery({ ...noticesQuery(plan.notices ?? [], sort), enabled: canRead && tab === 'requests' && plan.notices !== null });
  const dataRequests = useInfiniteQuery({ ...dataRequestsQuery(plan.dataRequests ?? [], sort), enabled: canRead && tab === 'requests' && plan.dataRequests !== null });
  const incidents = useInfiniteQuery({ ...incidentsQuery(statusFilter, sort), enabled: canRead && tab === 'incidents' });
  const accessReviews = useInfiniteQuery({ ...accessReviewsQuery, enabled: canRead && tab === 'access-reviews' });

  /** 이 탭이 보이는 목록들 */
  const listsOfTab = () => {
    if (!canRead) return [];
    if (tab === 'incidents') return [incidents];
    if (tab === 'access-reviews') return [accessReviews];
    return [...(plan.notices ? [notices] : []), ...(plan.dataRequests ? [dataRequests] : [])];
  };
  const lists = listsOfTab();
  // 통보·자료 요청은 목록이 둘이라 화면에서 한 순서로 합친다. 한 목록이면 서버가 준 차례 그대로다
  const items = lists.length > 1 ? mergeLists(lists.map((r) => ({ items: r.data ?? [], hasMore: r.hasNextPage })), sort) : (lists[0]?.data ?? []);
  const listError = lists.find((r) => r.error)?.error ?? null;

  const noticeRead = useQuery({ ...noticeQuery(selectedId?.slice(KIND_PREFIX_LENGTH) ?? ''), enabled: canRead && tab === 'requests' && isNoticeId(selectedId) });
  const dataRequestRead = useQuery({ ...dataRequestQuery(selectedId?.slice(KIND_PREFIX_LENGTH) ?? ''), enabled: canRead && tab === 'requests' && isDataRequestId(selectedId) });
  const incidentRead = useQuery({ ...incidentQuery(selectedId ?? ''), enabled: canRead && tab === 'incidents' && selectedId !== null });
  // 접속기록 점검은 상세 경로가 없다. 목록에서 고른 행을 쓴다
  const review = tab === 'access-reviews' && selectedId !== null ? (items.find((x) => text(x.reviewId) === selectedId) ?? null) : null;
  const detailReadOfTab = () => {
    if (selectedId === null || tab === 'access-reviews') return null;
    if (tab === 'incidents') return incidentRead;
    return isNoticeId(selectedId) ? noticeRead : dataRequestRead;
  };
  const detailRead = detailReadOfTab();
  const detailData = detailRead?.data;
  const detail = useMemo(() => (detailData === undefined ? review : obj(detailData)), [detailData, review]);

  /** 고른 점검의 점검 보고 요약(F-03-9, C-T60). 다시 읽지 못하면 앞서 센 값을 지금 값처럼 보이지 않는다 */
  const summaryRead = useQuery({ ...accessReviewSummaryQuery(selectedId ?? ''), enabled: canRead && review !== null });
  const summaryLoad = (): SummaryLoad => {
    const summary = summaryRead.isSuccess ? accessReviewSummaryOf(summaryRead.data) : null;
    if (summary) return { kind: 'ready', summary };
    return { kind: summaryRead.isPending ? 'loading' : 'error' };
  };

  return {
    statusFilter,
    setStatusFilter: (status: string) => setFilter({ tab, status }),
    sort,
    setSort,
    selectedId,
    select: (id: string) => setSelection({ tab, id }),
    unselect: () => setSelection(null),
    items,
    hasMore: lists.some((r) => r.hasNextPage),
    isLoadingMore: lists.some((r) => r.isFetchingNextPage),
    loadMore: () => void Promise.all(lists.filter((r) => r.hasNextPage).map((r) => r.fetchNextPage())),
    listError,
    isListReady: role !== null && listError === null && lists.every((r) => r.data !== undefined),
    detailRead,
    detail,
    noticeDetail: tab === 'requests' && isNoticeId(selectedId) ? detail : null,
    dataDetail: tab === 'requests' && isDataRequestId(selectedId) ? detail : null,
    /** 고른 점검의 이상 건 */
    findings: findingsOf(review),
    summary: summaryLoad(),
  };
}

export type ComplianceRead = ReturnType<typeof useComplianceRead>;
