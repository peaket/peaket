// SCR-032 법정 조치의 읽기: 탭마다의 목록, 고른 건의 상세, 점검 보고 요약. 조회마다 접속기록이 남아 지금 보이는 것만 묻는다.
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { opsApiAvailable } from '@/shared/api';
import { accessReviewSummaryOf, type SummaryLoad } from './access-summary';
import { requestListPlan, type ComplianceTab } from './compliance';
import { accessReviewsQuery, accessReviewSummaryQuery, dataRequestQuery, dataRequestsQuery, incidentQuery, incidentsQuery, noticeQuery, noticesQuery, type ListSort } from './compliance-queries';
import { arr, obj, text } from './raw-values';

/** 통보·자료 요청 탭에서 고른 건의 ID는 앞에 종류를 붙인다(N: 통보, D: 자료 요청) */
const KIND_PREFIX_LENGTH = 2;
const isNoticeId = (id: string | null): id is string => id?.startsWith('N:') === true;
const isDataRequestId = (id: string | null): id is string => id?.startsWith('D:') === true;

export function useComplianceRead({ tab, role }: { tab: ComplianceTab; role: string | null }) {
  // 탭마다 상태 값과 건이 다르다. 고른 것을 그 탭과 함께 들어, 탭을 바꾸면 거르기와 고른 건이 풀리게 한다
  const [filter, setFilter] = useState<{ tab: ComplianceTab; status: string }>({ tab, status: '' });
  const statusFilter = filter.tab === tab ? filter.status : '';
  const [sort, setSort] = useState<ListSort>('DUE_ASC');
  const [selection, setSelection] = useState<{ tab: ComplianceTab; id: string } | null>(null);
  const selectedId = selection?.tab === tab ? selection.id : null;

  // 역할을 읽기 전에는 부르지 않는다. viewer가 통보·자료 요청, operator가 접속기록 점검을 부르면 403이다(ASVS 8.1.2). '보전 표시' 탭은 자기 패널이 읽는다
  const isBarred = tab === 'holds' || (tab === 'requests' && role === 'viewer') || (tab === 'access-reviews' && role !== 'commander');
  const canRead = opsApiAvailable() && role !== null && !isBarred;
  // 통보와 자료 요청은 상태 값이 서로 다르다. 고른 상태를 가진 쪽만 부른다(모르는 값을 보내면 400이다)
  const plan = requestListPlan(statusFilter);
  const notices = useQuery({ ...noticesQuery(plan.notices ?? [], sort), enabled: canRead && tab === 'requests' && plan.notices !== null });
  const dataRequests = useQuery({ ...dataRequestsQuery(plan.dataRequests ?? [], sort), enabled: canRead && tab === 'requests' && plan.dataRequests !== null });
  const incidents = useQuery({ ...incidentsQuery(statusFilter, sort), enabled: canRead && tab === 'incidents' });
  const accessReviews = useQuery({ ...accessReviewsQuery, enabled: canRead && tab === 'access-reviews' });

  /** 이 탭이 보이는 목록들 */
  const listsOfTab = () => {
    if (!canRead) return [];
    if (tab === 'incidents') return [incidents];
    if (tab === 'access-reviews') return [accessReviews];
    return [...(plan.notices ? [notices] : []), ...(plan.dataRequests ? [dataRequests] : [])];
  };
  const lists = listsOfTab();
  const items = lists.flatMap((r) => arr(obj(r.data).items));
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
    items,
    hasMore: lists.some((r) => text(obj(r.data).nextCursor) !== ''),
    listError,
    isListReady: role !== null && listError === null && lists.every((r) => r.data !== undefined),
    detailRead,
    detail,
    noticeDetail: tab === 'requests' && isNoticeId(selectedId) ? detail : null,
    dataDetail: tab === 'requests' && isDataRequestId(selectedId) ? detail : null,
    /** 고른 점검의 이상 건. 서버 판에 따라 items나 findings로 온다 */
    findings: arr(review?.items).length > 0 ? arr(review?.items) : arr(review?.findings),
    summary: summaryLoad(),
  };
}

export type ComplianceRead = ReturnType<typeof useComplianceRead>;
